// "Cocokkan mutasi", shared by the phone and the PC: the transfer, QRIS and EDC payments the
// counter took by hand, for an owner to tick off against the bank statement. A payment Xendit
// confirmed is not here, nor a cancelled one. One flagged missing stays, with who took it and who
// flagged it, until it is found (matched) or cancelled. Card payments are ticked off a settlement at
// a time ("Settlement EDC"): the machine's slip beside what Bolusi has, and only where the two
// differ, payment by payment.
import { formatDayInText, formatDayTime, formatMoney, joinFactsWhole } from '@bolusi/i18n';
import { useState } from 'react';

import type { CardSettlementRow } from './card-settlements.js';
import {
  CASH_ACCOUNT,
  handedToOwner,
  MONEY_PERMISSION,
  settledFrom,
  type PaymentCheckOutcome,
} from './constants.js';
import { tm } from './i18n.js';
import { accountLabel, CASH_MOVE_LABEL, firstSlipLine } from './kas.js';
import type { MoneyEntryRow, PaymentAccountRow } from './queries.js';
import { useMoneyQuery, useMoneyRuntime } from './runtime.js';
import {
  useActionRunner,
  useDoneNote,
  type ActionRunner,
  type QueryState,
} from '../screen-kit/index.js';

/** The most `paymentChecks` returns at once; more pages load on demand. */
const PAGE = 200;

export interface PaymentChecks {
  readonly rows: readonly MoneyEntryRow[];
  /** Found on the statement today, to look over and put right; empty unless asked for. */
  readonly matched: readonly MoneyEntryRow[];
  /** The card machines' settlements to check, those matched today too, and what is not settled. */
  readonly cards: readonly CardSettlementRow[];
  /** More waiting than the pages read so far. */
  readonly more: boolean;
  readonly customers: ReadonlyMap<string, string>;
  readonly accounts: readonly PaymentAccountRow[];
}

/** Whether this person ticks payments off: the owners, or whom they gave it to. */
export function useMayCheckPayments(): boolean {
  return useMoneyRuntime().hasPermission(MONEY_PERMISSION.checkPayments);
}

const NONE: PaymentChecks = {
  rows: [],
  matched: [],
  cards: [],
  more: false,
  customers: new Map(),
  accounts: [],
};

/**
 * The payments still to check, oldest first, `pages` pages of them; `nonce` reads them again.
 * `matchedSince` adds those found on the statement since then (the day's start), so a slip can
 * still be put right.
 * Nothing for someone who may not check them, so the board asks nothing it cannot read.
 */
export function usePaymentChecks(
  pages: number,
  nonce: number,
  matchedSince: number | null = null,
): QueryState<PaymentChecks> {
  const may = useMayCheckPayments();
  return useMoneyQuery<PaymentChecks>(
    async (rt) => {
      if (!may) return NONE;
      const rows: MoneyEntryRow[] = [];
      let cursor: string | null | undefined;
      for (let page = 0; page < pages; page += 1) {
        const result = await rt.query('paymentChecks', {
          limit: PAGE,
          ...(cursor === undefined || cursor === null ? {} : { cursor }),
        });
        rows.push(...result.rows);
        cursor = result.nextCursor;
        if (cursor === null) break;
      }
      const matched =
        matchedSince === null
          ? []
          : (await rt.query('paymentChecks', { matchedSince, limit: PAGE })).rows;
      const cards = (
        await rt.query('cardSettlements', matchedSince === null ? {} : { matchedSince })
      ).rows;
      const [customers, accounts] = await Promise.all([
        rt.customersOf(
          [...rows, ...matched]
            .filter((row) => row.documentKind !== null && row.documentId !== null)
            .map((row) => ({ kind: row.documentKind!, id: row.documentId! })),
        ),
        rt
          .query('paymentAccounts', { includeInactive: true })
          .then((result) => result.rows)
          .catch(() => [] as PaymentAccountRow[]),
      ]);
      return {
        rows,
        matched,
        cards,
        more: cursor !== null && cursor !== undefined,
        customers,
        accounts,
      };
    },
    `paymentChecks:${String(may)}:${String(pages)}:${String(nonce)}:${String(matchedSince)}`,
  );
}

/** How many payments wait for the owner: never checked, and flagged missing. */
export interface PaymentChecksCount {
  /** Both together. */
  readonly open: number;
  readonly unchecked: number;
  readonly missing: number;
  /** More than one page waits: the count is at least `open`. */
  readonly more: boolean;
}

/** `today`: the day's start. Card payments of an earlier day with no settlement yet wait too. */
export function checksCount(checks: PaymentChecks, today: number): PaymentChecksCount {
  const waiting = [
    ...checks.rows.map((row) => row.checkedOutcome),
    ...checks.cards
      .filter((card) =>
        card.entry === null
          ? (card.totals.since ?? today) < today
          : card.entry.checkedOutcome !== 'matched',
      )
      .map((card) => card.entry?.checkedOutcome ?? null),
  ];
  const missing = waiting.filter((outcome) => outcome === 'missing').length;
  return {
    open: waiting.length,
    unchecked: waiting.length - missing,
    missing,
    more: checks.more,
  };
}

/** One line of Cocokkan mutasi: a payment or deposit, or a card machine's settlement. */
export interface CheckItem {
  readonly id: string;
  /** Null only for card payments not settled yet, which nothing can be answered for. */
  readonly entry: MoneyEntryRow | null;
  readonly card: CardSettlementRow | null;
}

export interface CheckGroups {
  readonly missing: readonly CheckItem[];
  readonly open: readonly CheckItem[];
  readonly unsettled: readonly CheckItem[];
  readonly matched: readonly CheckItem[];
}

/** The list in the order it is worked down: flagged, open, not settled yet, then today's finds. */
export function checkGroups({ rows, matched, cards }: PaymentChecks): CheckGroups {
  const items: CheckItem[] = [
    ...rows.map((entry) => ({ id: entry.id, entry, card: null })),
    ...matched.map((entry) => ({ id: entry.id, entry, card: null })),
    ...cards.map((card) => ({ id: cardKey(card), entry: card.entry, card })),
  ];
  const of = (outcome: PaymentCheckOutcome | null) =>
    items
      .filter((item) => item.entry !== null && item.entry.checkedOutcome === outcome)
      .sort((a, b) => a.entry!.createdAt - b.entry!.createdAt);
  return {
    missing: of('missing'),
    open: of(null),
    unsettled: items.filter((item) => item.entry === null),
    matched: of('matched'),
  };
}

export function cardKey(card: CardSettlementRow): string {
  return card.entry?.id ?? `open:${card.account}`;
}

/**
 * One payment as the list shows it. What tells payments apart leads: for whom (the customer, else
 * the nota, else the method), with its amount; then what the owner finds on the statement (by what
 * and when, the nota and the bank reference), who took it, and who answered it and when.
 */
export interface CheckLine {
  readonly title: string;
  readonly method: string;
  /**
   * What to look for on the statement, each line whole: "Transfer BRI · 28/11/2026 17.37", then
   * "K7Q-0098 · Ref. BRI-TRX-771201". A wrap moves a fact whole, never leaving a "·" at a line's end.
   */
  readonly facts: readonly string[];
  /** "Diterima oleh Siti", quieter than the facts. */
  readonly takenBy: string | null;
  /** Answered already: who and when ("Ditandai oleh Andi · 28/11/2026 17.40"). */
  readonly checkedBy: string | null;
  readonly state: 'open' | 'missing' | 'matched' | 'unsettled';
  /** A settlement's total beside Bolusi's: the same, or by how much they differ. */
  readonly gap: { readonly text: string; readonly tone: 'success' | 'danger' } | null;
  /** The answers it can still take, "Cocok" first. */
  readonly answers: readonly PaymentCheckOutcome[];
}

export function checkLine(
  entry: MoneyEntryRow,
  accounts: readonly PaymentAccountRow[],
  customer: string | null,
): CheckLine {
  const state = entry.checkedOutcome ?? 'open';
  // Cash handed to the owner came out of a drawer; everything else went into an account.
  const handed = handedToOwner(entry);
  const method = accountLabel(
    handed ? (entry.drawer ?? CASH_ACCOUNT) : (entry.account ?? ''),
    accounts,
    [],
  );
  const deposit = entry.kind === 'cash_moved';
  const title =
    customer ??
    entry.documentLabel ??
    (deposit ? tm(handed ? CASH_MOVE_LABEL.withdrawal : CASH_MOVE_LABEL.deposit) : method);
  const facts = [
    joinFactsWhole(present([title === method ? null : method, formatDayTime(entry.createdAt)])),
    joinFactsWhole(
      present([
        title === entry.documentLabel ? null : entry.documentLabel,
        entry.reference === null || entry.reference === ''
          ? null
          : tm('money.checks.reference', { value: entry.reference }),
      ]),
    ),
  ].filter((line) => line !== '');
  const by = entry.checkedByName;
  return {
    title,
    method,
    facts,
    takenBy:
      entry.createdByName === null
        ? null
        : joinFactsWhole([
            tm(deposit ? 'money.checks.depositedBy' : 'money.checks.takenBy', {
              name: entry.createdByName,
            }),
          ]),
    // Beside an answer, so narrow: it may wrap between words, though never inside the name.
    checkedBy:
      state === 'open'
        ? null
        : present([
            by === null
              ? null
              : tm(state === 'missing' ? 'money.checks.flaggedBy' : 'money.checks.matchedBy', {
                  name: by.replace(/ /g, '\u00a0'),
                }),
            entry.checkedAt === null ? null : formatDayTime(entry.checkedAt),
          ]).join('\u00a0· '),
    state,
    gap: null,
    answers:
      state === 'missing'
        ? ['matched']
        : state === 'matched'
          ? ['missing']
          : ['matched', 'missing'],
  };
}

/** How a slip's total stands to what Bolusi has ("Kurang Rp 350.000 dari Bolusi"). */
export function cardGap(difference: number): NonNullable<CheckLine['gap']> {
  if (difference === 0) return { text: tm('money.checks.card.agrees'), tone: 'success' };
  return {
    text: joinFactsWhole([
      tm(difference > 0 ? 'money.checks.card.over' : 'money.checks.card.under', {
        amount: formatMoney(Math.abs(difference)),
      }),
    ]),
    tone: 'danger',
  };
}

/** A card machine's settlement, or what it has not settled yet, as the list shows it. */
export function cardLine(card: CardSettlementRow): CheckLine {
  const payments = tm('money.checks.card.payments', { count: card.totals.payments });
  if (card.entry === null) {
    return {
      title: card.name,
      method: card.name,
      facts: [
        joinFactsWhole(
          present([
            payments,
            card.totals.since === null
              ? null
              : tm('money.checks.card.since', { date: formatDayInText(card.totals.since) }),
          ]),
        ),
      ],
      takenBy: null,
      checkedBy: null,
      state: 'unsettled',
      gap: null,
      answers: [],
    };
  }
  const line = checkLine(card.entry, [], null);
  return {
    ...line,
    title: card.name,
    method: card.name,
    facts: [
      joinFactsWhole([tm('money.card.title'), formatDayTime(card.entry.createdAt), payments]),
    ],
    takenBy: joinFactsWhole(
      present([
        card.entry.createdByName === null
          ? null
          : tm('money.checks.card.recordedBy', { name: card.entry.createdByName }),
        firstSlipLine(card.entry.firstCounted),
      ]),
    ),
    gap: card.difference === null ? null : cardGap(card.difference),
  };
}

/** One line of the list, whatever it is. */
export function itemLine(item: CheckItem, checks: PaymentChecks): CheckLine {
  if (item.card !== null) return cardLine(item.card);
  const entry = item.entry!;
  return checkLine(
    entry,
    checks.accounts,
    entry.documentId === null ? null : (checks.customers.get(entry.documentId) ?? null),
  );
}

/** What a list line is worth: the slip's total, or what Bolusi has while not settled. */
export function itemAmount(item: CheckItem): number {
  return item.entry?.amount ?? item.card?.totals.expected ?? 0;
}

function present(parts: readonly (string | null)[]): string[] {
  return parts.filter((part): part is string => part !== null && part !== '');
}

/** The button for each answer: short, so both share a row at a large font ("Cocok", "Tidak ada"). */
export const CHECK_ANSWER_KEY = {
  matched: 'money.checks.matched',
  missing: 'money.checks.notFound',
} as const satisfies Record<PaymentCheckOutcome, string>;

/** Each answer in full, for a reader that hears the button out of its list ("Tidak ada di mutasi"). */
export const CHECK_ANSWER_SPOKEN_KEY = {
  matched: 'money.checks.matched',
  missing: 'money.checks.missingTitle',
} as const satisfies Record<PaymentCheckOutcome, string>;

/** Where a payment stands, as the phone's groups and the PC's status column name it. */
export const CHECK_STATE_KEY = {
  missing: 'money.checks.missingTitle',
  open: 'money.checks.openTitle',
  matched: 'money.checks.matched',
  unsettled: 'money.checks.card.open',
} as const satisfies Record<CheckLine['state'], string>;

/** Answering payments, shared by the phone and the PC: one at a time, the others wait. */
export interface CheckAnswers {
  /** The payment being answered, '' for a moment after one, or null. */
  readonly answering: string | null;
  /**
   * `title` names the payment in the done note ("Maria Kogoya: cocok."); `on` is the paper it was
   * looked for on, a card machine's slip or the account's statement.
   */
  readonly answer: (
    entry: MoneyEntryRow,
    outcome: PaymentCheckOutcome,
    title: string,
    on?: 'slip',
  ) => void;
  readonly errorCode: string | null;
  readonly clearError: () => void;
  /** The done note, where no toast host shows it (a screen drawn on its own). */
  readonly note: string | null;
  readonly clearNote: () => void;
}

/** How long the answers wait after one, while the list closes up. */
const SETTLE_MS = 400;

const DONE_KEY = {
  matched: 'money.checks.doneMatched',
  missing: 'money.checks.doneMissing',
} as const satisfies Record<PaymentCheckOutcome, string>;

export function useCheckAnswers(): CheckAnswers {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const { note, say } = useDoneNote();
  const [answering, setAnswering] = useState<string | null>(null);
  return {
    answering,
    answer: (entry, outcome, title, on) => {
      if (answering !== null) return;
      setAnswering(entry.id);
      // Batalkan puts back the answer it had: unchecked, or flagged missing.
      const before = entry.checkedOutcome;
      let done = false;
      void runner
        .run(async () => {
          await runtime.run('checkPayment', { entryId: entry.id, outcome });
          done = true;
        })
        .finally(() => {
          if (!done) {
            setAnswering(null);
            return;
          }
          // The answered row leaves and the next slides up under the finger: its answers wait a
          // moment, so a quick second tap does not land on a payment nobody looked at.
          // No row is busy meanwhile (the empty id), though none can be answered.
          setAnswering('');
          setTimeout(() => setAnswering(null), SETTLE_MS);
          say(
            tm(
              on === 'slip' && outcome === 'missing'
                ? 'money.checks.card.doneMissing'
                : DONE_KEY[outcome],
              { title },
            ),
            async () => {
              await runtime.run('checkPayment', { entryId: entry.id, outcome: before });
            },
            [entry.id],
            // Money that may be missing is no good news: no success tick.
            outcome === 'missing' ? 'neutral' : 'success',
          );
        });
    },
    errorCode: runner.errorCode,
    clearError: runner.clearError,
    note,
    clearNote: () => say(null),
  };
}

export interface CardAnswers {
  /** Answers a line; a settlement that differs from Bolusi asks before it is called matched. */
  readonly answer: (item: CheckItem, outcome: PaymentCheckOutcome, title: string) => void;
  readonly confirm: { readonly title: string; readonly message: string } | null;
  readonly confirmed: () => void;
  readonly cancel: () => void;
}

/** The list's answers, with the one question a settlement needs first. */
export function useCardAnswers(answers: Pick<CheckAnswers, 'answer'>): CardAnswers {
  const [asking, setAsking] = useState<CardSettlementRow | null>(null);
  const { entry, difference } = asking ?? { entry: null, difference: null };
  return {
    answer: ({ entry: answered, card }, outcome, title) => {
      if (answered === null) return;
      if (card !== null && outcome === 'matched' && card.difference !== 0) setAsking(card);
      else answers.answer(answered, outcome, title);
    },
    confirm:
      asking === null || entry === null
        ? null
        : {
            title: tm('money.checks.card.confirmTitle', {
              amount: formatMoney(Math.abs(difference ?? 0)),
            }),
            message: tm('money.checks.card.confirmMessage', {
              slip: formatMoney(entry.amount),
              book: formatMoney(asking.totals.expected),
            }),
          },
    confirmed: () => {
      if (asking !== null && entry !== null) answers.answer(entry, 'matched', asking.name);
      setAsking(null);
    },
    cancel: () => setAsking(null),
  };
}

export interface CardPayments {
  readonly rows: readonly MoneyEntryRow[];
  readonly customers: ReadonlyMap<string, string>;
}

/** The payments one settlement covers, or those the machine has not settled yet, oldest first. */
export function useCardPayments(card: CardSettlementRow, nonce: number): QueryState<CardPayments> {
  const settlementId = card.entry?.id ?? null;
  return useMoneyQuery(
    async (rt) => {
      const { rows } = await rt.query('cardPayments', { account: card.account, settlementId });
      const customers = await rt.customersOf(
        rows
          .filter((row) => row.documentKind !== null && row.documentId !== null)
          .map((row) => ({ kind: row.documentKind!, id: row.documentId! })),
      );
      return { rows, customers };
    },
    `cardPayments:${card.account}:${settlementId ?? ''}:${String(nonce)}`,
  );
}

/**
 * One card payment inside its settlement: it can be flagged missing, or taken back; "Cocok" is the
 * settlement's to say. Money given back is listed for the sum, and answers nothing.
 */
export function cardPaymentLine(
  entry: MoneyEntryRow,
  { customers }: CardPayments,
): CheckLine & { readonly amount: number } {
  const refund = entry.kind === 'refund_paid';
  const line = checkLine(
    entry,
    [],
    entry.documentId === null ? null : (customers.get(entry.documentId) ?? null),
  );
  return {
    ...line,
    // Every one went through this machine, so no line repeats it.
    facts: [
      joinFactsWhole(
        present([
          refund ? tm('money.checks.card.refund') : null,
          formatDayTime(entry.createdAt),
          line.title === entry.documentLabel ? null : entry.documentLabel,
          entry.reference === null || entry.reference === ''
            ? null
            : tm('money.checks.reference', { value: entry.reference }),
        ]),
      ),
    ],
    amount: refund ? -entry.amount : entry.amount,
    answers: refund ? [] : line.state === 'missing' ? ['matched'] : ['missing'],
  };
}

/**
 * How an owner settles a deposit found missing, or cash handed to them that never came: a kasbon
 * for whoever deposited it, or a loss.
 */
export type DepositSettlement = 'kasbon' | 'loss';

/** A deposit flagged missing on the statement, which an owner may settle. */
export function settlesAsDeposit(entry: MoneyEntryRow): boolean {
  return (
    entry.kind === 'cash_moved' && entry.subKind === 'deposit' && entry.checkedOutcome === 'missing'
  );
}

/**
 * Whether to offer settling deposits found missing: whoever checks the statement, which only the
 * owners' roles hold unless an owner gives it. The rule settles it for an owner alone.
 */
export function useMaySettleDeposits(): boolean {
  return useMayCheckPayments();
}

export interface SettleDeposit {
  /** The ways offered: a kasbon only where pay is here and someone else deposited it. */
  readonly choices: readonly DepositSettlement[];
  readonly choice: DepositSettlement;
  readonly setChoice: (choice: DepositSettlement) => void;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  /** What the choice does, in words ("Andi berutang Rp 1.500.000 sebagai kasbon. …"). */
  readonly hint: string;
  /** What still keeps it from being saved. */
  readonly gap: string | null;
  /** The confirm's question and its button. */
  readonly confirm: { readonly title: string; readonly message: string; readonly label: string };
  readonly confirming: boolean;
  readonly ask: () => void;
  readonly cancelAsk: () => void;
  readonly runner: ActionRunner;
  /** Records it; `onDone` gets the done note. */
  readonly save: () => void;
}

export function useSettleDeposit(
  entry: MoneyEntryRow,
  accounts: readonly PaymentAccountRow[],
  onDone: (note: string) => void,
): SettleDeposit {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const kasbon =
    entry.createdBy !== runtime.userId && runtime.takesKasbon?.(entry.createdBy) !== false
      ? runtime.kasbonFromDeposit
      : undefined;
  const choices: readonly DepositSettlement[] =
    kasbon === undefined ? ['loss'] : ['kasbon', 'loss'];
  const [picked, setChoice] = useState<DepositSettlement>(choices[0]!);
  const choice = choices.includes(picked) ? picked : 'loss';
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const name = entry.createdByName ?? '';
  const amount = formatMoney(entry.amount);
  const from = settledFrom(entry);
  const account = accountLabel(from ?? '', accounts, []);
  const handed = handedToOwner(entry);
  const hint =
    choice === 'kasbon'
      ? handed
        ? tm('money.handover.kasbonHint', { name, amount })
        : tm('money.checks.settle.kasbonHint', { name, amount, account })
      : handed
        ? tm('money.handover.lossHint', { amount })
        : tm('money.checks.settle.lossHint', { amount, account });
  const gap = reason.trim() === '' ? tm('money.checks.settle.reasonFirst') : null;
  return {
    choices,
    choice,
    setChoice,
    reason,
    setReason,
    hint,
    gap,
    confirm:
      choice === 'kasbon'
        ? {
            title: tm('money.checks.settle.confirmKasbon', { name, amount }),
            message: handed ? hint : tm('money.checks.settle.confirmMessage'),
            label: tm('money.checks.settle.kasbon'),
          }
        : {
            title: tm('money.checks.settle.confirmLoss', { amount }),
            message: handed ? hint : tm('money.checks.settle.confirmMessage'),
            label: tm('money.checks.settle.loss'),
          },
    confirming,
    ask: () => {
      if (gap === null) setConfirming(true);
    },
    cancelAsk: () => setConfirming(false),
    runner,
    save: () => {
      setConfirming(false);
      if (gap !== null || from === null) return;
      const depositId = entry.id;
      const settle = { amount: entry.amount, account: from, reason: reason.trim() };
      void runner
        .run(async () => {
          if (choice === 'kasbon' && kasbon !== undefined) {
            await kasbon({ depositId, userId: entry.createdBy, ...settle });
            return tm('money.checks.settle.doneKasbon', { name });
          }
          await runtime.run('writeOffDeposit', { depositId, ...settle });
          return tm('money.checks.settle.doneLoss');
        })
        .then((note) => {
          if (note !== undefined) onDone(note);
        });
    },
  };
}
