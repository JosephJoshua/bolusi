// The money ledger in memory, for the preview and the screen harnesses: the store's methods, the
// drawer with today's payments and moves, a count an owner still has to settle and one customer
// who took their phone before paying. Commands do what the real ones do to the figures the Kas
// screens read; rules and postings are the real module's job and are tested there. `demoQris` is a
// pretend Xendit test account, so a QR can be shown and "paid".
import {
  AUTH_PERMISSION,
  DomainError,
  PLATFORM_REFUSALS,
  listConflictsInput,
  mayCheckConflict,
  type CommandFrom,
  type ConflictRow,
  type PracticeMarkRow,
} from '@bolusi/core';
import {
  type StatementLedger,
  QRIS_TTL_MS,
  storeDayBounds,
  storeDayOf,
  storeMonth,
  type MediaRef,
  type QrisCharge,
  type QrisChargeBody,
  type QrisConnection,
} from '@bolusi/schemas';

import { demoClock, type DemoClock } from '../shared/demo-clock.js';
import type { BookEntryRow } from './book-entries.js';
import { feeOn, QRIS_FEES, withRate, type MethodFee, type Rate } from './bank-fees.js';
import { isBankMove, isOwnerMoney, OWNER_MONEY_KIND } from './bank-moves.js';
import { BOOK_DIRECTION, bookAccountOf, type BookKind } from './books.js';
import type { MoneyCategory } from './categories.js';
import {
  demoMatchedAs,
  demoCardMachines,
  demoCardPayments,
  demoCardSettlements,
} from './demo-cards.js';
import type { ConflictsPort } from './count-changes.js';
import {
  demoAccountVisible,
  demoCashedOutToday,
  demoSettledAfter,
  demoTakenOff,
  demoTakenOffByVoids,
  demoVoidCounted,
  demoVoidLock,
  judgeMoney,
  judgePayments,
  judgePaymentFix,
  judgePayoutAccount,
  judgeReduction,
  type DemoBook,
  type DemoEntry,
  type DemoPayment,
} from './demo-rules.js';
import {
  BANK_FEE_KIND,
  CASH_ACCOUNT,
  FROM_BANK,
  DEPOSIT_DOCUMENT_KIND,
  depositDocument,
  SYSTEM_ACCOUNT,
  DEFAULT_CASH_OUT_LIMIT,
  DEPOSIT_SETTLING_KINDS,
  handedToOwner,
  settledFrom,
  isCashOut,
  MONEY_CONFLICT_KEY,
  MONEY_PERMISSION,
  movesOut,
  PAYOUT_DIRECTION,
  type PAYOUT_KINDS,
  paymentAccountRef,
  type CashMoveKind,
  type ChargeAccount,
  type CategoryKind,
  type EntryKind,
  type PaymentCheckOutcome,
  type PaymentProvider,
  type CountShift,
} from './constants.js';
import type { BankAccount } from './operations.js';
import { openingOfCounts } from './count-checks.js';
import {
  asReaderMaySee,
  BUILT_IN_CATEGORY_LISTS,
  dayStart,
  seesExpected,
  unsettledPart,
} from './kas.js';
import { drawerOpenTo, MONEY_REFUSALS } from './rules.js';
import type { MoneyDocument } from './documents.js';
import { qrisDayRows } from './qris-days.js';
import { QrisError, type QrisPort } from './qris.js';
import {
  addMonths,
  recurringMonthStage,
  restartsRecurring,
  type RecurringSettled,
} from './recurring-machine.js';
import { recordTimes } from './late.js';
import type { StatementAsk } from './statement-claims.js';
import type { LoanDue } from './loan-due.js';
import { PAYOUT_BOOK_OPS } from './payout-book.js';
import type { CostMonths } from './cost-months.js';
import { dueMonths, type RecurringCost } from './recurring.js';
import type {
  CashCountRow,
  CashDrawer,
  DocumentMoney,
  DrawerRow,
  MoneyEntryRow,
  OpenBalanceRow,
  PaymentAccountRow,
} from './queries.js';

type Input = Record<string, unknown>;
const HOUR = 60 * 60 * 1000;

export interface DemoMoneyOptions {
  readonly now: number;
  /** The made-up store's clock, when other modules' demos share it. */
  readonly clock?: DemoClock | undefined;
  readonly accounts: readonly PaymentAccountRow[];
  /** Who records the next entry. */
  readonly actor: () => string;
  /** A staff member's name, as the device's staff list gives it. */
  readonly nameOf?: ((userId: string) => string | null) | undefined;
  /** What they may do, up to which limit (null for none), as the rules ask it. */
  readonly holds: (permission: string) => boolean;
  readonly limitOf: (permission: string) => number | null;
  /** The roles they hold, by which a drawer is theirs to use. */
  readonly rolesHeld: () => readonly string[];
  /** What a servisan or sale costs; null for one the made-up store does not have. */
  readonly priceOf: (document: MoneyDocument) => number | null;
  readonly depositorsWith: DemoBook['depositorsWith'];
  /** Every record of the customer this one belongs to, the kept one first; itself by default. */
  readonly recordsOf?: ((customerId: string) => readonly string[]) | undefined;
  /** Since when a charged document's customer owes; null while they do not have what it is for. */
  readonly owedSince?: ((documentId: string, chargedAt: number) => number | null) | undefined;
  /** The store itself, which a shared account may leave out. */
  readonly storeId: string;
  readonly isOwner: DemoBook['isOwner'];
  readonly reducible?: DemoBook['reducible'] | undefined;
  /** The most an owner approved for a cash-out, under the id it was asked with; 0 for none. */
  readonly approvedCashOut: DemoBook['approvedCashOut'];
  /** Whether they see what one person was paid (`pay.read`); no by default, as the counter. */
  readonly seesPay?: (() => boolean) | undefined;
  /**
   * The store's drawers besides the main one, by name, with whether this person uses each: a store
   * with an accessories counter. None by default, which reads as a store with one drawer.
   */
  readonly drawers?: readonly { readonly id: string; readonly name: string }[] | undefined;
  /** The customer a document is for, whose deposit ("Titipan") may pay it. */
  readonly customerOf?: ((documentId: string) => string | null) | undefined;
  /** A finished servisan the customer took home unpaid. */
  readonly debt?:
    { readonly id: string; readonly label: string; readonly amount: number } | undefined;
}

export interface DemoMoneyLedger {
  /** A bank account and its QRIS by both books, as `bankLedger` reads them. */
  bankLedger(ask: StatementAsk): StatementLedger;
  query(name: string, input: Input): Promise<{ rows: unknown[]; nextCursor: null }>;
  run(name: string, input: Input, from?: CommandFrom): Promise<unknown>;
  /**
   * A payment the server would record (a paid QR), or one a servisan's handover took, under the id
   * it was made with; `at` when it was not just now.
   */
  recordPayment(payment: {
    readonly id: string;
    readonly document: MoneyDocument;
    readonly account: string;
    readonly amount: number;
    readonly at?: number | undefined;
    /** Confirmed by its provider, as the server records a paid Xendit QR. */
    readonly provider?: PaymentProvider | undefined;
    /** Cash handed over, for the change. */
    readonly tendered?: number | null | undefined;
    /** Paid from this customer's deposit ("Titipan"). */
    readonly depositOf?: string | undefined;
    /** The payment this one is recorded in place of, which is cancelled after it. */
    readonly replaces?: string | undefined;
  }): void;
  /**
   * Payments cancelled in one change with the one recorded in place of one of them (`pay`): all of
   * it, or none when the rules refuse any part.
   */
  voidPayments(change: {
    readonly documentId: string;
    readonly ids: readonly string[];
    readonly reason: string;
    readonly paying?: { readonly replaces: string; readonly amount: number } | undefined;
    readonly pay: () => void;
  }): void;
  /** What a customer has left with the store as a deposit, as `customerTerms` reads it. */
  depositLeft(customerId: string): number;
  /** The same of these customer records alone, whoever they are joined with; `at` as it was then. */
  depositOf(records: readonly string[], at?: number): number;
  /** Deposits owed from before Bolusi ("Mulai menggunakan Bolusi"), cancelled ones too. */
  openedDeposits(): readonly DemoOpenedDeposit[];
  /** What a document charges once it is settled (a servisan handed back). */
  recordCharge(charge: {
    readonly document: MoneyDocument;
    readonly amount: number;
    readonly at?: number | undefined;
    readonly account: ChargeAccount;
  }): void;
  /** "Tukar barang": an exchange's value off one sale and into another, as the core records it. */
  recordExchange(exchange: {
    readonly from: MoneyDocument;
    readonly to: MoneyDocument;
    readonly taken: number;
    readonly moved: number;
    /** When the new sale was rung up, which its payment is part of. */
    readonly at: number;
  }): void;
  /** Refuses what the rules refuse of a payment by itself: its account, code or cash handed over. */
  judgePayments(payments: readonly DemoPayment[], customerId: string | null, freed?: number): void;
  /** Whether a drawer this document was paid into was counted since `at`; any one without cash. */
  countedSince(documentId: string, at: number): boolean;
  /** The drawers and bank accounts another record's money may go through, closed ones too. */
  payoutAccounts(): readonly {
    readonly ref: string;
    readonly kind: 'cash' | 'bank';
    /** Null for the main drawer until an owner names it. */
    readonly name: string | null;
    /** What a drawer holds; null for a bank account. */
    readonly balance: number | null;
    /** In use, and open to the acting person. */
    readonly usable: boolean;
  }[];
  /**
   * Another record's money (a supplier paid): in or out of a drawer as `PAYOUT_DIRECTION` says. A
   * bank account or the owner's own money has no book here.
   */
  recordPayout(payout: {
    readonly id: string;
    readonly kind: (typeof PAYOUT_KINDS)[number];
    readonly amount: number;
    /** The owner's own money when it names no account of the store. */
    readonly account: string;
    readonly own: boolean;
  }): void;
  /** Its cash back, unless an owner settled a later count; nothing for one with no cash here. */
  voidPayout(id: string, reason: string): void;
  /** Whether this record was made and still stands (its shipping, not cancelled in Kas). */
  stands(id: string): boolean;
  /** Whether an owner settled a count made after this record moved its drawer: its cash is final. */
  settledAfter(id: string): boolean;
  /** Refuses a cut off a document's bill, before the record that makes it moves anything. */
  judgeReduction(document: MoneyDocument, amount: number): void;
  /** The name the store gave a payment method, closed or not; undefined for none of its own. */
  methodName(account: string): string | undefined;
  /** An entry under this id, cancelled or not; null for none. */
  entry(id: string): DemoEntry | null;
  /** What a change takes off a document with all before it, as the refund limit counts it. */
  readonly takenOff: {
    readonly by: (
      document: Pick<MoneyDocument, 'kind' | 'id'>,
      change: Parameters<typeof demoTakenOff>[2],
    ) => number;
    readonly byVoid: (entry: DemoEntry) => number;
    /** A down payment fixed: `voiding` cancelled, `paying` recorded in place of one. */
    readonly byFix: (documentId: string, fix: Parameters<typeof demoTakenOffByVoids>[2]) => number;
  };
  /** One document's money, as `documentMoney` reads it; null for a document it never saw. */
  documentMoney(documentId: string): DocumentMoney | null;
  /** The outside repair a store cost paid; null for any other record. */
  outsideJobOf(entryId: string): string | null;
  /** What the store costs that stand paid on an outside technician's repair. */
  paidOnOutsideJob(jobId: string): number;
  /** The QRIS account's ref, where a QR payment lands. */
  qrisAccount(): string;
  /** A deposit found missing made a kasbon (pay's demo): its money, naming the deposit. */
  recordDepositKasbon(kasbon: {
    readonly id: string;
    readonly depositId: string;
    readonly owedBy: string;
    readonly amount: number;
    readonly account: string;
  }): void;
}

export interface DemoOpenedDeposit {
  readonly id: string;
  readonly customerId: string;
  readonly amount: number;
  readonly note: string | null;
  readonly recordedAt: number;
  readonly voidedAt: number | null;
}

/** Yesterday's QRIS: hours before last night's count, the amount, and what it paid for. */
const DEMO_QRIS_DAY: readonly (readonly [number, number, string, string])[] = [
  [7, 45_000, 't-demo-q1', 'K7Q-0088'],
  [4, 125_000, 't-demo-q2', 'K7Q-0085'],
  [2, 380_000, 't-demo-q3', 'K7Q-0093'],
];

/** Yesterday on the card machine: hours before the count, amount, approval code, document. */
const DEMO_CARD_DAY = [
  [9, 750_000, '118204', 't-card-1', 'K7Q-0084'],
  [8.2, 1_450_000, '118391', 't-card-2', 'K7Q-0086'],
  [7.5, 325_000, '118560', 't-card-3', 'K7Q-0087'],
  [6.1, 2_100_000, '119002', 't-card-4', 'K7Q-0089'],
  [5.4, 350_000, '119114', 't-card-5', 'K7Q-0090'],
  [3.8, 480_000, '119377', 't-card-6', 'K7Q-0092'],
  [2.6, 1_875_000, '119630', 't-card-7', 'K7Q-0094'],
  [1.2, 275_000, '119845', 't-card-8', 'K7Q-0095'],
] as const;

const demoSlip = (capturedAt: number): MediaRef => ({
  mediaId: DEMO_CARD_SLIP_ID,
  sha256: 'e'.repeat(64),
  mime: 'image/jpeg',
  type: 'image',
  sizeBytes: 52_000,
  capturedAt,
  location: null,
  userId: 'u-siti',
  deviceId: 'd-demo',
});

export function demoMoneyLedger(options: DemoMoneyOptions, notify: () => void): DemoMoneyLedger {
  const { now, clock = demoClock(now) } = options;
  // Settings adds, renames and switches off methods; the payment step offers the ones in use.
  const accounts: PaymentAccountRow[] = [...options.accounts];
  // Settings renames and adds categories; the move form offers them.
  const categories: Record<CategoryKind, readonly MoneyCategory[]> = { ...BUILT_IN_CATEGORY_LISTS };
  let ids = 0;
  const entryOf = (fields: Partial<DemoEntry> & { kind: EntryKind; amount: number }) => ({
    id: '',
    account: null,
    subKind: null,
    reference: null,
    reason: null,
    tendered: null,
    documentKind: null,
    documentId: null,
    documentLabel: null,
    toAccount: null,
    drawer: null,
    category: null,
    months: null,
    receipt: null,
    firstCounted: null,
    createdBy: 'u-siti',
    createdAt: now,
    recordedAt: null,
    voidedBy: null,
    voidedByName: null,
    voidedAt: null,
    voidReason: null,
    relatedEntryId: null,
    checkedCount: null,
    countShift: null,
    provider: null,
    checkedOutcome: null,
    checkedBy: null,
    checkedByName: null,
    checkedAt: null,
    aiDrafted: false,
    voidLock: null,
    amountHidden: false,
    ...fields,
    createdByName: options.nameOf?.(fields.createdBy ?? 'u-siti') ?? null,
  });
  const entry = (fields: Partial<DemoEntry> & { kind: EntryKind; amount: number }): DemoEntry =>
    entryOf({ id: `m-${String((ids += 1))}`, ...fields });
  const qris = accounts.find((row) => row.kind === 'qris');
  const transfer = accounts.find((row) => row.kind === 'transfer');
  // The owners' book: equipment bought from the bank, a loan with a payment, the bank's balance.
  const MONTH = 30 * 24 * HOUR;
  const book = (fields: Partial<BookEntryRow> & Pick<BookEntryRow, 'id' | 'kind' | 'amount'>) => ({
    name: null,
    account: transfer === undefined ? 'owner_capital' : paymentAccountRef(transfer.id),
    interest: 0,
    lifeMonths: null,
    loanId: null,
    taxMonth: null,
    owed: null,
    due: null,
    dueFrom: null,
    createdAt: now - 3 * MONTH,
    recordedAt: null,
    createdBy: 'u-andi',
    voidedAt: null,
    voidReason: null,
    ...fields,
  });
  const books: BookEntryRow[] = [
    book({ id: 'b-1', kind: 'opening_balance', amount: 18_500_000, createdAt: now - 6 * MONTH }),
    book({
      id: 'b-2',
      kind: 'equipment_bought',
      name: 'Mesin solder uap Quick 861DW',
      amount: 3_600_000,
      lifeMonths: 36,
      createdAt: now - 5 * MONTH,
    }),
    book({
      id: 'b-3',
      kind: 'equipment_bought',
      name: 'Etalase kaca 2 meter',
      amount: 4_200_000,
      lifeMonths: 60,
      account: 'opening_balance',
      createdAt: now - 6 * MONTH,
    }),
    book({
      id: 'b-4',
      kind: 'loan_received',
      name: 'KUR BRI',
      amount: 25_000_000,
      owed: 22_500_000,
      due: { day: 5, installment: 1_250_000 },
      dueFrom: storeDayOf(now - 4 * MONTH),
      createdAt: now - 4 * MONTH,
    }),
    book({
      id: 'b-5',
      kind: 'loan_paid',
      name: 'KUR BRI',
      loanId: 'b-4',
      amount: 2_500_000,
      interest: 312_500,
      createdAt: now - MONTH,
    }),
  ];
  const owedOn = (loanId: string): number => {
    const loan = books.find((row) => row.id === loanId);
    if (loan === undefined) return 0;
    return books
      .filter((row) => row.kind === 'loan_paid' && row.loanId === loanId && row.voidedAt === null)
      .reduce((left, row) => left - row.amount, loan.amount);
  };
  const edc = accounts.find((row) => row.kind === 'edc');
  // Servisan the repair demo does not hold: their records name them but open nothing.
  const document = (id: string, label: string) => ({
    documentKind: 'demo.ticket',
    documentId: id,
    documentLabel: label,
  });
  // Today's payments and moves an hour or a few back, but never before midnight, so the drawer
  // shows them as today's at any hour.
  const start = dayStart(now);
  const today = (hoursAgo: number): number =>
    Math.floor(Math.max(now - hoursAgo * HOUR, start + ((now - start) * (4 - hoursAgo)) / 4));
  // The last count, always before midnight, so today's cash is still to count at any hour.
  const lastNight = Math.min(now - 14 * HOUR, start - HOUR);
  /** The bank's charge recorded with a move, by the move. */
  const chargeOf = new Map<string, string>();
  const entries: DemoEntry[] = [
    entry({ kind: 'cash_moved', subKind: 'float', amount: 200_000, reason: 'Modal kembalian' }),
    // Brought in two parts, so no line gives the pay away to whoever does not read it.
    ...[2_000_000, 400_000].map((amount) =>
      entry({
        kind: 'cash_moved',
        subKind: 'float',
        amount,
        reason: 'Uang gaji dari pemilik',
        createdBy: 'u-andi',
        createdAt: today(1.5),
      }),
    ),
    // That pay out of the drawer: Kas names it "Gaji", its amount only to whoever reads pay.
    entry({
      kind: 'salary_paid',
      account: CASH_ACCOUNT,
      amount: 2_400_000,
      createdBy: 'u-andi',
      createdAt: today(1),
    }),
    entry({
      kind: 'cash_counted',
      amount: 190_000,
      // Counted again after a first check came out further off.
      firstCounted: 170_000,
      createdAt: lastNight,
    }),
    // A screen replaced in cash this morning: the drawer holds enough for a day's pay and kasbon.
    entry({
      kind: 'payment_received',
      account: CASH_ACCOUNT,
      amount: 3_250_000,
      createdAt: today(3.5),
      ...document('t-demo-f', 'K7Q-0100'),
    }),
    entry({
      kind: 'payment_received',
      account: CASH_ACCOUNT,
      amount: 350_000,
      createdAt: today(3),
      ...document('t-demo-a', 'K7Q-0103'),
    }),
    entry({
      kind: 'payment_received',
      account: qris === undefined ? CASH_ACCOUNT : `account:${qris.id}`,
      amount: 150_000,
      createdAt: today(2),
      ...document('t-demo-b', 'K7Q-0104'),
    }),
    // Yesterday's QRIS, for an owner to hold against the bank as one total.
    ...(qris === undefined
      ? []
      : DEMO_QRIS_DAY.map(([hoursBefore, amount, id, label]) =>
          entry({
            kind: 'payment_received',
            account: `account:${qris.id}`,
            amount,
            createdAt: lastNight - hoursBefore * HOUR,
            ...document(id, label),
          }),
        )),
    // Taken by hand through the bank: Cocokkan mutasi asks the owner to find them on the statement.
    ...(transfer === undefined
      ? []
      : [
          entry({
            kind: 'payment_received',
            account: `account:${transfer.id}`,
            amount: 480_000,
            reference: 'Budi S.',
            createdAt: now - 26 * HOUR,
            ...document('t-demo-c', 'K7Q-0098'),
          }),
          // Cash taken to the bank: the owner finds it on the statement too.
          entry({
            kind: 'cash_moved',
            subKind: 'deposit',
            account: `account:${transfer.id}`,
            amount: 1_500_000,
            reason: 'Setor hasil minggu ini',
            createdBy: 'u-siti',
            createdAt: now - 30 * HOUR,
          }),
          entry({
            kind: 'payment_received',
            account: `account:${transfer.id}`,
            amount: 220_000,
            createdAt: now - 122 * HOUR,
            checkedOutcome: 'missing',
            checkedBy: 'u-andi',
            checkedByName: options.nameOf?.('u-andi') ?? null,
            checkedAt: now - 20 * HOUR,
            ...document('t-demo-d', 'K7Q-0091'),
          }),
        ]),
    ...(edc === undefined
      ? []
      : [
          entry({
            kind: 'payment_received',
            account: `account:${edc.id}`,
            amount: 1_250_000,
            reference: '004512',
            createdAt: today(2.5),
            ...document('t-demo-e', 'K7Q-0101'),
          }),
          // Yesterday's card payments, and the slip that came out Rp 350.000 short of them: one
          // was recorded that the machine never took.
          ...DEMO_CARD_DAY.map(([hoursBefore, amount, reference, id, label]) =>
            entry({
              kind: 'payment_received',
              account: `account:${edc.id}`,
              amount,
              reference,
              createdAt: lastNight - hoursBefore * HOUR,
              ...document(id, label),
            }),
          ),
          entry({
            kind: 'card_settled',
            account: `account:${edc.id}`,
            amount: DEMO_CARD_DAY.reduce((sum, [, amount]) => sum + amount, 0) - 350_000,
            createdAt: lastNight + 0.1 * HOUR,
            receipt: demoSlip(lastNight),
          }),
        ]),
    // What the owner brought before the two below took it out again, so the drawer comes out even.
    entry({
      kind: 'cash_moved',
      subKind: 'float',
      amount: 470_000,
      reason: 'Tambahan modal kembalian',
      createdBy: 'u-andi',
      createdAt: lastNight - 53 * HOUR,
    }),
    // Cash taken out for the owner: one the owner has yet to say they got, one they say never came.
    entry({
      kind: 'cash_moved',
      subKind: 'withdrawal',
      amount: 320_000,
      reason: 'Dititip ke pemilik',
      createdBy: 'u-siti',
      createdAt: lastNight - 4 * HOUR,
    }),
    entry({
      kind: 'cash_moved',
      subKind: 'withdrawal',
      amount: 150_000,
      reason: 'Diantar ke rumah',
      createdBy: 'u-siti',
      createdAt: lastNight - 52 * HOUR,
      checkedOutcome: 'missing',
      checkedBy: 'u-andi',
      checkedByName: options.nameOf?.('u-andi') ?? null,
      checkedAt: lastNight - 28 * HOUR,
    }),
    entry({
      id: DEMO_COST_ENTRY_ID,
      kind: 'cash_moved',
      subKind: 'expense',
      amount: 25_000,
      reason: 'Bensin antar sparepart',
      createdAt: today(1),
      receipt: {
        mediaId: DEMO_COST_NOTA_ID,
        sha256: 'c'.repeat(64),
        mime: 'image/jpeg',
        type: 'image',
        sizeBytes: 48_000,
        capturedAt: today(1),
        location: null,
        userId: 'u-siti',
        deviceId: 'd-demo',
      },
    }),
    // The drawer was empty when the store started on Bolusi, so what a later count finds over is a
    // difference to settle, not opening money.
    entry({
      kind: 'cash_counted',
      amount: 0,
      createdBy: 'u-andi',
      createdAt: now - 6 * MONTH,
    }),
  ];
  // The float came in before last night's count, which found 10.000 short.
  entries[0] = { ...entries[0]!, createdAt: lastNight - 6 * HOUR };
  if (options.debt !== undefined) {
    entries.push(
      entry({
        kind: 'charge_recorded',
        account: SYSTEM_ACCOUNT.serviceRevenue,
        amount: options.debt.amount,
        createdAt: now - 26 * HOUR,
        documentKind: 'repair.ticket',
        documentId: options.debt.id,
        documentLabel: options.debt.label,
      }),
    );
  }
  // Yesterday's bill of a servisan the owner had cancelled, taken on a phone that was offline:
  // Perlu dicek asks an owner what happens to the money.
  entries.push(
    entry({
      id: DEMO_PAID_AFTER_CANCEL_ID,
      kind: 'payment_received',
      account: CASH_ACCOUNT,
      amount: 60_000,
      createdAt: lastNight - 4 * HOUR,
      ...document('t-demo-g', 'K7Q-0007'),
    }),
  );

  // A DP given back whole at a handover, on a phone that had not heard of the owner's new fee.
  entries.push(
    entry({
      kind: 'payment_received',
      account: CASH_ACCOUNT,
      amount: 100_000,
      createdAt: lastNight - 5 * HOUR,
      ...document('t-demo-refunded', 'K7Q-0002'),
    }),
    entry({
      id: DEMO_REFUNDED_UNHEARD_ID,
      kind: 'refund_paid',
      account: CASH_ACCOUNT,
      amount: 100_000,
      reason: 'Dikembalikan saat serah terima',
      createdAt: lastNight - 3 * HOUR,
      ...document('t-demo-refunded', 'K7Q-0002'),
    }),
    // Given back for a cancel the server refused, as the servisan was finished meanwhile.
    entry({
      kind: 'payment_received',
      account: CASH_ACCOUNT,
      amount: 75_000,
      createdAt: lastNight - 5 * HOUR,
      ...document('t-demo-refused', 'K7Q-0004'),
    }),
    entry({
      id: DEMO_REFUNDED_FOR_REFUSED_ID,
      kind: 'refund_paid',
      account: CASH_ACCOUNT,
      amount: 75_000,
      reason: 'Batal servis',
      createdAt: lastNight - 2 * HOUR,
      ...document('t-demo-refused', 'K7Q-0004'),
    }),
  );

  // Paid into an account the owner had turned off, on a phone that had not heard.
  if (accounts.some((row) => row.id === DEMO_CLOSED_ACCOUNT_ID)) {
    entries.push(
      entry({
        id: DEMO_CLOSED_ACCOUNT_ENTRY_ID,
        kind: 'payment_received',
        account: `account:${DEMO_CLOSED_ACCOUNT_ID}`,
        amount: 275_000,
        createdAt: now - 50 * HOUR,
        ...document('t-demo-closed', 'K7Q-0003'),
      }),
    );
  }

  // What the bank keeps, set for the QRIS and the card machine, and the days the server counted.
  const demoFee = (accountId: string, rate: Rate, before: readonly Rate[] = []): MethodFee => ({
    accountId,
    ...rate,
    rates: withRate(before, rate),
  });
  const feesFrom = storeDayOf(now - 20 * 24 * HOUR);
  const fees: MethodFee[] = [
    ...accounts
      .filter((row) => row.kind === 'qris')
      .map((row) => demoFee(row.id, { ...QRIS_FEES.regular, fromDay: feesFrom })),
    ...(edc === undefined
      ? []
      : [demoFee(edc.id, { percent: 100, freeUpTo: 0, fromDay: feesFrom })]),
  ];
  const feeDays = new Map<string, DemoEntry>();
  for (const paid of entries) {
    const fee = fees.find((row) => paid.account === paymentAccountRef(row.accountId));
    if (fee === undefined || paid.kind !== 'payment_received' || paid.createdAt >= start) continue;
    const at = dayStart(paid.createdAt) + 24 * HOUR - 1;
    const key = `${paid.account!}@${String(at)}`;
    const amount = (feeDays.get(key)?.amount ?? 0) + feeOn(fee, paid.amount);
    feeDays.set(
      key,
      entryOf({
        id: `fee-${key}`,
        // The owners' book's own kind, as the queries read it beside Kas's.
        kind: BANK_FEE_KIND as unknown as EntryKind,
        account: paid.account,
        amount,
        createdBy: 'u-bolusi',
        createdAt: at,
        ownersOnly: true,
      }),
    );
  }
  entries.push(...[...feeDays.values()].filter((row) => row.amount > 0));

  const drawerRows: DrawerRow[] = [
    {
      ref: CASH_ACCOUNT,
      name: null,
      main: true,
      roleIds: [],
      active: true,
      usable: true,
      cashOutLimit: DEFAULT_CASH_OUT_LIMIT,
      cashOutLimitSet: false,
    },
    ...(options.drawers ?? []).map((row) => ({
      ref: `account:${row.id}`,
      name: row.name,
      main: false,
      roleIds: [],
      active: true,
      usable: true,
      cashOutLimit: DEFAULT_CASH_OUT_LIMIT,
      cashOutLimitSet: false,
    })),
  ];
  const inDrawer = (e: DemoEntry): string => e.drawer ?? CASH_ACCOUNT;
  /** One drawer's change from one entry. */
  const cashEffect = (e: DemoEntry, drawer: string): number => {
    if (e.kind === 'payment_received' && e.account === drawer && e.voidedAt === null) {
      return e.amount;
    }
    if (e.kind === 'refund_paid' && e.account === drawer) return -e.amount;
    // A cancelled cash move counts nowhere, as the ledger dates its reversal with it.
    if (e.kind === 'cash_moved' && e.voidedAt === null) {
      if (e.subKind === 'transfer' && e.account === drawer) return e.amount;
      if (inDrawer(e) !== drawer) return 0;
      return movesOut(e.subKind as CashMoveKind) ? -e.amount : e.amount;
    }
    if (e.kind in PAYOUT_DIRECTION && e.account === drawer && e.voidedAt === null) {
      return PAYOUT_DIRECTION[e.kind as keyof typeof PAYOUT_DIRECTION] === 'in'
        ? e.amount
        : -e.amount;
    }
    if (e.kind === 'cash_adjusted' && inDrawer(e) === drawer) return e.amount;
    return 0;
  };
  const cashNow = (drawer: string): number =>
    entries.reduce((sum, e) => sum + cashEffect(e, drawer), 0);
  /** As `countExpected`: a correction that settled an earlier count stands at that count. */
  const countExpected = (count: DemoEntry): number =>
    entries
      .filter((e) => {
        const settles = e.kind === 'cash_adjusted' ? byId(e.relatedEntryId) : undefined;
        return settles === undefined ? e.createdAt < count.createdAt : earlier(settles, count);
      })
      .reduce((sum, e) => sum + cashEffect(e, inDrawer(count)), 0);
  const byId = (id: string | null): DemoEntry | undefined =>
    id === null ? undefined : entries.find((e) => e.id === id);
  const earlier = (a: DemoEntry, b: DemoEntry): boolean =>
    a.createdAt < b.createdAt || (a.createdAt === b.createdAt && a.id < b.id);

  /** As `openingParts`. */
  const openingParts = (ref: string): ReadonlyMap<string, number> => {
    const settled = entries.filter((e) => e.kind === 'cash_adjusted' && inDrawer(e) === ref);
    if (settled.length > 0) {
      return new Map(settled.map((e) => [e.relatedEntryId ?? '', e.opening?.amount ?? 0]));
    }
    return openingOfCounts(
      entries
        .filter((e) => e.kind === 'cash_counted' && inDrawer(e) === ref)
        .sort((a, b) => (earlier(a, b) ? -1 : 1))
        .map((count) => ({
          id: count.id,
          createdAt: count.createdAt,
          difference: count.amount - countExpected(count),
          follows: count.relatedEntryId,
        })),
    );
  };
  const drawer = (ref: string): CashDrawer => {
    const opening = openingParts(ref);
    const counts: CashCountRow[] = entries
      .filter((e) => e.kind === 'cash_counted' && inDrawer(e) === ref)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((count) => {
        const expected = countExpected(count);
        return {
          id: count.id,
          counted: count.amount,
          expected,
          difference: count.amount - expected,
          note: count.reason,
          countedBy: count.createdBy,
          countedAt: count.createdAt,
          settled: entries
            .filter((e) => e.kind === 'cash_adjusted' && e.relatedEntryId === count.id)
            .reduce((sum, e) => sum + e.amount, 0),
          firstCounted: count.firstCounted,
          checkedCount: count.relatedEntryId,
          expectedSeen: null,
          shift: count.countShift,
          opening: opening.get(count.id) ?? 0,
        };
      });
    const untouched = counts.length === 0 && !entries.some((e) => cashEffect(e, ref) !== 0);
    // One cancelled since went through the drawer too, as the ledger keeps its lines.
    const moved = entries.filter(
      (e) => e.kind !== 'cash_adjusted' && cashEffect({ ...e, voidedAt: null }, ref) !== 0,
    );
    return {
      expected: cashNow(ref),
      counts,
      untouched,
      movedAt:
        moved.length === 0
          ? null
          : Math.max(
              ...moved.map((e) =>
                // A payment's cancel stands when it was made; any other's, with what it cancels.
                e.kind === 'payment_received' ? (e.voidedAt ?? e.createdAt) : e.createdAt,
              ),
            ),
    };
  };

  /** A customer pays on one document: its payments, by id. */
  const receive = (input: Input): string[] => {
    const doc = input['document'] as { kind: string; id: string; label: string };
    const entryIds: string[] = [];
    for (const payment of input['payments'] as readonly {
      readonly account: string;
      readonly amount: number;
      readonly reference?: string | null;
      readonly tendered?: number | null;
    }[]) {
      const entry = add({
        kind: 'payment_received',
        account: payment.account,
        amount: payment.amount,
        reference: payment.reference ?? null,
        tendered: payment.tendered ?? null,
        documentKind: doc.kind,
        documentId: doc.id,
        documentLabel: doc.label,
      });
      const customerId = options.customerOf?.(doc.id) ?? null;
      if (payment.account === SYSTEM_ACCOUNT.customerDeposits && customerId !== null) {
        spentFrom.set(entry, customerId);
      }
      entryIds.push(entry);
    }
    return entryIds;
  };

  /** As `countShrankUnsettled`. */
  const countShrank = (countId: string): boolean => {
    const entry = byId(countId);
    if (entry === undefined) return false;
    const { counts } = drawer(inDrawer(entry));
    const n = counts.findIndex((count) => count.id === countId);
    const before = counts[n + 1];
    if (n < 0 || before === undefined || unsettledPart(before) === 0) return false;
    const { difference } = counts[n]!;
    const left = unsettledPart(before);
    return left < 0 ? difference > left : difference < left;
  };

  const openBalances = (): OpenBalanceRow[] => {
    const byDocument = new Map<string, OpenBalanceRow>();
    for (const e of entries) {
      if (e.documentId === null) continue;
      const sign =
        e.kind === 'charge_recorded'
          ? 1
          : e.kind === 'payment_received' && e.voidedAt === null
            ? -1
            : e.kind === 'refund_paid'
              ? 1
              : e.kind === 'charge_reduced'
                ? -1
                : 0;
      const row = byDocument.get(e.documentId);
      const charged = e.kind === 'charge_recorded';
      byDocument.set(e.documentId, {
        documentKind: e.documentKind ?? '',
        documentId: e.documentId,
        documentLabel: e.documentLabel ?? '',
        balance: (row?.balance ?? 0) + sign * e.amount,
        since: charged ? e.createdAt : (row?.since ?? Number.NaN),
        awaiting: null,
      });
    }
    return [...byDocument.values()]
      .flatMap((row) => {
        if (Number.isNaN(row.since) || row.balance === 0) return [];
        if (row.balance < 0 || options.owedSince === undefined) return [row];
        const since = options.owedSince(row.documentId, row.since);
        return since === null ? [] : [{ ...row, since }];
      })
      .sort((a, b) => a.since - b.since);
  };

  /** As `otherPaymentsOf`. */
  const otherPayments = (entryId: string): readonly string[] => {
    const own = byId(entryId);
    const standing = (e: DemoEntry) => e.kind === 'payment_received' && e.voidedAt === null;
    if (own === undefined || !standing(own) || own.documentKind === DEPOSIT_DOCUMENT_KIND)
      return [];
    const money = own.documentId === null ? null : documentMoney(own.documentId);
    if (money === null || money.balance >= 0) return [];
    const others = entries
      .filter((e) => standing(e) && e.documentId === own.documentId && e.id !== own.id)
      .filter((e) => e.account !== SYSTEM_ACCOUNT.exchangedSale)
      .sort((a, b) => (earlier(a, b) ? 1 : -1));
    const same = others.filter((e) => e.amount === own.amount);
    if (same.length > 0) return same.map((e) => e.id);
    return money.charged > 0 ? others.map((e) => e.id) : [];
  };

  /** As `otherRefundsOf`. */
  const otherRefunds = (entryId: string): readonly string[] => {
    const own = byId(entryId);
    const swapped = (e: DemoEntry) => e.account === SYSTEM_ACCOUNT.exchangedSale;
    if (own?.kind !== 'refund_paid' || swapped(own) || own.documentId === null) return [];
    const others = entries
      .filter((e) => e.kind === 'refund_paid' && e.documentId === own.documentId && e.id !== own.id)
      .sort((a, b) => (earlier(a, b) ? 1 : -1));
    const same = others.filter((e) => !swapped(e) && e.amount === own.amount);
    if (same.length > 0) return same.map((e) => e.id);
    return (documentMoney(own.documentId)?.balance ?? 0) > 0 ? others.map((e) => e.id) : [];
  };

  /** Payments out of a deposit, by entry id: whose deposit paid. */
  const spentFrom = new Map<string, string>();
  /** What these customer records hold together, by themselves. */
  const depositOf = (records: readonly string[], at = Number.POSITIVE_INFINITY): number =>
    entries
      .filter((e) => e.createdAt <= at && (e.voidedAt === null || e.voidedAt > at))
      .reduce((left, e) => {
        if (e.documentKind === DEPOSIT_DOCUMENT_KIND && records.includes(e.documentId ?? '')) {
          if (e.kind === 'payment_received' || e.kind === 'deposit_opened') return left + e.amount;
          if (e.kind === 'refund_paid') return left - e.amount;
        }
        if (e.kind === 'payment_received' && records.includes(spentFrom.get(e.id) ?? '')) {
          return left - e.amount;
        }
        // Given back through "Titipan": to the deposit that paid the document, as the applier.
        return e.kind === 'refund_paid' &&
          e.account === SYSTEM_ACCOUNT.customerDeposits &&
          records.includes(paidFrom(e.documentId) ?? '')
          ? left + e.amount
          : left;
      }, 0);
  const recordsOf = options.recordsOf ?? ((customerId: string) => [customerId]);
  const depositLeft = (customerId: string): number => depositOf(recordsOf(customerId));
  /** The customer whose deposit first paid this document, as `depositThatPaid` reads it. */
  const paidFrom = (documentId: string | null): string | null => {
    const paid = entries.find(
      (e) => e.documentId === documentId && e.kind === 'payment_received' && spentFrom.has(e.id),
    );
    return paid === undefined ? null : (spentFrom.get(paid.id) ?? null);
  };

  const documentMoney = (
    documentId: string,
  ): (DocumentMoney & { readonly entries: readonly DemoEntry[] }) | null => {
    // A joined customer's deposit is paid in under any of their records.
    const ids = recordsOf(documentId);
    const mine = entries
      .filter((e) => ids.includes(e.documentId ?? ''))
      .sort((a, b) => a.createdAt - b.createdAt);
    if (mine.length === 0) return null;
    // A deposit's "paid" is what is left of it: what it paid for has gone to that sale.
    if (mine[0]!.documentKind === DEPOSIT_DOCUMENT_KIND) {
      const left = depositOf(ids);
      return { balance: -left, charged: 0, reduced: 0, paid: left, entries: mine };
    }
    const total = (kind: EntryKind) =>
      mine
        .filter((e) => e.kind === kind && e.voidedAt === null)
        .reduce((sum, e) => sum + e.amount, 0);
    const charged = total('charge_recorded');
    const reduced = total('charge_reduced');
    const paid = total('payment_received') - total('refund_paid');
    return { balance: charged - reduced - paid, charged, reduced, paid, entries: mine };
  };

  const add = (fields: Partial<DemoEntry> & { kind: EntryKind; amount: number }): string => {
    const charged =
      fields.kind === 'charge_reduced'
        ? entries.find((e) => e.kind === 'charge_recorded' && e.documentId === fields.documentId)
        : undefined;
    const created = entry({
      createdBy: options.actor(),
      createdAt: clock.tick(),
      // As the applier: goods sold come off the sales, a bon from before Bolusi off the opening.
      ...(charged?.account === SYSTEM_ACCOUNT.salesRevenue ||
      charged?.account === SYSTEM_ACCOUNT.openingBalance
        ? { account: charged.account }
        : {}),
      ...fields,
    });
    entries.push(created);
    notify();
    return created.id;
  };

  const markVoided = (id: string, reason: string): void => {
    const at = entries.findIndex((e) => e.id === id);
    if (at === -1) return;
    entries[at] = {
      ...entries[at]!,
      voidedBy: options.actor(),
      voidedByName: options.nameOf?.(options.actor()) ?? null,
      voidedAt: clock.tick(),
      voidReason: reason,
    };
    ids += 1;
    notify();
  };

  // Monthly costs: rent waits this month, the internet bill from last month is late, water stopped.
  const stoppedCosts = new Map<string, number>([['rc-3', now - MONTH]]);
  const recurring: RecurringCost[] = [
    {
      id: 'rc-1',
      name: 'Sewa ruko',
      category: null,
      amount: 3_000_000,
      dueDay: 1,
      everyMonths: 1,
      dueMonth: null,
      active: true,
      createdAt: now - 4 * MONTH,
    },
    {
      id: 'rc-2',
      name: 'Wifi',
      category: 'internet',
      amount: 385_000,
      dueDay: 28,
      everyMonths: 1,
      dueMonth: null,
      active: true,
      createdAt: now - 4 * MONTH,
    },
    {
      id: 'rc-3',
      name: 'Air PDAM',
      category: 'utilities',
      amount: 120_000,
      dueDay: 15,
      everyMonths: 1,
      dueMonth: null,
      active: false,
      createdAt: now - 4 * MONTH,
    },
    {
      id: 'rc-4',
      name: 'Asuransi toko',
      category: null,
      amount: 2_400_000,
      dueDay: 10,
      everyMonths: 12,
      dueMonth: addMonths(storeMonth(now), 2),
      active: true,
      createdAt: now - 4 * MONTH,
    },
  ];
  const monthBefore = (by: number): string => addMonths(storeMonth(now), -by);
  const settledMonths: { recurringId: string; month: string; entryId: string | null }[] = [
    { recurringId: 'rc-1', month: monthBefore(1), entryId: null },
    { recurringId: 'rc-1', month: monthBefore(2), entryId: null },
    { recurringId: 'rc-2', month: monthBefore(2), entryId: null },
  ];
  /** As the owner's list has them: those still reminding first, then by due day. */
  const recurringInOrder = (): RecurringCost[] =>
    [...recurring].sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        a.dueDay - b.dueDay ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
  /** How each month of a monthly cost was settled, from what stands (as the query reads it). */
  const settledOf = (id: string): ReadonlyMap<string, RecurringSettled> => {
    const months = new Map<string, RecurringSettled>();
    for (const row of settledMonths) {
      if (row.recurringId !== id) continue;
      const how: RecurringSettled | null =
        row.entryId === null
          ? 'skipped'
          : entries.some((e) => e.id === row.entryId && e.voidedAt === null)
            ? 'recorded'
            : null;
      if (how !== null && months.get(row.month) !== 'recorded') months.set(row.month, how);
    }
    return months;
  };
  const page = (rows: unknown[]) => Promise.resolve({ rows, nextCursor: null });
  /** A deposit found missing and settled, as the query reads it: a standing kasbon or loss. */
  const depositSettled = (depositId: string): boolean =>
    entries.some(
      (e) =>
        e.relatedEntryId === depositId &&
        (DEPOSIT_SETTLING_KINDS as readonly string[]).includes(e.kind) &&
        e.voidedAt === null,
    );
  /** As the rule: a live deposit flagged missing and not settled yet; an owner's alone. */
  const missingDeposit = (
    depositId: string,
    settles: { readonly amount: number; readonly account: string },
  ): DemoEntry => {
    if (!options.isOwner(options.actor())) {
      throw MONEY_REFUSALS.refuse('depositOwnersOnly', { code: 'PERMISSION_DENIED' });
    }
    const deposit = entries.find((e) => e.id === depositId);
    if (
      deposit?.kind !== 'cash_moved' ||
      (deposit.subKind !== 'deposit' && !handedToOwner(deposit)) ||
      deposit.voidedAt !== null ||
      deposit.checkedOutcome !== 'missing'
    ) {
      throw MONEY_REFUSALS.refuse('depositNotMissing', { code: 'INVALID_TRANSITION' });
    }
    if (depositSettled(depositId)) {
      throw MONEY_REFUSALS.refuse('depositSettled', { code: 'INVALID_TRANSITION' });
    }
    if (deposit.amount !== settles.amount || settledFrom(deposit) !== settles.account) {
      throw MONEY_REFUSALS.refuse('depositMismatch', { code: 'VALIDATION_FAILED' });
    }
    return deposit;
  };

  const recurringStage: DemoBook['recurringStage'] = (id, month) => {
    const cost = recurring.find((row) => row.id === id);
    return cost === undefined
      ? null
      : recurringMonthStage({ cost, month, settled: settledOf(id).get(month) ?? null, at: now });
  };
  const uses = (row: DrawerRow): boolean =>
    drawerOpenTo(row.roleIds, options.rolesHeld(), options.holds(MONEY_PERMISSION.manageAccounts));
  const ledgerBook: DemoBook = {
    uses,
    now,
    actor: options.actor,
    holds: options.holds,
    limitOf: options.limitOf,
    priceOf: options.priceOf,
    customerOf: options.customerOf ?? (() => null),
    depositThatPaid: paidFrom,
    depositorsWith: options.depositorsWith,
    storeId: options.storeId,
    isOwner: options.isOwner,
    reducible: options.reducible ?? (() => true),
    approvedCashOut: options.approvedCashOut,
    entries,
    books,
    accounts,
    drawers: drawerRows,
    categories,
    drawer,
    documentMoney,
    depositLeft,
    owedOn,
    recurringStage,
  };

  /** The card machines this store sees, closed ones too. */
  const machines = () =>
    accounts.filter((row) => row.kind === 'edc' && demoAccountVisible(ledgerBook, row));
  const isCard = (account: string | null): boolean =>
    machines().some((row) => paymentAccountRef(row.id) === account);

  const isQris = (account: string | null): boolean =>
    accounts.some((row) => row.kind === 'qris' && paymentAccountRef(row.id) === account);
  /** The payments taken by hand through a QRIS of the store: to check, or found since then. */
  const ownQris = (matchedSince: unknown): DemoEntry[] =>
    entries.filter(
      (e) =>
        e.kind === 'payment_received' &&
        e.voidedAt === null &&
        e.provider === null &&
        isQris(e.account) &&
        (typeof matchedSince === 'number'
          ? e.checkedOutcome === 'matched' && (e.checkedAt ?? 0) >= matchedSince
          : e.checkedOutcome !== 'matched'),
    );

  /** An entry as the queries read it. */
  const rowOf = ({ relatedEntryId, ownersOnly, ...e }: DemoEntry): MoneyEntryRow => ({
    ...e,
    checkedCount: e.kind === 'cash_counted' ? relatedEntryId : null,
    voidLock: demoVoidLock(ledgerBook, { ...e, relatedEntryId, ownersOnly }),
  });
  /** A guided entry as Kas lists it: it moved store money only through a bank account. */
  const bookRow = (row: BookEntryRow): DemoEntry => ({
    ...entryOf({
      kind: row.kind as EntryKind,
      amount: row.amount + row.interest,
      createdBy: row.createdBy,
    }),
    id: row.id,
    account: row.account,
    documentLabel: row.kind === 'loan_paid' ? null : row.name,
    createdAt: row.createdAt,
    recordedAt: row.recordedAt,
    voidedAt: row.voidedAt,
    voidReason: row.voidReason,
    ownersOnly: true,
  });
  /** Every record of the store but the owners' own, for who does not keep those. */
  const notTheOwners = (): readonly DemoEntry[] => {
    const owners = options.holds(MONEY_PERMISSION.recordAccountMoney);
    const throughAccount = (e: DemoEntry) =>
      e.kind === 'cash_moved' && !drawerRows.some((row) => row.ref === inDrawer(e));
    return [
      ...entries.filter((e) => owners || (e.ownersOnly !== true && !throughAccount(e))),
      ...(owners ? books.filter((row) => row.account.startsWith('account:')).map(bookRow) : []),
    ];
  };
  /** What a record moved into (or out of) an account by both books. */
  const accountEffect = (e: DemoEntry, ref: string): number => {
    if (e.voidedAt !== null) return 0;
    // A cost paid from, or other income into, the account itself.
    if (e.kind === 'cash_moved' && e.drawer === ref) {
      return e.subKind === 'income' || e.subKind === 'float' ? e.amount : -e.amount;
    }
    if (e.toAccount === ref) return e.amount;
    if (e.account !== ref) return 0;
    if ((e.kind as string) === OWNER_MONEY_KIND.float) return e.amount;
    if (e.subKind === FROM_BANK || isBankMove(e.kind)) return -e.amount;
    if (e.kind === 'payment_received') return e.amount;
    if (e.kind === 'refund_paid' || e.kind === 'deposit_loss_recorded') return -e.amount;
    if (e.kind === 'cash_moved' && e.subKind === 'deposit') return e.amount;
    if ((e.kind as string) === BANK_FEE_KIND) return -e.amount;
    const way =
      e.kind in BOOK_DIRECTION
        ? BOOK_DIRECTION[e.kind as BookKind]
        : PAYOUT_DIRECTION[e.kind as keyof typeof PAYOUT_DIRECTION];
    return way === undefined ? 0 : way === 'in' ? e.amount : -e.amount;
  };
  /** Both books whole, whoever reads. */
  const wholeBooks = (): readonly DemoEntry[] => [
    ...entries,
    ...books.filter((row) => row.account.startsWith('account:')).map(bookRow),
  ];
  const accountHeld = (ref: string, before: number): number =>
    wholeBooks()
      .filter((e) => e.createdAt < before)
      .reduce((sum, e) => sum + accountEffect(e, ref), 0);
  const accountStarted = (ref: string): boolean =>
    books.some(
      (row) => row.kind === 'opening_balance' && row.account === ref && row.voidedAt === null,
    );
  /** Of those, the records of the drawers this person uses, as Kas lists them. */
  const readable = (): readonly DemoEntry[] => {
    const closed = drawerRows.filter((row) => !uses(row)).map((row) => row.ref);
    const isClosed = (ref: string | null) => ref !== null && closed.includes(ref);
    return notTheOwners().filter(
      (e) =>
        (!isClosed(e.drawer) || (e.subKind === 'transfer' && !isClosed(e.account))) &&
        (e.drawer !== null || !isClosed(e.account)),
    );
  };

  return {
    bankLedger: ({ bankId, qrisIds, from, before }) => {
      const bank = paymentAccountRef(bankId);
      const qris = qrisIds.map(paymentAccountRef);
      const movesOf = (refs: readonly string[]) =>
        wholeBooks()
          .filter(
            (e) =>
              e.createdAt >= from &&
              e.createdAt < before &&
              (e.kind as string) !== 'opening_balance',
          )
          .map((e) => ({
            id: e.id,
            at: e.createdAt,
            amount: refs.reduce((sum, ref) => sum + accountEffect(e, ref), 0),
          }))
          .filter(({ amount }) => amount !== 0);
      return {
        started: accountStarted(bank),
        since: Math.min(...entries.map((e) => e.createdAt)),
        balance: [bank, ...qris].reduce((sum, ref) => sum + accountHeld(ref, before), 0),
        bank: movesOf([bank]),
        qris: movesOf(qris),
      };
    },
    judgePayments: (payments, customerId, freed) =>
      judgePayments(ledgerBook, payments, customerId, freed),
    countedSince: (documentId, at) => {
      const paid = entries.filter(
        (e) => e.documentId === documentId && e.kind === 'payment_received' && e.voidedAt === null,
      );
      const drawers = drawerRows
        .map((row) => row.ref)
        .filter((ref) => paid.some((e) => e.account === ref));
      return entries.some(
        (e) =>
          e.kind === 'cash_counted' &&
          e.createdAt > at &&
          (drawers.length === 0 || drawers.includes(inDrawer(e))),
      );
    },
    documentMoney,
    outsideJobOf: (entryId) =>
      entries.find((e) => e.kind === 'cash_moved' && e.id === entryId)?.relatedEntryId ?? null,
    paidOnOutsideJob: (jobId) =>
      entries
        .filter((e) => e.kind === 'cash_moved' && e.voidedAt === null && e.relatedEntryId === jobId)
        .reduce((sum, e) => sum + e.amount, 0),
    depositLeft,
    depositOf,
    openedDeposits: () =>
      entries
        .filter((e) => e.kind === 'deposit_opened')
        .map((e) => ({
          id: e.id,
          customerId: e.documentId ?? '',
          amount: e.amount,
          note: e.reason,
          recordedAt: e.createdAt,
          voidedAt: e.voidedAt,
        })),
    qrisAccount: () => (qris === undefined ? CASH_ACCOUNT : `account:${qris.id}`),
    payoutAccounts: () => [
      ...drawerRows.map((row) => ({
        ref: row.ref,
        kind: 'cash' as const,
        name: row.name,
        balance: cashNow(row.ref),
        usable: row.active && uses(row),
      })),
      ...accounts
        .filter((row) => row.kind === 'transfer')
        .map((row) => ({
          ref: `account:${row.id}`,
          kind: 'bank' as const,
          name: row.name,
          balance: null,
          usable: row.active && demoAccountVisible(options, row),
        })),
    ],
    recordPayout: ({ id, kind, amount, account, own }) => {
      if (!own) judgePayoutAccount(ledgerBook, kind, account);
      const ownersOnly = kind in PAYOUT_BOOK_OPS && !drawerRows.some((row) => row.ref === account);
      add({
        id,
        kind,
        amount,
        account: own && ownersOnly ? SYSTEM_ACCOUNT.ownerCapital : account,
        ownersOnly,
      });
    },
    voidPayout: (id, reason) => {
      const at = entries.findIndex((e) => e.id === id);
      if (at === -1) return;
      if (demoSettledAfter(ledgerBook, id)) {
        throw MONEY_REFUSALS.refuse('laterCountSettled', { code: 'INVALID_TRANSITION' });
      }
      entries[at] = {
        ...entries[at]!,
        voidedAt: clock.tick(),
        voidedBy: options.actor(),
        voidedByName: options.nameOf?.(options.actor()) ?? null,
        voidReason: reason,
      };
      notify();
    },
    judgeReduction: (document, amount) => judgeReduction(ledgerBook, document, amount),
    methodName: (account) => accounts.find((row) => `account:${row.id}` === account)?.name,
    entry: (id) => entries.find((e) => e.id === id) ?? null,
    takenOff: {
      by: (document, change) => demoTakenOff(ledgerBook, document, change),
      byVoid: (entry) => demoVoidCounted(ledgerBook, entry),
      byFix: (documentId, fix) => demoTakenOffByVoids(ledgerBook, documentId, fix),
    },
    stands: (id) => entries.some((e) => e.id === id && e.voidedAt === null),
    settledAfter: (id) => demoSettledAfter(ledgerBook, id),
    recordDepositKasbon: ({ id, depositId, owedBy, amount, account }) => {
      const { createdBy } = missingDeposit(depositId, { amount, account });
      if (createdBy !== owedBy) {
        throw MONEY_REFUSALS.refuse('notDepositor', { code: 'VALIDATION_FAILED' });
      }
      add({ id, kind: 'kasbon_granted', amount, account, relatedEntryId: depositId });
    },
    voidPayments: ({ documentId, ids: voiding, reason, paying, pay }) => {
      judgePaymentFix(ledgerBook, documentId, {
        voiding: entries.filter((e) => voiding.includes(e.id)),
        ...(paying === undefined ? {} : { paying }),
      });
      pay();
      for (const id of voiding) markVoided(id, reason);
    },
    recordPayment: (payment) => {
      const { id, document: doc, account, amount, at, provider, tendered, depositOf } = payment;
      const spender =
        depositOf ??
        (account === SYSTEM_ACCOUNT.customerDeposits ? options.customerOf?.(doc.id) : null);
      if (spender != null) spentFrom.set(id, spender);
      add({
        id,
        kind: 'payment_received',
        account,
        amount,
        tendered: tendered ?? null,
        relatedEntryId: payment.replaces ?? null,
        provider: provider ?? null,
        documentKind: doc.kind,
        documentId: doc.id,
        documentLabel: doc.label,
        ...(at === undefined ? {} : { createdAt: at }),
      });
    },
    recordCharge: ({ document: doc, amount, at, account }) => {
      add({
        kind: 'charge_recorded',
        account,
        amount,
        documentKind: doc.kind,
        documentId: doc.id,
        documentLabel: doc.label,
        ...(at === undefined ? {} : { createdAt: at }),
      });
    },
    recordExchange: ({ from, to, taken, moved, at }) => {
      const on = (doc: MoneyDocument) => ({
        documentKind: doc.kind,
        documentId: doc.id,
        documentLabel: doc.label,
      });
      if (taken > 0) {
        add({ kind: 'charge_reduced', amount: taken, relatedEntryId: to.id, ...on(from) });
      }
      if (moved === 0) return;
      const account = SYSTEM_ACCOUNT.exchangedSale;
      add({ kind: 'refund_paid', account, amount: moved, ...on(from) });
      add({ kind: 'payment_received', account, amount: moved, ...on(to), createdAt: at });
    },
    query: (name, input) => {
      switch (name) {
        case 'documentMoney': {
          const found = documentMoney(String(input['id']));
          return page(
            found === null
              ? [{ balance: 0, charged: 0, reduced: 0, paid: 0, entries: [] }]
              : [{ ...found, entries: found.entries.map(rowOf) }],
          );
        }
        case 'customerDeposit': {
          const documents = input['documents'] as readonly { readonly id: string }[] | undefined;
          const payers =
            documents === undefined
              ? [String(input['customerId'])]
              : documents.map(({ id }) => options.customerOf?.(id) ?? null);
          const customerId = payers[0] ?? null;
          const records = customerId === null ? [] : recordsOf(customerId);
          const one = payers.every((payer) => payer !== null && records.includes(payer));
          const left = customerId === null || !one ? 0 : depositLeft(customerId);
          return page(left > 0 ? [{ customerId, left, payers }] : []);
        }
        case 'storeStart': {
          const first = (kind: EntryKind) =>
            entries.filter((e) => e.kind === kind).map((e) => e.createdAt);
          const paid = first('payment_received');
          return page([
            {
              firstPaidAt: paid.length === 0 ? null : Math.min(...paid),
              cashCounted: first('cash_counted').length > 0,
            },
          ]);
        }
        case 'paymentAccounts':
          return page(
            accounts.filter(
              (row) =>
                (input['includeInactive'] === true || row.active) &&
                (demoAccountVisible(options, row) ||
                  (input['everyStore'] === true &&
                    options.holds(MONEY_PERMISSION.manageCentralAccounts))),
            ),
          );
        case 'payoutBook':
          return page([
            {
              book: drawerRows.some((row) => row.ref === input['account']) ? 'shared' : 'owner',
            },
          ]);
        case 'countDrawer': {
          const count = entries.find((e) => e.id === input['countId'] && e.kind === 'cash_counted');
          return page(
            count === undefined
              ? []
              : [
                  {
                    drawer: inDrawer(count),
                    countedAt: count.createdAt,
                    opening: openingParts(inDrawer(count)).get(count.id) ?? 0,
                  },
                ],
          );
        }
        case 'drawerForMove':
        case 'cashDrawer': {
          // As the query: a payment account or a drawer someone does not use is not read.
          const row = drawerRows.find((one) => one.ref === (input['drawer'] ?? CASH_ACCOUNT));
          return page(row !== undefined && uses(row) ? [drawer(row.ref)] : []);
        }
        case 'cashedOutToday':
          return page([
            { total: demoCashedOutToday(ledgerBook, String(input['drawer'] ?? CASH_ACCOUNT)) },
          ]);
        case 'drawerUntilCount': {
          const count = byId(String(input['countId']));
          if (count === undefined || !seesExpected(options.holds, options.limitOf)) return page([]);
          const from = Number(input['from']);
          const before = countExpected({ ...count, id: '', createdAt: from });
          const cashIn = entries
            .filter(
              (e) =>
                e.kind !== 'cash_adjusted' && e.createdAt >= from && e.createdAt < count.createdAt,
            )
            // A payment cancelled before the count came in and went out again.
            .reduce((sum, e) => {
              const undone =
                e.kind === 'payment_received' &&
                e.account === inDrawer(count) &&
                e.voidedAt !== null &&
                e.voidedAt < count.createdAt;
              return sum + (undone ? e.amount : Math.max(0, cashEffect(e, inDrawer(count))));
            }, 0);
          const out = before + cashIn - countExpected(count);
          return page([{ before, cashIn: cashIn - Math.min(0, out), cashOut: Math.max(0, out) }]);
        }
        case 'drawerCashedOut': {
          const total = entries
            .filter(
              (e) =>
                e.kind === 'cash_moved' &&
                e.subKind !== null &&
                isCashOut(e.subKind) &&
                inDrawer(e) === input['drawer'] &&
                e.voidedBy === null &&
                e.createdAt >= Number(input['from']) &&
                e.createdAt < Number(input['before']),
            )
            .reduce((sum, e) => sum + e.amount, 0);
          return page([{ total }]);
        }
        case 'drawers':
          return page(
            drawerRows
              .filter((row) => input['includeInactive'] === true || row.active)
              .map((row) => ({ ...row, usable: uses(row) })),
          );
        case 'moneyCategories':
          return page([{ ...categories }]);
        case 'recurringCosts':
          return page(recurringInOrder());
        case 'recurringTwice':
          return page(
            settledMonths.flatMap((own) => {
              const asked = (input['entryIds'] as readonly string[]).includes(own.entryId ?? '');
              const entry = entries.find((e) => e.id === own.entryId);
              if (!asked || entry === undefined) return [];
              const others = settledMonths.flatMap((row) =>
                row.recurringId === own.recurringId &&
                row.month === own.month &&
                row.entryId !== null &&
                row.entryId !== own.entryId &&
                entries.some((e) => e.id === row.entryId && e.voidedAt === null)
                  ? [row.entryId]
                  : [],
              );
              return [
                {
                  entryId: entry.id,
                  name: recurring.find((row) => row.id === own.recurringId)?.name ?? '',
                  month: own.month,
                  others,
                  skipped: null,
                },
              ];
            }),
          );
        case 'countsShrunk':
          return page((input['countIds'] as readonly string[]).filter(countShrank));
        case 'paidTwice':
          return page(
            (input['entryIds'] as readonly string[]).flatMap((entryId) => {
              const others = [...otherPayments(entryId), ...otherRefunds(entryId)];
              return others.length === 0 ? [] : [{ entryId, others }];
            }),
          );
        case 'recurringDue':
          return page(
            recurringInOrder()
              .flatMap((cost) => dueMonths(cost, settledOf(cost.id), Number(input['at'])))
              .sort(
                (a, b) =>
                  a.dueOn.localeCompare(b.dueOn) || a.cost.name.localeCompare(b.cost.name, 'id'),
              ),
          );
        case 'bankCharges': {
          const charge = byId(chargeOf.get(String(input['moveId'])) ?? null);
          return page(
            charge === undefined || charge.voidedAt !== null
              ? []
              : [{ id: charge.id, amount: charge.amount }],
          );
        }
        case 'methodFees':
          return page(fees);
        case 'bookEntries':
          return page(
            books
              .filter((row) => input['includeVoided'] === true || row.voidedAt === null)
              .map((row) => (row.kind === 'loan_received' ? { ...row, owed: owedOn(row.id) } : row))
              .sort((a, b) => b.createdAt - a.createdAt),
          );
        case 'moneyPositions': {
          // Roughly as the query reads the books: each drawer's cash now and what moved over the
          // period; an account what it holds too, for whoever keeps the owners' book.
          const from = Number(input['from']);
          const to = Number(input['to']);
          const inPeriod = notTheOwners().filter(
            (e) =>
              e.createdAt >= from &&
              e.createdAt < to &&
              (e.kind !== 'salary_paid' || options.seesPay?.() === true),
          );
          const moved = (effect: (e: DemoEntry) => number) => ({
            in: inPeriod.reduce((sum, e) => sum + Math.max(0, effect(e)), 0),
            out: inPeriod.reduce((sum, e) => sum - Math.min(0, effect(e)), 0),
          });
          return page([
            // As the query: no drawer's figures for who counts before seeing them.
            ...(seesExpected(options.holds, options.limitOf) ? drawerRows : [])
              .filter((row) => (row.active || cashNow(row.ref) !== 0) && uses(row))
              .map((row) => ({
                ref: row.ref,
                kind: 'drawer',
                name: row.name,
                main: row.main,
                balance: cashNow(row.ref),
                started: true,
                ...moved((e) => cashEffect(e, row.ref)),
              })),
            ...accounts
              .filter((row) => row.active && demoAccountVisible(options, row))
              .filter(
                (row) =>
                  row.kind !== 'edc' ||
                  options.holds(MONEY_PERMISSION.checkPayments) ||
                  options.holds(MONEY_PERMISSION.adjustCash) ||
                  options.holds(MONEY_PERMISSION.voidPayment),
              )
              .map((row) => ({
                ref: `account:${row.id}`,
                kind: row.kind,
                name: row.name,
                main: false,
                balance:
                  row.kind !== 'edc' && options.holds(MONEY_PERMISSION.recordAccountMoney)
                    ? accountHeld(paymentAccountRef(row.id), to)
                    : null,
                started: accountStarted(paymentAccountRef(row.id)),
                ...moved((e) => accountEffect(e, `account:${row.id}`)),
              })),
          ]);
        }
        case 'depositsHeld': {
          const held = [
            ...new Set(
              entries.flatMap((e) =>
                e.documentKind === DEPOSIT_DOCUMENT_KIND && e.documentId !== null
                  ? [recordsOf(e.documentId)[0]!]
                  : [],
              ),
            ),
          ]
            .map((customerId) => depositLeft(customerId))
            .filter((left) => left > 0);
          return page([
            { total: held.reduce((sum, left) => sum + left, 0), customers: held.length },
          ]);
        }
        case 'depositUses':
          return page(
            entries
              .filter(
                (e) =>
                  e.kind === 'payment_received' &&
                  e.voidedAt === null &&
                  e.account === SYSTEM_ACCOUNT.customerDeposits &&
                  e.createdAt >= Number(input['from']) &&
                  e.createdAt < Number(input['to']),
              )
              .sort((a, b) => b.createdAt - a.createdAt)
              .map((e) => ({
                id: e.id,
                documentKind: e.documentKind,
                documentId: e.documentId,
                documentLabel: e.documentLabel,
                amount: e.amount,
                createdAt: e.createdAt,
                createdByName: e.createdByName,
              })),
          );
        case 'openBalances':
          return page(openBalances());
        case 'voidCount': {
          const entry = entries.find(
            (e) =>
              e.id === input['entryId'] && e.kind === 'payment_received' && e.voidedAt === null,
          );
          if (entry === undefined) return page([]);
          // Roughly as the rule counts it: what was already taken off the servisan, with this one.
          const earlier = entries
            .filter((e) => e.documentId === entry.documentId && e.id !== entry.id)
            .filter(
              (e) =>
                (e.kind === 'payment_received' && e.voidedAt !== null) ||
                e.kind === 'charge_reduced',
            )
            .reduce((sum, e) => sum + e.amount, 0);
          return page([
            { counted: earlier + entry.amount, matched: demoMatchedAs(entries, entry) },
          ]);
        }
        case 'moneyEntries': {
          const from = Number(input['from']);
          const to = Number(input['to']);
          const ids = Array.isArray(input['ids']) ? new Set(input['ids'] as string[]) : null;
          // As the query: what tells a drawer's figure only for who sees it.
          const seesDrawer = seesExpected(options.holds, options.limitOf);
          return page(
            asReaderMaySee(
              readable()
                .filter((e) => e.createdAt >= from && e.createdAt < to)
                .filter((e) => ids === null || ids.has(e.id))
                // Of one moment, the last made first.
                .reverse()
                .sort((a, b) => b.createdAt - a.createdAt)
                .map((e) => {
                  if (e.kind === 'cash_counted' && seesDrawer) {
                    return {
                      ...rowOf(e),
                      countDifference: e.amount - countExpected(e),
                      countOpening: openingParts(inDrawer(e)).get(e.id) ?? 0,
                    };
                  }
                  return e.kind === 'salary_paid' && options.seesPay?.() !== true
                    ? { ...rowOf(e), amount: 0, amountHidden: true }
                    : rowOf(e);
                }),
              seesDrawer,
            ),
          );
        }
        case 'paymentChecks': {
          const between = input['between'] as { from: number; before: number } | undefined;
          // As the query: hand-taken non-cash payments still counting, unchecked or missing.
          return page(
            entries
              .filter(
                (e) =>
                  (e.kind === 'payment_received' ||
                    (e.kind === 'cash_moved' && e.subKind === 'deposit')) &&
                  e.voidedAt === null &&
                  e.account?.startsWith('account:') === true &&
                  !drawerRows.some((row) => row.ref === e.account) &&
                  e.provider === null &&
                  // A card payment waits on its machine's settlement until answered for alone.
                  (e.checkedOutcome !== null || !isCard(e.account)) &&
                  !depositSettled(e.id) &&
                  // The store's own QRIS is checked a day at a time, unless found missing.
                  (e.checkedOutcome === 'missing' ||
                    between !== undefined ||
                    (input['open'] === false && input['matchedSince'] === undefined) ||
                    !isQris(e.account)) &&
                  (typeof input['matchedSince'] === 'number'
                    ? e.checkedOutcome === 'matched' && (e.checkedAt ?? 0) >= input['matchedSince']
                    : between !== undefined
                      ? e.createdAt >= between.from && e.createdAt < between.before
                      : input['open'] === false || e.checkedOutcome !== 'matched'),
              )
              .sort((a, b) => a.createdAt - b.createdAt)
              .map(rowOf),
          );
        }
        case 'cashHandovers':
          // As the query: cash for the owner out of a drawer, not the reader's own, still to answer.
          return page(
            entries
              .filter(
                (e) =>
                  handedToOwner(e) &&
                  e.voidedAt === null &&
                  e.createdBy !== options.actor() &&
                  (input['createdBy'] === undefined || e.createdBy === input['createdBy']) &&
                  e.checkedOutcome !== 'matched' &&
                  drawerRows.some((row) => row.ref === (e.drawer ?? CASH_ACCOUNT)) &&
                  !depositSettled(e.id),
              )
              .sort((a, b) => a.createdAt - b.createdAt)
              .map(rowOf),
          );
        case 'drawerUntouched':
          return page([{ untouched: drawer(String(input['drawer'])).untouched }]);
        case 'cardMachines':
          return page(demoCardMachines(entries, machines(), options.actor()));
        case 'cardSettlements':
          return page(
            demoCardSettlements(
              entries,
              machines(),
              (input['matchedSince'] as number | undefined) ?? null,
              rowOf,
            ),
          );
        case 'cardPayments':
          return page(
            demoCardPayments(
              entries,
              String(input['account']),
              (input['settlementId'] as string | null) ?? null,
            ).map(rowOf),
          );
        case 'qrisDays': {
          const since = input['matchedSince'] as number | undefined;
          return page(
            qrisDayRows(
              ownQris(since)
                .filter((e) => e.checkedOutcome !== 'missing')
                .map((e) => ({ ...e, account: e.account ?? '' })),
              since === undefined ? null : 'matched',
              (account) =>
                accounts.find((row) => paymentAccountRef(row.id) === account)?.name ?? '',
              (account) =>
                options.holds(MONEY_PERMISSION.recordAccountMoney)
                  ? (fees.find((fee) => paymentAccountRef(fee.accountId) === account)?.rates ?? [])
                  : [],
            ),
          );
        }
        case 'qrisDayPayments': {
          const { start, end } = storeDayBounds(Number(input['day']));
          return page(
            ownQris(input['matchedSince'])
              .filter(
                (e) => e.account === input['account'] && e.createdAt >= start && e.createdAt < end,
              )
              .sort((a, b) => a.createdAt - b.createdAt)
              .map(rowOf),
          );
        }
        default:
          return Promise.reject(new Error(`demo money: no query ${name}`));
      }
    },
    run: (name, input, from) => {
      try {
        judgeMoney(ledgerBook, name, input);
      } catch (error) {
        return Promise.reject(error);
      }
      switch (name) {
        case 'moveCash': {
          const asked = input['entryId'];
          const through = String(input['drawer'] ?? CASH_ACCOUNT);
          const moved = String(input['kind']);
          // As the command: the owner's own money through a bank is in the owners' book.
          if (isOwnerMoney(moved) && !drawerRows.some((row) => row.ref === through)) {
            const entryId = add({
              ...(typeof asked === 'string' ? { id: asked } : {}),
              kind: OWNER_MONEY_KIND[moved] as unknown as EntryKind,
              amount: Number(input['amount']),
              account: through,
              documentLabel: String(input['reason']),
              ownersOnly: true,
              ...recordTimes(clock.tick(), input['on'] as string | null | undefined),
            });
            return Promise.resolve({ entryId });
          }
          const entryId = add({
            ...(typeof asked === 'string' ? { id: asked } : {}),
            kind: 'cash_moved',
            subKind: input['kind'] as CashMoveKind,
            amount: Number(input['amount']),
            reason: String(input['reason']),
            account: (input['account'] as string | null) ?? null,
            drawer: String(input['drawer'] ?? CASH_ACCOUNT),
            category: (input['category'] as string | null | undefined) ?? null,
            receipt: (input['receipt'] as MediaRef | null | undefined) ?? null,
            aiDrafted: from !== undefined,
            relatedEntryId: (input['outsideJob'] as string | null | undefined) ?? null,
            reference: (input['bankLine'] as string | null | undefined) ?? null,
            months:
              input['kind'] === 'expense'
                ? ((input['months'] as CostMonths | null | undefined) ?? null)
                : null,
            ...recordTimes(clock.tick(), input['on'] as string | null | undefined),
          });
          const paying = input['recurring'] as { id: string; month: string } | null | undefined;
          if (paying != null && input['kind'] === 'expense') {
            settledMonths.push({ recurringId: paying.id, month: paying.month, entryId });
            notify();
          }
          return Promise.resolve({ entryId });
        }
        case 'moveBankMoney': {
          const from = String(input['from']);
          const to = String(input['to']);
          const amount = Number(input['amount']);
          const fee = Number(input['fee'] ?? 0);
          const note = String(input['note'] ?? '').trim() || null;
          const move = drawerRows.some((row) => row.ref === to)
            ? { kind: 'cash_moved', subKind: FROM_BANK, drawer: to, reason: note }
            : { kind: 'bank_moved', toAccount: to, documentLabel: note, ownersOnly: true };
          const times =
            move.kind === 'bank_moved'
              ? recordTimes(clock.tick(), input['on'] as string | null | undefined)
              : {};
          const entryId = add({
            ...(move as { kind: EntryKind }),
            amount,
            account: from,
            ...times,
          });
          if (fee > 0) {
            const kind = 'bank_charged' as unknown as EntryKind;
            const charge = add({ kind, amount: fee, account: from, ownersOnly: true, ...times });
            chargeOf.set(entryId, charge);
          }
          return Promise.resolve({ entryId });
        }
        case 'recordBookEntry': {
          const typed = input['entry'] as Record<string, unknown>;
          const id = `b-${String((ids += 1))}`;
          const source = String(typed['source']);
          const loanId = (typed['loanId'] as string | undefined) ?? null;
          books.push(
            book({
              id,
              kind: typed['kind'] as BookKind,
              amount: Number(typed['amount']),
              name:
                (typed['name'] as string | undefined) ??
                books.find((row) => row.id === loanId)?.name ??
                null,
              account: bookAccountOf(source),
              interest: Number(typed['interest'] ?? 0),
              lifeMonths: (typed['lifeMonths'] as number | undefined) ?? null,
              loanId,
              taxMonth: (typed['taxMonth'] as string | undefined) ?? null,
              due: (input['due'] as LoanDue | null | undefined) ?? null,
              dueFrom: input['due'] == null ? null : storeDayOf(clock.now()),
              ...recordTimes(clock.tick(), typed['on'] as string | null | undefined),
              createdBy: options.actor(),
            }),
          );
          notify();
          return Promise.resolve({ id });
        }
        case 'setLoanDue': {
          const at = books.findIndex((row) => row.id === input['loanId']);
          const due = input['due'] as LoanDue | null;
          if (at >= 0) {
            books[at] = {
              ...books[at]!,
              due,
              dueFrom: due === null ? null : (books[at]!.dueFrom ?? storeDayOf(clock.now())),
            };
          }
          notify();
          return Promise.resolve(null);
        }
        case 'voidBookEntry': {
          const at = books.findIndex((row) => row.id === input['entryId']);
          if (at >= 0) {
            books[at] = {
              ...books[at]!,
              voidedAt: clock.tick(),
              voidReason: String(input['reason']),
            };
          }
          notify();
          return Promise.resolve(null);
        }
        case 'saveCategory': {
          const kind = input['kind'] as CategoryKind;
          const id = (input['category'] as string | undefined) ?? `c-${String((ids += 1))}`;
          const item = {
            id,
            name: (input['name'] as string | null) ?? null,
            active: input['active'] !== false,
          };
          const list = categories[kind];
          categories[kind] = list.some((row) => row.id === id)
            ? list.map((row) => (row.id === id ? item : row))
            : [...list, item];
          notify();
          return Promise.resolve({ category: id });
        }
        case 'saveRecurringCost': {
          const id = (input['id'] as string | undefined) ?? `rc-${String((ids += 1))}`;
          const before = recurring.findIndex((row) => row.id === id);
          const saved: { -readonly [K in keyof RecurringCost]: RecurringCost[K] } = {
            id,
            name: String(input['name']),
            category: (input['category'] as string | null) ?? null,
            amount: Number(input['amount']),
            dueDay: Number(input['dueDay']),
            everyMonths: (input['everyMonths'] as RecurringCost['everyMonths'] | undefined) ?? 1,
            dueMonth: (input['dueMonth'] as string | null | undefined) ?? null,
            active: input['active'] !== false,
            createdAt: before === -1 ? clock.tick() : recurring[before]!.createdAt,
          };
          const at = clock.tick();
          const stopped = stoppedCosts.get(id);
          if (stopped !== undefined) {
            if (restartsRecurring({ active: false, updatedAt: stopped }, { ...saved, at })) {
              saved.createdAt = at;
            }
            if (saved.active) stoppedCosts.delete(id);
          } else if (!saved.active) stoppedCosts.set(id, at);
          if (before === -1) recurring.push(saved);
          else recurring[before] = saved;
          notify();
          return Promise.resolve({ id });
        }
        case 'skipRecurringMonth': {
          settledMonths.push({
            recurringId: String(input['id']),
            month: String(input['month']),
            entryId: null,
          });
          notify();
          return Promise.resolve(null);
        }
        case 'countCash': {
          const ref = String(input['drawer'] ?? CASH_ACCOUNT);
          const { untouched } = drawer(ref);
          const entryId = add({
            kind: 'cash_counted',
            amount: Number(input['counted']),
            reason: String(input['note'] ?? ''),
            drawer: ref,
            firstCounted: (input['firstCounted'] as number | null | undefined) ?? null,
            relatedEntryId: (input['checkedCount'] as string | null | undefined) ?? null,
            countShift: (input['shift'] as CountShift | undefined) ?? 'close',
          });
          if (untouched && Number(input['counted']) > 0) {
            const amount = Number(input['counted']);
            add({
              kind: 'cash_adjusted',
              amount,
              drawer: ref,
              relatedEntryId: entryId,
              opening: { amount, whole: true },
            });
          }
          return Promise.resolve({ entryId });
        }
        case 'adjustCash': {
          const countId = (input['countId'] as string | null) ?? null;
          const ref = byId(countId)?.drawer ?? CASH_ACCOUNT;
          const amount = Number(input['amount']);
          const opening = openingParts(ref).get(countId ?? '') ?? 0;
          const entryId = add({
            kind: 'cash_adjusted',
            amount,
            reason: input['reason'] === null ? null : String(input['reason']),
            relatedEntryId: countId,
            drawer: ref,
            opening: opening === 0 ? null : { amount: opening, whole: opening === amount },
          });
          return Promise.resolve({ entryId });
        }
        case 'receivePayments':
          return Promise.resolve({ entryIds: receive(input) });
        case 'receiveDebts':
          return Promise.resolve({
            entryIds: (input['receipts'] as readonly Input[]).flatMap(receive),
          });
        case 'refund': {
          // As refundHandler: an owner giving back beyond the overpayment lowers the bill first.
          const doc = input['document'] as MoneyDocument;
          const amount = Number(input['amount']);
          const money = documentMoney(doc.id);
          const credit = Math.max(0, -(money?.balance ?? 0));
          const backed = Math.min(amount, Math.max(0, money?.paid ?? 0));
          const fields = {
            reason: String(input['reason']),
            documentKind: doc.kind,
            documentId: doc.id,
            documentLabel: doc.label,
          };
          if (backed > credit) {
            add({ kind: 'charge_reduced', amount: backed - credit, ...fields });
          }
          const entryId = add({
            kind: 'refund_paid',
            account: String(input['account']),
            amount,
            reference: (input['reference'] as string | null) ?? null,
            ...fields,
          });
          return Promise.resolve({ entryIds: [entryId] });
        }
        case 'reduceCharge': {
          const doc = input['document'] as MoneyDocument;
          add({
            kind: 'charge_reduced',
            amount: Number(input['amount']),
            reason: String(input['reason']),
            documentKind: doc.kind,
            documentId: doc.id,
            documentLabel: doc.label,
          });
          return Promise.resolve(null);
        }
        case 'saveAccount':
        case 'saveCentralAccount': {
          const accountId = (input['accountId'] as string | undefined) ?? `a-${String((ids += 1))}`;
          const at = accounts.findIndex((row) => row.id === accountId);
          const bank =
            input['bank'] === undefined
              ? accounts[at]?.bank
              : (input['bank'] as BankAccount | null);
          const saved: PaymentAccountRow = {
            id: accountId,
            kind: input['kind'] as PaymentAccountRow['kind'],
            name: String(input['name']),
            active: input['active'] !== false,
            central: name === 'saveCentralAccount',
            storeIds: (input['storeIds'] as string[] | undefined) ?? [],
            ...(bank === null || bank === undefined ? {} : { bank }),
          };
          if (at === -1) accounts.push(saved);
          else accounts[at] = saved;
          accounts.sort((a, b) => a.name.localeCompare(b.name));
          notify();
          return Promise.resolve({ accountId });
        }
        case 'setMethodFee':
        case 'setCentralMethodFee': {
          const accountId = String(input['accountId']);
          const at = fees.findIndex((row) => row.accountId === accountId);
          const set = demoFee(
            accountId,
            {
              percent: Number(input['percent']),
              freeUpTo: Number(input['freeUpTo']),
              fromDay: String(input['from']),
            },
            fees[at]?.rates,
          );
          if (at === -1) fees.push(set);
          else fees[at] = set;
          notify();
          return Promise.resolve(null);
        }
        case 'writeOffDeposit': {
          const deposit = missingDeposit(String(input['depositId']), {
            amount: Number(input['amount']),
            account: String(input['account']),
          });
          const entryId = add({
            kind: 'deposit_loss_recorded',
            amount: deposit.amount,
            account: settledFrom(deposit),
            reason: String(input['reason']).trim(),
            relatedEntryId: deposit.id,
          });
          return Promise.resolve({ entryId });
        }
        case 'checkPayment':
        case 'checkPayments': {
          const answered = new Set(
            name === 'checkPayment' ? [input['entryId']] : (input['entryIds'] as string[]),
          );
          const actor = options.actor();
          const outcome = input['outcome'] as PaymentCheckOutcome | null;
          const at = outcome === null ? null : clock.tick();
          for (const [index, entry] of entries.entries()) {
            if (!answered.has(entry.id)) continue;
            entries[index] = {
              ...entry,
              checkedOutcome: outcome,
              checkedBy: outcome === null ? null : actor,
              checkedByName: outcome === null ? null : (options.nameOf?.(actor) ?? null),
              checkedAt: at,
            };
          }
          ids += 1;
          notify();
          return Promise.resolve(null);
        }
        case 'saveDrawer': {
          const ref = (input['drawer'] as string | undefined) ?? `account:d-${String((ids += 1))}`;
          const at = drawerRows.findIndex((row) => row.ref === ref);
          const saved: DrawerRow = {
            ref,
            name: String(input['name']),
            main: ref === CASH_ACCOUNT,
            roleIds: (input['roleIds'] as string[] | undefined) ?? [],
            active: input['active'] !== false,
            usable: true,
            cashOutLimit:
              (input['cashOutLimit'] as number | null | undefined) ?? DEFAULT_CASH_OUT_LIMIT,
            cashOutLimitSet: typeof input['cashOutLimit'] === 'number',
          };
          if (at === -1) drawerRows.push(saved);
          else drawerRows[at] = saved;
          notify();
          return Promise.resolve({ drawer: ref });
        }
        case 'openDeposit': {
          const customerId = String(input['customerId']);
          const note = (input['note'] as string | null | undefined) ?? null;
          const entryId = add({
            kind: 'deposit_opened',
            amount: Number(input['amount']),
            documentKind: DEPOSIT_DOCUMENT_KIND,
            documentId: customerId,
            documentLabel: depositDocument(customerId).label,
            reason: note,
          });
          return Promise.resolve({ entryId });
        }
        case 'voidDepositOpening': {
          markVoided(String(input['entryId']), String(input['reason']));
          return Promise.resolve(null);
        }
        case 'settleCards': {
          const entryId = add({
            kind: 'card_settled',
            account: String(input['account']),
            amount: Number(input['amount']),
            receipt: input['receipt'] as MediaRef,
          });
          return Promise.resolve({ entryId });
        }
        case 'correctCardSettlement': {
          const at = entries.findIndex((e) => e.id === input['entryId']);
          const slip = entries[at]!;
          const amount = Number(input['amount']);
          entries[at] = {
            ...slip,
            amount,
            receipt: input['receipt'] as MediaRef,
            firstCounted: slip.firstCounted ?? (slip.amount === amount ? null : slip.amount),
          };
          clock.tick();
          ids += 1;
          notify();
          return Promise.resolve(null);
        }
        case 'voidCardSettlement':
        case 'voidPayment':
        case 'voidBankMove':
        case 'voidCashMove': {
          markVoided(String(input['entryId']), String(input['reason']));
          const charge = byId(chargeOf.get(String(input['entryId'])) ?? null);
          if (charge !== undefined && charge.voidedAt === null) {
            markVoided(charge.id, String(input['reason']));
          }
          return Promise.resolve(null);
        }
        default:
          return Promise.reject(new Error(`demo money: no command ${name}`));
      }
    },
  };
}

/**
 * QRIS through a pretend Xendit test account: `connectedAccounts` start connected, a QR waits until
 * "Bayar (mode uji)" pays it, and the payment lands through `onPaid` as the server would record it.
 */
export function demoQris(options: {
  readonly now: () => number;
  readonly connectedAccounts: readonly string[];
  readonly onPaid: (body: QrisChargeBody) => void;
}): QrisPort {
  const connections = new Map<string, QrisConnection>(
    options.connectedAccounts.map((accountId) => [
      accountId,
      { accountId, environment: 'test', connectedAt: options.now() },
    ]),
  );
  const charges = new Map<string, { body: QrisChargeBody; charge: QrisCharge }>();
  const current = (id: string): QrisCharge => {
    const found = charges.get(id);
    if (found === undefined) throw new QrisError('notFound');
    const { charge } = found;
    return charge.status === 'waiting' && charge.expiresAt <= options.now()
      ? { ...charge, status: 'expired' }
      : charge;
  };
  return {
    connections: () => Promise.resolve([...connections.values()]),
    connect: (accountId, secretKey) => {
      const connection: QrisConnection = {
        accountId,
        environment: secretKey.startsWith('xnd_development_') ? 'test' : 'live',
        connectedAt: options.now(),
      };
      connections.set(accountId, connection);
      return Promise.resolve(connection);
    },
    disconnect: (accountId) => {
      connections.delete(accountId);
      return Promise.resolve();
    },
    createCharge: (body) => {
      const known = charges.get(body.id);
      if (known !== undefined) return Promise.resolve(current(body.id));
      const open = [...charges.values()].some(
        (other) =>
          other.body.document.id === body.document.id &&
          current(other.charge.id).status === 'waiting',
      );
      if (open) return Promise.reject(new QrisError('chargeOpen'));
      const connection = connections.get(body.accountId);
      if (connection === undefined) return Promise.reject(new QrisError('notConnected'));
      const charge: QrisCharge = {
        id: body.id,
        status: 'waiting',
        amount: body.amount,
        // Xendit's test mode answers with a placeholder rather than a payable QRIS string.
        qrString: `DEMO-QRIS-${body.document.label}-${String(body.amount)}-${body.id}`,
        environment: connection.environment,
        expiresAt: options.now() + QRIS_TTL_MS,
        paidAt: null,
        cancelledAt: null,
      };
      charges.set(body.id, { body, charge });
      return Promise.resolve(charge);
    },
    charge: (id) => {
      try {
        return Promise.resolve(current(id));
      } catch (error) {
        return Promise.reject(error);
      }
    },
    openCharges: (documentId) =>
      Promise.resolve(
        [...charges.values()]
          .filter((found) => found.body.document.id === documentId)
          .map((found) => current(found.charge.id))
          .filter((charge) => charge.status === 'waiting'),
      ),
    cancel: (id) => {
      const found = charges.get(id);
      if (found === undefined) return Promise.reject(new QrisError('notFound'));
      if (current(id).status === 'waiting') {
        found.charge = { ...found.charge, status: 'cancelled', cancelledAt: options.now() };
      }
      return Promise.resolve(current(id));
    },
    simulate: (id) => {
      const found = charges.get(id);
      if (found === undefined) return Promise.reject(new QrisError('notFound'));
      if (found.charge.status !== 'paid') {
        // A cancelled QR can still be paid, as at Xendit.
        found.charge = { ...found.charge, status: 'paid', paidAt: options.now() };
        options.onPaid(found.body);
      }
      return Promise.resolve(found.charge);
    },
  };
}

/** Today's store cost in the demo ledger, which the demo's nota check finds above its nota. */
export const DEMO_COST_ENTRY_ID = 'm-cost';
/** A bill the demo's counter took on a servisan its owner had already cancelled. */
export const DEMO_PAID_AFTER_CANCEL_ID = 'm-paid-cancelled';
/** A DP the demo's counter gave back at a handover before it heard of a new fee. */
export const DEMO_REFUNDED_UNHEARD_ID = 'm-refunded-unheard';
/** A DP the demo's counter gave back for a cancel the server refused. */
export const DEMO_REFUNDED_FOR_REFUSED_ID = 'm-refunded-for-refused';
/** A bank account the demo's owner turned off, and a payment a phone still took through it. */
export const DEMO_CLOSED_ACCOUNT_ID = '01920000-0000-7000-8000-00000000a004';
export const DEMO_CLOSED_ACCOUNT_ENTRY_ID = 'm-closed-account';
/** The cost's nota photo; the demo draws it as a small fuel nota. */
export const DEMO_COST_NOTA_ID = '0193a000-0000-7000-8000-00000000c057';
/** The photo of last night's card machine slip. */
export const DEMO_CARD_SLIP_ID = '0193a000-0000-7000-8000-00000000ca2d';

/** A record the server would flag, as the demo names it. */
interface DemoFlag {
  readonly entryId: string;
  readonly detectedAt: number;
  readonly conflictKey?: string;
  readonly entityType?: string;
  /** The flagged op, where the screen reads its history entry; else a made-up id. */
  readonly opAId?: string;
  /** The other device's op, for two changes made at once. */
  readonly opBId?: string;
  /** Who made the flagged change; nobody but the main owner checks their own. */
  readonly authors?: readonly string[];
  /** What the nota says, for a store cost flagged by the nota check. */
  readonly nota?: ConflictRow['nota'];
  /** For a change flagged for arriving late, when its phone had last synced before. */
  readonly deviceSyncedAt?: number;
}

/**
 * The platform's conflicts as the demo's Perlu dicek reads them: the given records flagged (cash
 * changed after a count unless a flag names another key), and those raised since, until an owner
 * marks them checked.
 */
export function demoCountConflicts(options: {
  readonly flagged: readonly DemoFlag[];
  /** What each person has done of Latihan. */
  readonly practised: readonly PracticeMarkRow[];
  readonly now: () => number;
  readonly actor: () => string;
  readonly hasPermission: (permission: string) => boolean;
  readonly notify: () => void;
}): ConflictsPort & {
  readonly raise: (flag: DemoFlag) => void;
  /** Whether a flag of `key` on `entityId` still waits for an owner. */
  readonly waits: (key: string, entityId: string) => boolean;
} {
  let practised = [...options.practised];
  const rowOf = (flag: DemoFlag, n: number): ConflictRow => ({
    id: `c-demo-${String(n + 1)}`,
    storeId: null,
    entityType: flag.entityType ?? 'money.entry',
    entityId: flag.entryId,
    conflictKey: flag.conflictKey ?? MONEY_CONFLICT_KEY.beforeCount,
    severity: 'significant',
    status: 'surfaced',
    opAId: flag.opAId ?? `op-count-${String(n + 1)}`,
    opBId: flag.opBId ?? `op-entry-${String(n + 1)}`,
    detectedAt: flag.detectedAt,
    acknowledgedBy: null,
    acknowledgedAt: null,
    acknowledgementOpId: null,
    authors: flag.authors ?? [],
    nota: flag.nota ?? null,
    deviceSyncedAt: flag.deviceSyncedAt ?? null,
  });
  const rows: ConflictRow[] = options.flagged.map(rowOf);
  const query = (async (name: string, given: unknown) => {
    if (name === 'practiceMarks') {
      const everyone = options.hasPermission(AUTH_PERMISSION.userEdit);
      const seen = practised.filter((row) => everyone || row.userId === options.actor());
      const inOrder = (a: PracticeMarkRow, b: PracticeMarkRow) =>
        a.markedAt - b.markedAt || (a.mark < b.mark ? -1 : 1);
      return { rows: seen.sort(inOrder), nextCursor: null };
    }
    if (name !== 'listConflicts') throw new Error(`demo conflicts: no query ${name}`);
    // The real query's limits hold here too, so a screen that asks too much fails in the demo.
    const input = listConflictsInput.parse(given);
    const oldestFirst = rows
      .filter(
        (row) =>
          (input.conflictId === undefined || row.id === input.conflictId) &&
          (input.conflictKey === undefined || row.conflictKey === input.conflictKey) &&
          (input.status === undefined || row.status === input.status),
      )
      .sort((a, b) => a.detectedAt - b.detectedAt || (a.id < b.id ? -1 : 1));
    const shown = input.sort === 'detectedAt.asc' ? oldestFirst : oldestFirst.reverse();
    const start = Number(input.cursor ?? 0);
    const end = start + input.limit;
    return {
      rows: shown.slice(start, end),
      nextCursor: end < shown.length ? String(end) : null,
    };
  }) as unknown as ConflictsPort['query'];
  const run = (async (
    name: string,
    input: { conflictId: string; mark: string; userId: string },
  ) => {
    if (name === 'restartPractice') {
      if (!options.hasPermission(AUTH_PERMISSION.userEdit)) {
        throw new DomainError('PERMISSION_DENIED');
      }
      practised = practised.filter((row) => row.userId !== input.userId);
      return { userId: input.userId };
    }
    if (name === 'markPractice') {
      practised.push({ userId: options.actor(), mark: input.mark, markedAt: options.now() });
      return { mark: input.mark };
    }
    if (name !== 'acknowledgeConflict') throw new Error(`demo conflicts: no command ${name}`);
    const at = rows.findIndex((row) => row.id === input.conflictId);
    if (at < 0) throw new DomainError('ENTITY_NOT_FOUND');
    if (rows[at]!.status !== 'surfaced') throw new DomainError('INVALID_TRANSITION');
    if (
      !mayCheckConflict(rows[at]!, {
        userId: options.actor(),
        hasPermission: options.hasPermission,
      })
    ) {
      throw PLATFORM_REFUSALS.refuse('ownConflict', { code: 'PERMISSION_DENIED' });
    }
    rows[at] = {
      ...rows[at]!,
      status: 'acknowledged',
      acknowledgedBy: options.actor(),
      acknowledgedAt: options.now(),
    };
    options.notify();
    return { conflictId: input.conflictId };
  }) as unknown as ConflictsPort['run'];
  return {
    get userId() {
      return options.actor();
    },
    query,
    run,
    hasPermission: options.hasPermission,
    colleagueHasPermission: () => false,
    limitOf: () => null,
    newId: () => `c-new-${String(Math.random()).slice(2, 10)}`,
    waits: (key, entityId) =>
      rows.some(
        (row) => row.conflictKey === key && row.entityId === entityId && row.status === 'surfaced',
      ),
    raise: (flag) => {
      rows.push(rowOf(flag, rows.length));
    },
  };
}
