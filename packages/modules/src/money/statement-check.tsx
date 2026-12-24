// "Cocokkan dengan file mutasi", the same on the phone and the PC: a statement the owner downloaded
// ticks off every payment it proves (statement-match.ts), and only the rest is left to look up. The
// file is read here and forgotten. On an account other stores use too a line may be another store's
// money, so what they recorded is asked of the server and held against the lines with this store's.
import { formatDay, formatDayInText, formatMoney } from '@bolusi/i18n';
import type { StatementElsewhereRes } from '@bolusi/schemas';
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import type { Fee } from './bank-fees.js';
import { MONEY_PERMISSION } from './constants.js';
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
import { claimOf, storeMoneyIn } from './statement-claims.js';
import { MATCH_DAYS, matchStatement } from './statement-match.js';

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
  /** The store whose missing reports ended the match early, before the file does; null when none. */
  readonly behind: string | null;
  /** Whether other stores' money is on the statement too. */
  readonly shared: boolean;
}

/** The statement up to the day every other store has reported; past it a line may be theirs. */
function readable(statement: Statement, elsewhere: StatementElsewhereRes['stores']) {
  const behind = elsewhere
    .filter(({ reportedUntil }) => reportedUntil !== null)
    .map(({ name, reportedUntil }) => ({ name, day: bankDayOf(reportedUntil!) }))
    .filter(({ day }) => day < statement.to)
    .sort((a, b) => a.day - b.day)[0];
  if (behind === undefined) return { behind: null, known: statement };
  const lines = statement.lines.filter(({ day }) => day <= behind.day);
  return { behind: behind.name, known: { lines, from: statement.from, to: behind.day } };
}

/** The days whose records a statement may hold money of, as instants. */
export const claimWindow = (statement: Statement) => ({
  from: bankDayStart(statement.from - MATCH_DAYS.after),
  before: bankDayStart(statement.to + MATCH_DAYS.before + 1),
});

/**
 * What a statement of `account` says about the payments through it and its QRIS. `elsewhere` is
 * what the other stores using them recorded.
 */
export async function checkStatement(
  rt: MoneyRuntime,
  file: Statement,
  account: PaymentAccountRow,
  qris: readonly PaymentAccountRow[],
  accounts: readonly PaymentAccountRow[],
  elsewhere: StatementElsewhereRes['stores'] = [],
): Promise<StatementResult> {
  const { behind, known: statement } = readable(file, elsewhere);
  const { checks, others } = await storeMoneyIn(rt, {
    bankId: account.id,
    qrisIds: qris.map(({ id }) => id),
    ...claimWindow(file),
  });
  // Fees are the owners' to read; for anyone else a batch is matched on its whole amount only.
  const owner = rt.hasPermission(MONEY_PERMISSION.recordAccountMoney);
  const fees = new Map<string, Fee>(
    owner
      ? (await rt.query('methodFees', {})).rows.map((row) => [row.accountId, row] as const)
      : [],
  );
  const through = (id: string) => checks.get(id) ?? [];
  const { found, absent } = matchStatement(
    statement,
    [...through(account.id).map(claimOf), ...others, ...elsewhere.flatMap(({ bank }) => bank)],
    qris.map(({ id }) => ({
      fee: fees.get(id) ?? null,
      claims: [
        ...through(id).map(claimOf),
        ...elsewhere.flatMap((store) =>
          store.qris.filter(({ accountId }) => accountId === id).flatMap(({ claims }) => claims),
        ),
      ],
    })),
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
    behind,
    shared: elsewhere.length > 0,
  };
}

/** Whether an account's statement is this store's alone. */
const ownOnly = (row: PaymentAccountRow, stores: number): boolean =>
  !row.central || row.storeIds.length === 1 || (row.storeIds.length === 0 && stores === 1);

/** Why a file of a shared account was not matched. */
type SharedProblem = 'offline' | 'denied' | 'unavailable' | 'behind';

export type StatementFile = { readonly name: string; readonly bytes: Uint8Array | null };

export function useStatementCheck(now: () => number, onSaved: (words: string) => void) {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const accounts = useMoneyQuery(async (rt) => {
    const [{ rows }, stores] = await Promise.all([rt.query('paymentAccounts', {}), rt.stores()]);
    return {
      all: rows,
      shared: rows.filter((row) => !ownOnly(row, stores.length)).map(({ id }) => id),
    };
  }, 'statementAccounts');
  const { all, shared } = accounts.status === 'ready' ? accounts.data : { all: [], shared: [] };
  const banks = all.filter((row) => row.kind === 'transfer');
  const qris = all.filter((row) => row.kind === 'qris');
  const [picked, setPicked] = useState<string | null>(null);
  const [into, setInto] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [problem, setProblem] = useState<StatementProblem | SharedProblem | null>(null);
  const [result, setResult] = useState<StatementResult | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const bank = banks.find((row) => row.id === picked) ?? (banks.length === 1 ? banks[0]! : null);
  // With one bank account every QRIS is paid into it; with more, the owner says which.
  const paidInto = (id: string): boolean => into.get(id) ?? banks.length === 1;

  const through = qris.filter((row) => paidInto(row.id));
  const sharing = bank !== null && [bank, ...through].some(({ id }) => shared.includes(id));

  /** What the other stores recorded into these accounts, or why it cannot be told. */
  const others = async (
    statement: Statement,
  ): Promise<StatementElsewhereRes['stores'] | SharedProblem> => {
    if (bank === null || !sharing) return [];
    const outcome = (await runtime.statementElsewhere?.({
      bankId: bank.id,
      qrisIds: through.map(({ id }) => id),
      ...claimWindow(statement),
    })) ?? { kind: 'unavailable' as const };
    return outcome.kind === 'listed' ? outcome.res.stores : outcome.kind;
  };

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
      const elsewhere = await others(read.statement);
      if (typeof elsewhere === 'string') {
        setResult(null);
        setProblem(elsewhere);
        return;
      }
      const checked = await checkStatement(runtime, read.statement, bank, through, all, elsewhere);
      // Not one day of the file is known of every store.
      if (checked.to < checked.from) setProblem('behind');
      setResult(checked.to < checked.from ? null : checked);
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
        if (done === true)
          onSaved(
            tm(result?.shared === true ? 'money.statement.savedShared' : 'money.statement.saved', {
              count: found.length,
            }),
          );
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
    /** Under the period, when it ends before the file does: whose reports are missing. */
    behind:
      result === null || result.behind === null
        ? null
        : tm('money.statement.behind', {
            store: result.behind,
            day: formatDayInText(result.to),
          }),
    /** After a shared account's result: whose payments these are, and how the rest are checked. */
    othersNote: result?.shared === true ? tm('money.statement.sharedResult') : null,
    /** Said before a file is picked: this one needs the server. */
    sharedNote: sharing ? tm('money.statement.shared') : null,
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
