// "Cocokkan dengan file mutasi", the same on the phone and the PC: a statement the owner downloaded
// ticks off every payment it proves (statement-match.ts), and only the rest is left to look up. The
// file is read here and forgotten. A line may be money this device has not heard of yet, from
// another device of the store or from another store on the same account: what they recorded is asked
// of the server and held against the lines, up to the day all of them have reported.
import { formatDay, formatDayInText, formatMoney, formatSignedMoney } from '@bolusi/i18n';
import { MAX_STATEMENT_DAYS, storeDayOf, type StatementLedger } from '@bolusi/schemas';
import { useState } from 'react';

import { useActionRunner, useToast } from '../screen-kit/index.js';

import { MONEY_PERMISSION, paymentAccountRef } from './constants.js';
import { tm } from './i18n.js';
import { useMethodAccess } from './methods.js';
import { namesOf, openBanks, paidInto } from './paid-into.js';
import { checkLine, type CheckLine } from './payment-checks.js';
import type { MoneyEntryRow, PaymentAccountRow } from './queries.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyRuntime } from './runtime.js';
import {
  bankDayOf,
  bankDayStart,
  readStatementFile,
  type Statement,
  type StatementLine,
  type StatementProblem,
} from './statement.js';
import { claimOf, storeMoneyIn } from './statement-claims.js';
import type { StatementElsewhereOutcome, StoreRecorded } from './statement-elsewhere.js';
import {
  isSettlementFee,
  MATCH_DAYS,
  matchStatement,
  saysCard,
  saysQris,
  unknownLines,
  type Claim,
} from './statement-match.js';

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
  /** Payments of those days through a QRIS nobody said an account of. */
  readonly leftOut: number;
  /** Whether other stores' money is on the statement too. */
  readonly shared: boolean;
  /** The account's balance beside the bank's; null when the books of every device are not known. */
  readonly books: StatementBooks | null;
}

/** The bank's balance and the books', at the end of the last day matched. */
export interface StatementBooks {
  /** Null where the file writes no balance. */
  readonly bank: number | null;
  /** What the account, its QRIS and its card machines hold by the books. */
  readonly bolusi: number;
  /** QRIS and card money the bank has not paid out yet, less what it kept so far. */
  readonly waiting: number;
  /** Whether the balance the account started with is recorded: without it the books cannot agree. */
  readonly started: boolean;
  /** Lines the books know nothing of, oldest first. */
  readonly unknown: readonly UnknownLine[];
  /**
   * Whether the file pays out the money of a QRIS or card machine nobody said is paid into this
   * account, or may, where its words do not say of what: the difference is then not a starting
   * balance.
   */
  readonly cardMoney: boolean;
}

export interface UnknownLine extends StatementLine {
  /**
   * What it is when it is not to be recorded on its own: `payout` pays out card or QRIS money whose
   * method is not said to be paid into this account, `counted` is a fee Bolusi records by itself every night, and
   * `closed` is of a month the books no longer take records in.
   */
  readonly is: 'payout' | 'counted' | 'closed' | null;
  /** When a later record of the same amount was made, which may be this money; null for none. */
  readonly recordedOn: number | null;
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

/** How long after a line its record may still have been typed. */
const TYPED_LATE_DAYS = 31;
const DAY_MS = 86_400_000;

/** The days asked of the server: those, and the ones after them a line may have been typed in on. */
export function askWindow(statement: Statement, now: number) {
  const { from, before } = claimWindow(statement);
  const until = Math.min(
    before + TYPED_LATE_DAYS * DAY_MS,
    bankDayStart(bankDayOf(now) + 1),
    from + MAX_STATEMENT_DAYS * DAY_MS,
  );
  return { from, before: Math.max(before, until) };
}

export interface StatementAccounts {
  readonly account: PaymentAccountRow;
  /** The QRIS paid into it. */
  readonly qris: readonly PaymentAccountRow[];
  /** The card machines paid into it. */
  readonly cards?: readonly PaymentAccountRow[];
  /** Methods nobody said are paid into it or into another account. */
  readonly unsaid?: readonly PaymentAccountRow[];
  readonly accounts: readonly PaymentAccountRow[];
}

/** What the server holds of the account: this store's, and the other stores' using it. */
export interface StatementKnown {
  readonly own: StoreRecorded | null;
  readonly others: readonly StoreRecorded[];
  readonly ledger?: StatementLedger | undefined;
}

/** What a statement of `account` says about the payments through it and its QRIS. */
export async function checkStatement(
  rt: MoneyRuntime,
  file: Statement,
  { account, qris, cards = [], unsaid = [], accounts }: StatementAccounts,
  known: StatementKnown = { own: null, others: [] },
): Promise<StatementResult> {
  const { ledger } = known;
  const unsaidQris = unsaid.filter(({ kind }) => kind === 'qris');
  const unsaidCards = unsaid.filter(({ kind }) => kind === 'edc');
  // The payments held against the lines are those of the file's own days; the ledger runs on.
  const { before } = claimWindow(file);
  const inWindow = (store: StoreRecorded): StoreRecorded => ({
    ...store,
    bank: store.bank.filter(({ at }) => at < before),
    qris: store.qris.map((one) => ({ ...one, claims: one.claims.filter(({ at }) => at < before) })),
  });
  const own = known.own === null ? null : inWindow(known.own);
  const stores = known.others.map(inWindow);
  const { behind, known: statement } = readable(file, own, stores);
  const {
    checks,
    others,
    cards: cardClaims,
  } = await storeMoneyIn(rt, {
    bankId: account.id,
    qrisIds: [...qris, ...unsaidQris].map(({ id }) => id),
    cardIds: cards.map(({ id }) => id),
    ...claimWindow(file),
  });
  // Fees are the owners' to read; for anyone else a batch is matched on its whole amount only.
  const owner = matchesByFile(rt.hasPermission);
  const fees = new Map(
    owner
      ? (await rt.query('methodFees', {})).rows.map((row) => [row.accountId, row.rates] as const)
      : [],
  );
  const openFrom = (await rt.booksOpenFrom?.()) ?? null;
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
  const qrisClaims = (id: string): readonly Claim[] => [
    ...through(id).map(claimOf),
    ...elsewhere.flatMap((store) =>
      store.qris.filter(({ accountId }) => accountId === id).flatMap(({ claims }) => claims),
    ),
  ];
  // Other stores' QRIS paid into this account too, which this device does not know of.
  const named = new Set([...qris, ...unsaidQris].map(({ id }) => id));
  const foreign = [
    ...new Set(elsewhere.flatMap((store) => store.qris.map(({ accountId }) => accountId))),
  ].filter((id) => !named.has(id));
  const {
    found: proved,
    absent,
    payouts,
    batches,
  } = matchStatement(
    statement,
    [...through(account.id).map(claimOf), ...others, ...elsewhere.flatMap(({ bank }) => bank)],
    [...qris.map(({ id }) => id), ...foreign].map((id) => ({
      rates: fees.get(id) ?? [],
      missing: new Set(
        through(id)
          .filter(({ checkedOutcome }) => checkedOutcome === 'missing')
          .map((row) => row.id),
      ),
      claims: qrisClaims(id),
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
    leftOut: unsaidQris.flatMap(({ id }) => through(id)).filter((row) => open(row) && inFile(row))
      .length,
    shared: stores.length > 0,
    books:
      ledger === undefined || !owner
        ? null
        : booksOf(statement, ledger, {
            payouts,
            batches,
            proved,
            openFrom,
            takesQris: qris.length + foreign.length > 0,
            // A machine only other stores use shows in the books of them all alone.
            takesCards: cards.length > 0 || ledger.cards.length > 0,
            qrisUnsaid: unsaidQris.length > 0,
            cardsUnsaid: unsaidCards.length > 0,
            feesCounted: [...qris, ...cards, ...unsaid].some(({ id }) =>
              (fees.get(id) ?? []).some(({ percent }) => percent > 0),
            ),
            // What this device recorded and has not sent yet.
            bank: [...through(account.id).map(claimOf), ...others],
            qris: [...qris.map(({ id }) => id), ...foreign].flatMap(qrisClaims),
            cards: cardClaims,
          }),
  };
}

function booksOf(
  { lines, to }: Statement,
  ledger: StatementLedger,
  match: {
    readonly payouts: ReadonlySet<number>;
    readonly batches: ReadonlySet<number>;
    readonly proved: ReadonlySet<string>;
    /** The first store month the books take records in; null when never heard. */
    readonly openFrom: string | null;
    /** Whether a QRIS and whether a card machine is paid into this account. */
    readonly takesQris: boolean;
    readonly takesCards: boolean;
    /** Whether the store has a QRIS and whether a card machine whose account nobody has said. */
    readonly qrisUnsaid: boolean;
    readonly cardsUnsaid: boolean;
    /** Whether Bolusi records what the bank keeps of those payments by itself. */
    readonly feesCounted: boolean;
    readonly bank: readonly Claim[];
    readonly qris: readonly Claim[];
    readonly cards: readonly Claim[];
  },
): StatementBooks {
  const sum = (rows: readonly { readonly amount: number }[]): number =>
    rows.reduce((total, { amount }) => total + amount, 0);
  const notIn = (sent: readonly Claim[], held: readonly Claim[]): readonly Claim[] => {
    const known = new Set(sent.map(({ id }) => id));
    return held.filter(({ id }) => !known.has(id));
  };
  const unsent = notIn(ledger.bank, match.bank);
  const unsentQris = notIn(ledger.qris, match.qris);
  const unsentCards = notIn(ledger.cards, match.cards);
  const end = bankDayStart(to + 1);
  const moves = [...ledger.bank, ...unsent];
  const after = [...moves, ...ledger.qris, ...unsentQris, ...ledger.cards, ...unsentCards].filter(
    ({ at }) => at >= end,
  );
  /** By its words, whether a payout or a fee is of either kind; words that name neither may be both. */
  const either = (text: string, qris: boolean, cards: boolean): boolean =>
    saysCard(text) ? cards : saysQris(text) ? qris : qris || cards;
  const loosePayout = ({ at }: StatementLine): boolean =>
    match.payouts.has(at) && !match.batches.has(at);
  // Money of a method nobody said is paid in here, which the books hold in its own account.
  const elsewhere = (line: StatementLine): boolean =>
    loosePayout(line) && !either(line.text, match.takesQris, match.takesCards);
  // A payout recorded by hand moves money both accounts hold together: it leaves nothing waiting.
  // Where the file names no payout, that move is what tells the payment it paid out is in.
  const moved = new Set(moves.map(({ id }) => id));
  // The bank pays QRIS and cards out in batches, each on its own, a day or more later: what came in
  // since the last one waits.
  const waitingOf = (
    claims: readonly Claim[],
    paysOut: (line: StatementLine) => boolean,
  ): readonly Claim[] => {
    const paidOut = lines.filter((line) => match.payouts.has(line.at) && paysOut(line)).at(-1)?.day;
    const since = paidOut ?? to - MATCH_DAYS.after;
    return claims.filter(({ id, at }) => {
      const day = bankDayOf(at);
      return (
        day >= since &&
        day <= to &&
        !match.proved.has(id) &&
        (paidOut === undefined || !moved.has(id))
      );
    });
  };
  const waiting = [
    ...waitingOf(
      [...ledger.qris, ...unsentQris],
      (line) => !(loosePayout(line) && saysCard(line.text)),
    ),
    ...waitingOf(
      [...ledger.cards, ...unsentCards],
      (line) => loosePayout(line) && !saysQris(line.text),
    ),
  ];
  const unknown = unknownLines(
    lines.filter(
      (line) =>
        (!match.payouts.has(line.at) || elsewhere(line)) &&
        line.unsided !== true &&
        // What came before the store's first record is part of the balance it started with.
        ledger.since !== null &&
        line.day >= bankDayOf(ledger.since),
    ),
    moves,
  ).flatMap(({ line, recordedOn }): UnknownLine[] => {
    const counted = line.amount < 0 && match.feesCounted && isSettlementFee(line.text);
    // The fee of a method paid into this account is in its balance already.
    if (counted && either(line.text, match.takesQris, match.takesCards)) return [];
    const closed =
      match.openFrom !== null && storeDayOf(bankDayStart(line.day)).slice(0, 7) < match.openFrom;
    const is = elsewhere(line) ? 'payout' : counted ? 'counted' : closed ? 'closed' : null;
    return [{ ...line, recordedOn, is }];
  });
  return {
    bank: lines.at(-1)?.balance ?? null,
    bolusi: ledger.balance + sum(unsent) + sum(unsentQris) + sum(unsentCards) - sum(after),
    waiting: sum(waiting),
    started: ledger.started,
    unknown,
    cardMoney:
      unknown.some(({ is }) => is === 'payout' || is === 'counted') ||
      lines.some(
        (line) =>
          loosePayout(line) &&
          !elsewhere(line) &&
          either(line.text, match.qrisUnsaid, match.cardsUnsaid),
      ),
  };
}

/** Whether an account's statement is this store's alone. */
export const ownOnly = (row: PaymentAccountRow, stores: number): boolean =>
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

/** A line as a list shows it. */
export function lineWords(line: StatementLine): {
  readonly text: string;
  readonly day: string;
  readonly amount: string;
} {
  const text = line.text.replace(/\s+/g, ' ').trim();
  return {
    text: text === '' ? tm('money.statement.line.noText') : text,
    day: formatDay(bankDayStart(line.day)),
    amount: formatSignedMoney(Math.round(line.amount)),
  };
}

/** What is said under a line the books know nothing of; null when "Catat" says it all. */
export function lineNote({ is, recordedOn }: UnknownLine): string | null {
  if (is !== null) return tm(`money.statement.unknown.${is}`);
  return recordedOn === null
    ? null
    : tm('money.statement.unknown.maybe', { day: formatDay(recordedOn) });
}

/** How the balance is said on the result. */
export interface BalanceView {
  /** The day both are read at the end of. */
  readonly asOf: string;
  readonly rows: readonly { readonly id: string; readonly label: string; readonly value: string }[];
  /** Whether they agree; null where they cannot be compared. */
  readonly agrees: boolean | null;
  /** What they come to: how far apart, or what stands in the way of comparing. */
  readonly words: string;
  /** The starting balance that would make them agree; null when one is recorded or none would. */
  readonly start: number | null;
  readonly unknown: readonly UnknownLine[];
  /** Where to look when they differ though every line of the file is recorded. */
  readonly unexplained: string | null;
}

export function balanceView(
  books: StatementBooks,
  noted: ReadonlySet<number>,
  /** The starting balance recorded from this result. */
  opened: number | null,
  to: number,
): BalanceView {
  const sum = (lines: readonly StatementLine[]): number =>
    lines.reduce((total, { amount }) => total + amount, 0);
  const unknown = books.unknown.filter(({ at }) => !noted.has(at));
  const bolusi =
    books.bolusi + (opened ?? 0) + sum(books.unknown.filter(({ at }) => noted.has(at)));
  const waiting = Math.round(books.waiting);
  const row = (id: 'bank' | 'bolusi' | 'waiting' | 'expected', value: string) => ({
    id,
    label: tm(`money.statement.balance.${id}`),
    value,
  });
  // The books count rupiah, a bank its interest in cents.
  const apart = books.bank === null ? null : Math.round(books.bank - bolusi + books.waiting);
  // What the account held before the books, if every line left were recorded.
  const before = apart === null || books.cardMoney ? null : Math.round(apart - sum(unknown));
  // One that held nothing then needs no record of it.
  const started = books.started || opened !== null || (before !== null && Math.abs(before) <= 1);
  const agrees = !started || apart === null ? null : Math.abs(apart) <= 1;
  const start = started ? null : before;
  const words = ((): string => {
    if (!started) return tm('money.statement.balance.noStart');
    if (apart === null) return tm('money.statement.balance.noFigure');
    if (agrees === true) return tm('money.statement.balance.agrees');
    return tm(apart > 0 ? 'money.statement.balance.more' : 'money.statement.balance.less', {
      amount: formatMoney(Math.abs(apart)),
    });
  })();
  return {
    asOf: tm('money.statement.balance.asOf', { date: formatDayInText(to) }),
    rows: [
      ...(started ? [row('bolusi', formatMoney(Math.round(bolusi)))] : []),
      ...(started && waiting > 0
        ? [
            row('waiting', formatSignedMoney(-waiting)),
            row('expected', formatMoney(Math.round(bolusi) - waiting)),
          ]
        : []),
      ...(books.bank === null ? [] : [row('bank', formatMoney(Math.round(books.bank)))]),
    ],
    agrees,
    words,
    start: start !== null && start > 0 ? start : null,
    unknown,
    unexplained:
      agrees === false && unknown.length === 0 ? tm('money.statement.balance.unexplained') : null,
  };
}

export type StatementFile = { readonly name: string; readonly bytes: Uint8Array | null };

/** `bankId`: the bank account picked already, null for none. */
export function useStatementCheck(
  now: () => number,
  onSaved: (words: string) => void,
  bankId: string | null = null,
) {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const accounts = useMoneyQuery(async (rt) => {
    const [{ rows }, stores] = await Promise.all([
      rt.query('paymentAccounts', { includeInactive: true }),
      rt.stores(),
    ]);
    return {
      all: rows,
      shared: rows.filter((row) => !ownOnly(row, stores.length)).map(({ id }) => id),
    };
  }, 'statementAccounts');
  const access = useMethodAccess();
  const { all, shared } = accounts.status === 'ready' ? accounts.data : { all: [], shared: [] };
  const banks = openBanks(all);
  const [picked, setPicked] = useState<string | null>(bankId);
  const [problem, setProblem] = useState<{
    readonly kind: StatementProblem | UnknownProblem;
    readonly row?: number | undefined;
    /** The device `behindHere` is about. */
    readonly device?: string | undefined;
  } | null>(null);
  const [result, setResult] = useState<StatementResult | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  // The lines recorded since the file was read, and the balance at the start.
  const [noted, setNoted] = useState<ReadonlySet<number>>(new Set());
  const [opened, setOpened] = useState<number | null>(null);
  // Set anew by each line recorded, for the phone to come back to the ones left.
  const [recorded, setRecorded] = useState<object | null>(null);
  const toast = useToast();
  const bank = banks.find((row) => row.id === picked) ?? (banks.length === 1 ? banks[0]! : null);
  const { qris, cards, unsaid } = paidInto(bank, all);
  const through = [...qris, ...cards];
  const unsaidNow = unsaid.filter(({ active }) => active);
  const sharing = bank !== null && [bank, ...through].some(({ id }) => shared.includes(id));

  const read = (file: StatementFile | null): void => {
    if (file === null || bank === null) return;
    setProblem(null);
    setNoted(new Set());
    setOpened(null);
    setRecorded(null);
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
        qrisIds: qris.map(({ id }) => id),
        cardIds: cards.map(({ id }) => id),
        ...askWindow(read.statement, now()),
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
        { account: bank, qris, cards, unsaid, accounts: all },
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
  const balance =
    result?.books == null ? null : balanceView(result.books, noted, opened, result.to);
  return {
    runner,
    /** The bank's balance beside the books', and the lines the books do not know. */
    balance,
    recorded,
    /** A line of the result recorded: it leaves the list, and the books count it. */
    noteLine: (line: StatementLine, words: string) => {
      setNoted((at) => new Set([...at, line.at]));
      setRecorded({});
      toast?.({ message: words });
    },
    /** Records the balance at the start that makes the books agree with the file. */
    recordStart: () => {
      const amount = balance?.start ?? null;
      if (amount === null || bank === null) return;
      void runner
        .run(() =>
          runtime.run('recordBookEntry', {
            entry: { kind: 'opening_balance', amount, source: paymentAccountRef(bank.id) },
          }),
        )
        .then((saved) => {
          if (saved === undefined) return;
          setOpened(amount);
          toast?.({
            message: tm('money.statement.balance.started', { amount: formatMoney(amount) }),
          });
        });
    },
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
    /** The QRIS and card machines whose money the file holds too; null for none. */
    includes: namesOf(through),
    /** Those nobody has said an account of, and the first this person may put right. */
    unsaid:
      unsaidNow.length === 0
        ? null
        : {
            words: tm('money.statement.unsaid', { names: namesOf(unsaidNow) ?? '' }),
            fix: unsaidNow.find(access.mayEdit) ?? null,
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
