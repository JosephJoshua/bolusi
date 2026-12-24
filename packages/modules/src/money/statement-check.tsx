// "Cocokkan dengan file mutasi", the same on the phone and the PC: a statement the owner downloaded
// ticks off every payment it proves (statement-match.ts), and only the rest is left to look up. The
// file is read here and forgotten. An account other stores use too is left out: a line on it may be
// another store's money, which this device does not know of.
import { formatDay, formatDayInText, formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import type { Fee } from './bank-fees.js';
import { MONEY_PERMISSION, PAYOUT_DIRECTION, paymentAccountRef } from './constants.js';
import { isPayout } from './kas.js';
import { tm } from './i18n.js';
import { checkLine, type CheckLine } from './payment-checks.js';
import type { MoneyEntryRow, PaymentAccountRow } from './queries.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyRuntime } from './runtime.js';
import {
  bankDayOf,
  bankDayStart,
  readStatementFile,
  type Statement,
  type StatementProblem,
} from './statement.js';
import { MATCH_DAYS, matchStatement } from './statement-match.js';

const PAGE = 500;

export interface StatementRow {
  readonly entry: MoneyEntryRow;
  readonly line: CheckLine;
}

export interface StatementResult {
  readonly account: string;
  /** The first and last day of the file, as instants. */
  readonly from: number;
  readonly to: number;
  /** Payments of those days still to check: how many, and those the file proves. */
  readonly total: number;
  readonly found: readonly StatementRow[];
  /** Not on the statement though it covers their days, then those it cannot tell. */
  readonly absent: readonly StatementRow[];
  readonly rest: readonly StatementRow[];
}

type Page = { readonly rows: readonly MoneyEntryRow[]; readonly nextCursor: string | null };

/** Every row of a paged read. */
async function allRows(
  read: (page: { readonly limit: number; readonly cursor?: string }) => Promise<Page>,
): Promise<MoneyEntryRow[]> {
  const rows: MoneyEntryRow[] = [];
  let cursor: string | null = null;
  do {
    const page: Page = await read({ limit: PAGE, ...(cursor === null ? {} : { cursor }) });
    rows.push(...page.rows);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return rows;
}

/** A record nobody ticks off that put money into the account: its line is no customer's. */
const otherMoneyIn = (row: MoneyEntryRow, ref: string): boolean =>
  row.voidedAt === null &&
  !row.amountHidden &&
  (row.toAccount === ref ||
    (row.kind === 'cash_moved' && row.subKind === 'income' && row.drawer === ref) ||
    (isPayout(row.kind) && row.account === ref && PAYOUT_DIRECTION[row.kind] === 'in'));

/** What a statement of `account` says about the payments through it and its QRIS. */
export async function checkStatement(
  rt: MoneyRuntime,
  statement: Statement,
  account: PaymentAccountRow,
  qris: readonly PaymentAccountRow[],
  accounts: readonly PaymentAccountRow[],
): Promise<StatementResult> {
  const from = bankDayStart(statement.from - MATCH_DAYS.after);
  const before = bankDayStart(statement.to + MATCH_DAYS.before + 1);
  const rows = await allRows((page) =>
    rt.query('paymentChecks', { between: { from, before }, ...page }),
  );
  const ref = paymentAccountRef(account.id);
  const others = rt.hasPermission(MONEY_PERMISSION.read)
    ? (await allRows((page) => rt.query('moneyEntries', { from, to: before, ...page }))).filter(
        (row) => otherMoneyIn(row, ref),
      )
    : [];
  // Fees are the owners' to read; for anyone else a batch is matched on its whole amount only.
  const owner = rt.hasPermission(MONEY_PERMISSION.recordAccountMoney);
  const fees = new Map<string, Fee>(
    owner
      ? (await rt.query('methodFees', {})).rows.map((row) => [row.accountId, row] as const)
      : [],
  );
  const loans = owner
    ? (await rt.query('bookEntries', {})).rows.filter(
        (row) => row.kind === 'loan_received' && row.account === ref,
      )
    : [];
  const through = (id: string) => rows.filter((row) => row.account === paymentAccountRef(id));
  const claim = ({
    id,
    createdAt,
    amount,
  }: Pick<MoneyEntryRow, 'id' | 'createdAt' | 'amount'>) => ({ id, at: createdAt, amount });
  const { found, absent } = matchStatement(
    statement,
    [...through(account.id), ...others, ...loans].map(claim),
    qris.map(({ id }) => ({ fee: fees.get(id) ?? null, claims: through(id).map(claim) })),
  );
  const asked = [account, ...qris]
    .flatMap(({ id }) => through(id))
    .filter((row) => {
      const day = bankDayOf(row.createdAt);
      if (row.checkedOutcome === 'matched' || day < statement.from || day > statement.to) {
        return false;
      }
      if (owner) return true;
      // Nobody but an owner answers for what they took themselves, or turns another's "Tidak ada"
      // around (rules `paymentCheckedRule`).
      return row.createdBy !== rt.userId && (row.checkedBy === null || row.checkedBy === rt.userId);
    })
    .sort((a, b) => a.createdAt - b.createdAt);
  const customers = await rt.customersOf(
    asked.flatMap((row) =>
      row.documentKind === null || row.documentId === null
        ? []
        : [{ kind: row.documentKind, id: row.documentId }],
    ),
  );
  const shown = (row: MoneyEntryRow): StatementRow => ({
    entry: row,
    line: checkLine(row, accounts, customers.get(row.documentId ?? '') ?? null),
  });
  return {
    account: account.name,
    from: bankDayStart(statement.from),
    to: bankDayStart(statement.to),
    total: asked.length,
    found: asked.filter((row) => found.has(row.id)).map(shown),
    absent: asked.filter((row) => absent.has(row.id)).map(shown),
    rest: asked.filter((row) => !found.has(row.id) && !absent.has(row.id)).map(shown),
  };
}

/** Whether an account's statement is this store's alone. */
const ownOnly = (row: PaymentAccountRow, stores: number): boolean =>
  !row.central || row.storeIds.length === 1 || (row.storeIds.length === 0 && stores === 1);

const NO_ACCOUNTS: Readonly<Record<'all' | 'own', readonly PaymentAccountRow[]>> = {
  all: [],
  own: [],
};

export type StatementFile = { readonly name: string; readonly bytes: Uint8Array | null };

export function useStatementCheck(now: () => number, onSaved: (words: string) => void) {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const accounts = useMoneyQuery(async (rt) => {
    const [{ rows }, stores] = await Promise.all([rt.query('paymentAccounts', {}), rt.stores()]);
    return { all: rows, own: rows.filter((row) => ownOnly(row, stores.length)) };
  }, 'statementAccounts');
  const { all, own } = accounts.status === 'ready' ? accounts.data : NO_ACCOUNTS;
  const banks = own.filter((row) => row.kind === 'transfer');
  const qris = own.filter((row) => row.kind === 'qris');
  const [picked, setPicked] = useState<string | null>(null);
  const [into, setInto] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [problem, setProblem] = useState<StatementProblem | null>(null);
  const [result, setResult] = useState<StatementResult | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const bank = banks.find((row) => row.id === picked) ?? (banks.length === 1 ? banks[0]! : null);
  // With one bank account every QRIS is paid into it; with more, the owner says which.
  const paidInto = (id: string): boolean => into.get(id) ?? banks.length === 1;

  const read = (file: StatementFile | null): void => {
    if (file === null || bank === null) return;
    setProblem(null);
    void runner.run(async () => {
      const read =
        file.bytes === null
          ? ({ ok: false, problem: 'notRead' } as const)
          : readStatementFile(file.bytes, now());
      if (!read.ok) {
        setResult(null);
        setProblem(read.problem);
        return;
      }
      const through = qris.filter((row) => paidInto(row.id));
      setResult(await checkStatement(runtime, read.statement, bank, through, all));
    });
  };

  const save = (): void => {
    const found = result?.found ?? [];
    if (found.length === 0) return;
    void runner
      .run(async () => {
        // One at a time: what is ticked before a failure stays ticked, and the file finds the rest.
        for (const [done, { entry }] of found.entries()) {
          setSaved(done);
          await runtime.run('checkPayment', { entryId: entry.id, outcome: 'matched' });
        }
        return true;
      })
      .then((done) => {
        setSaved(null);
        if (done === true) onSaved(tm('money.statement.saved', { count: found.length }));
        // Some may be ticked already: the file is read again against what is left.
        else setResult(null);
      });
  };

  const count = result?.found.length ?? 0;
  return {
    runner,
    /** The result's heading: how many of the payments still to check the file proves. */
    heading:
      result === null
        ? null
        : result.total === 0
          ? tm('money.statement.nothing')
          : count === 0
            ? tm('money.statement.noneFound')
            : count === result.total
              ? tm('money.statement.allFound', { total: result.total })
              : tm('money.statement.found', { found: count, total: result.total }),
    /** What the proved ones come to, over their rows. */
    matched:
      result === null || count === 0
        ? null
        : tm('money.statement.matched', {
            amount: formatMoney(result.found.reduce((sum, { entry }) => sum + entry.amount, 0)),
          }),
    period:
      result === null
        ? null
        : tm('money.statement.period', {
            account: result.account,
            from: formatDay(result.from),
            to: formatDayInText(result.to),
          }),
    ready: accounts.status === 'ready',
    banks,
    bank,
    setBank: (id: string) => {
      setPicked(id);
      setResult(null);
      setProblem(null);
    },
    /** Puts the result away, to choose another file. */
    again: () => setResult(null),
    qris: qris.map((row) => ({ id: row.id, name: row.name, on: paidInto(row.id) })),
    setQris: (id: string, on: boolean) => {
      setInto((was) => new Map(was).set(id, on));
      setResult(null);
    },
    /** The device's own picker; the PC's page uses the browser's where there is none. */
    pick:
      runtime.pickStatement === undefined
        ? undefined
        : () => void runtime.pickStatement?.().then(read),
    read,
    problem: problem === null ? null : tm(`money.statement.problem.${problem}`),
    result,
    save,
    /** How far the saving is, while it runs. */
    progress:
      saved === null || result === null
        ? null
        : tm('money.statement.saving', { done: saved, count: result.found.length }),
  };
}
