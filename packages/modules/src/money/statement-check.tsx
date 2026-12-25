// "Cocokkan dengan file mutasi", the same on the phone and the PC: a statement the owner downloaded
// ticks off every payment it proves (statement-match.ts), and only the rest is left to look up. The
// file is read here and forgotten. A line may be money this device has not heard of yet, from
// another device of the store or from another store on the same account: what they recorded is asked
// of the server and held against the lines, up to the day all of them have reported.
import { formatDay, formatDayInText, formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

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
import type { StatementElsewhereOutcome, StoreRecorded } from './statement-elsewhere.js';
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
  /**
   * Payments of those days still to check, with those of the days beside them the file proves too:
   * how many, and the proved ones.
   */
  readonly total: number;
  readonly found: readonly StatementRow[];
  /** Not on the statement though it covers their days, then those it cannot tell. */
  readonly absent: readonly StatementRow[];
  readonly rest: readonly StatementRow[];
  /** Whose missing reports ended the match before the file does; null when none did. */
  readonly behind: Behind | null;
  /** Payments of those days through a QRIS not said to be paid into this account. */
  readonly leftOut: number;
  /** Whether other stores' money is on the statement too. */
  readonly shared: boolean;
}

interface Behind {
  /** The other store; null for a device of this one. */
  readonly store: string | null;
  /** This store's device, by name; null for one without a name and for another store's. */
  readonly device: string | null;
  readonly reportedUntil: number;
}

/**
 * The statement up to where no line can be a payment still unheard of. A device last heard on a day
 * may hold one recorded later that day, whose line may stand `MATCH_DAYS.before` earlier.
 */
function readable(
  statement: Statement,
  own: StoreRecorded | null,
  others: readonly StoreRecorded[],
): { readonly behind: Behind | null; readonly known: Statement } {
  const [first] = [
    ...(own === null
      ? []
      : [{ store: null, device: own.lateDevice, reportedUntil: own.reportedUntil }]),
    ...others.map(({ name, reportedUntil }) => ({ store: name, device: null, reportedUntil })),
  ]
    .flatMap(({ reportedUntil, ...of }) =>
      reportedUntil === null ? [] : [{ ...of, reportedUntil }],
    )
    .sort((a, b) => a.reportedUntil - b.reportedUntil);
  if (first === undefined) return { behind: null, known: statement };
  const to = bankDayOf(first.reportedUntil) - MATCH_DAYS.before - 1;
  if (to >= statement.to) return { behind: null, known: statement };
  const lines = statement.lines.filter(({ day }) => day <= to);
  return { behind: first, known: { lines, from: statement.from, to } };
}

/** This store's late device, as a sentence names it. */
const lateDevice = (behind: Behind | null): string =>
  behind?.device ?? tm('money.statement.unnamedDevice');

/** Why the result ends before the file does: who has not reported since when; null when it does not. */
export const behindWords = ({
  behind,
  to,
}: Pick<StatementResult, 'behind' | 'to'>): string | null =>
  behind === null
    ? null
    : tm(behind.store === null ? 'money.statement.behindHere' : 'money.statement.behind', {
        store: behind.store ?? '',
        device: lateDevice(behind),
        day: formatDayInText(behind.reportedUntil),
        to: formatDayInText(to),
      });

/** Whether they may match by file: they must see all money into the account, or a line may be it. */
export const matchesByFile = (hasPermission: (permission: string) => boolean): boolean =>
  hasPermission(MONEY_PERMISSION.recordAccountMoney);

/** The days whose records a statement may hold money of, as instants. */
export const claimWindow = (statement: Statement) => ({
  from: bankDayStart(statement.from - MATCH_DAYS.after),
  before: bankDayStart(statement.to + MATCH_DAYS.before + 1),
});

export interface StatementAccounts {
  readonly account: PaymentAccountRow;
  /** The QRIS paid into it. */
  readonly qris: readonly PaymentAccountRow[];
  /** QRIS nobody said are paid into it or into another account. */
  readonly unsaid?: readonly PaymentAccountRow[];
  readonly accounts: readonly PaymentAccountRow[];
}

/** What the server holds of the account: this store's, and the other stores' using it. */
export interface StatementKnown {
  readonly own: StoreRecorded | null;
  readonly others: readonly StoreRecorded[];
}

/** What a statement of `account` says about the payments through it and its QRIS. */
export async function checkStatement(
  rt: MoneyRuntime,
  file: Statement,
  { account, qris, unsaid = [], accounts }: StatementAccounts,
  { own, others: stores }: StatementKnown = { own: null, others: [] },
): Promise<StatementResult> {
  const { behind, known: statement } = readable(file, own, stores);
  const { checks, others } = await storeMoneyIn(rt, {
    bankId: account.id,
    qrisIds: [...qris, ...unsaid].map(({ id }) => id),
    ...claimWindow(file),
  });
  // Fees are the owners' to read; for anyone else a batch is matched on its whole amount only.
  const owner = matchesByFile(rt.hasPermission);
  const fees = new Map(
    owner
      ? (await rt.query('methodFees', {})).rows.map((row) => [row.accountId, row.rates] as const)
      : [],
  );
  const through = (id: string) => checks.get(id) ?? [];
  // Of this store the device's own records are the newest; the server adds what other devices sent
  // and this one has not received yet.
  const held = new Set([...[...checks.values()].flat(), ...others].map(({ id }) => id));
  const sent =
    own === null
      ? []
      : [
          {
            ...own,
            bank: own.bank.filter(({ id }) => !held.has(id)),
            qris: own.qris.map((one) => ({
              ...one,
              claims: one.claims.filter(({ id }) => !held.has(id)),
            })),
          },
        ];
  const elsewhere = [...sent, ...stores];
  const { found: proved, absent } = matchStatement(
    statement,
    [...through(account.id).map(claimOf), ...others, ...elsewhere.flatMap(({ bank }) => bank)],
    qris.map(({ id }) => ({
      rates: fees.get(id) ?? [],
      missing: new Set(
        through(id)
          .filter(({ checkedOutcome }) => checkedOutcome === 'missing')
          .map((row) => row.id),
      ),
      claims: [
        ...through(id).map(claimOf),
        ...elsewhere.flatMap((store) =>
          store.qris.filter(({ accountId }) => accountId === id).flatMap(({ claims }) => claims),
        ),
      ],
    })),
  );
  // Money into the account this person is not shown (an owner's income, a loan) may be the line.
  const unsure = new Set(owner ? [] : through(account.id).map(({ id }) => id));
  const found = new Set([...proved].filter((id) => !unsure.has(id)));
  const inFile = (row: MoneyEntryRow): boolean => {
    const day = bankDayOf(row.createdAt);
    return day >= statement.from && day <= statement.to;
  };
  const open = (row: MoneyEntryRow): boolean => row.checkedOutcome !== 'matched';
  const asked = [account, ...qris]
    .flatMap(({ id }) => through(id))
    .filter((row) => {
      // One of the days just outside the file is listed only when a line of it proves it.
      if (!open(row) || !(inFile(row) || found.has(row.id))) return false;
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
    leftOut: unsaid.flatMap(({ id }) => through(id)).filter((row) => open(row) && inFile(row))
      .length,
    shared: stores.length > 0,
  };
}

/** Whether an account's statement is this store's alone. */
const ownOnly = (row: PaymentAccountRow, stores: number): boolean =>
  !row.central || row.storeIds.length === 1 || (row.storeIds.length === 0 && stores === 1);

/** Why a file was not matched: what other devices recorded into the account cannot be told. */
type UnknownProblem =
  | 'offline'
  | 'denied'
  | 'unavailable'
  | 'behind'
  | 'offlineHere'
  | 'unavailableHere'
  | 'behindHere';

/** The bank account each QRIS is paid into, as last said on this device; null for none here. */
type PaidInto = Readonly<Record<string, string | null>>;

/** The QRIS paid into `bank`, and those nobody said are paid into another account. */
export function qrisOf(
  bank: PaymentAccountRow | null,
  banks: readonly PaymentAccountRow[],
  qris: readonly PaymentAccountRow[],
  said: PaidInto,
): {
  readonly through: readonly PaymentAccountRow[];
  readonly unsaid: readonly PaymentAccountRow[];
} {
  // With one bank account every QRIS is paid into it; with more, the owner says which.
  const alone = banks.length === 1 ? banks[0]!.id : undefined;
  const intoOf = (id: string): string | null | undefined => {
    const into = said[id];
    // An account there is no more says nothing.
    return into === null || banks.some((row) => row.id === into) ? into : alone;
  };
  return {
    through: qris.filter((row) => bank !== null && intoOf(row.id) === bank.id),
    unsaid: qris.filter((row) => intoOf(row.id) == null),
  };
}

/** What every device recorded, as far as a match may rest on it, or why it cannot be told. */
export function knownOf(
  outcome: StatementElsewhereOutcome,
  sharing: boolean,
): StatementKnown | UnknownProblem {
  if (outcome.kind === 'listed') return outcome;
  if (sharing || outcome.kind === 'denied') return outcome.kind;
  // The store's only device holds all there is to know of its own account.
  if (outcome.alone) return { own: null, others: [] };
  return outcome.kind === 'offline' ? 'offlineHere' : 'unavailableHere';
}

function paidIntoFrom(saved: string | null | undefined): PaidInto {
  try {
    const read: unknown = JSON.parse(saved ?? '{}');
    return typeof read === 'object' && read !== null ? (read as PaidInto) : {};
  } catch {
    return {};
  }
}

export type StatementFile = { readonly name: string; readonly bytes: Uint8Array | null };

export function useStatementCheck(now: () => number, onSaved: (words: string) => void) {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const accounts = useMoneyQuery(async (rt) => {
    const [{ rows }, stores, saved] = await Promise.all([
      rt.query('paymentAccounts', {}),
      rt.stores(),
      rt.statementQris?.read(),
    ]);
    return {
      all: rows,
      remembered: paidIntoFrom(saved),
      shared: rows.filter((row) => !ownOnly(row, stores.length)).map(({ id }) => id),
    };
  }, 'statementAccounts');
  const { all, shared, remembered } =
    accounts.status === 'ready' ? accounts.data : { all: [], shared: [], remembered: {} };
  const banks = all.filter((row) => row.kind === 'transfer');
  const qris = all.filter((row) => row.kind === 'qris');
  const [picked, setPicked] = useState<string | null>(null);
  const [said, setSaid] = useState<PaidInto>({});
  const [problem, setProblem] = useState<{
    readonly kind: StatementProblem | UnknownProblem;
    readonly row?: number | undefined;
    /** The device `behindHere` is about. */
    readonly device?: string | undefined;
  } | null>(null);
  const [result, setResult] = useState<StatementResult | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const bank = banks.find((row) => row.id === picked) ?? (banks.length === 1 ? banks[0]! : null);
  const into: PaidInto = { ...remembered, ...said };
  const { through, unsaid } = qrisOf(bank, banks, qris, into);
  const sharing = bank !== null && [bank, ...through].some(({ id }) => shared.includes(id));

  const read = (file: StatementFile | null): void => {
    if (file === null || bank === null) return;
    setProblem(null);
    void runner.run(async () => {
      const read =
        file.bytes === null
          ? ({ ok: false, problem: 'notRead', row: undefined } as const)
          : readStatementFile(file.bytes, now());
      if (!read.ok) {
        setResult(null);
        setProblem({ kind: read.problem, row: read.row });
        return;
      }
      const outcome = await runtime.statementElsewhere?.({
        bankId: bank.id,
        qrisIds: through.map(({ id }) => id),
        ...claimWindow(read.statement),
      });
      const known = knownOf(outcome ?? { kind: 'unavailable', alone: false }, sharing);
      if (typeof known === 'string') {
        setResult(null);
        setProblem({ kind: known });
        return;
      }
      const checked = await checkStatement(
        runtime,
        read.statement,
        { account: bank, qris: through, unsaid, accounts: all },
        known,
      );
      // Not one day of the file is known of every device.
      const none = checked.to < checked.from;
      if (none) {
        setProblem(
          checked.behind?.store === null
            ? { kind: 'behindHere', device: lateDevice(checked.behind) }
            : { kind: 'behind' },
        );
      }
      setResult(none ? null : checked);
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
    /** Under the period, when it ends before the file does: who has not reported since when. */
    behind: result === null ? null : behindWords(result),
    /** Payments the file could not be held against, for want of saying where their QRIS pays. */
    leftOut:
      result === null || result.leftOut === 0
        ? null
        : tm('money.statement.leftOut', { count: result.leftOut }),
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
    qris: qris.map((row) => ({ id: row.id, name: row.name, on: through.includes(row) })),
    setQris: (id: string, on: boolean) => {
      const next = { ...into, [id]: on && bank !== null ? bank.id : null };
      setSaid(next);
      setResult(null);
      // Only a convenience: one that cannot be kept is asked again.
      void runtime.statementQris?.write(JSON.stringify(next)).catch(() => undefined);
    },
    /** The device's own picker; the PC's page uses the browser's where there is none. */
    pick:
      runtime.pickStatement === undefined
        ? undefined
        : () => void runtime.pickStatement?.().then(read),
    read,
    problem:
      problem === null
        ? null
        : tm(`money.statement.problem.${problem.kind}`, {
            row: problem.row ?? 0,
            device: problem.device ?? '',
          }),
    result,
    save,
    /** How far the saving is, while it runs. */
    progress:
      saved === null || result === null
        ? null
        : tm('money.statement.saving', { done: saved, count: result.found.length }),
  };
}
