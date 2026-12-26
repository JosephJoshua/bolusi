// Guided bookkeeping entries (product-scope.md, "Laporan and Pembukuan"): what Neraca and Laba rugi
// need that no store record says, entered by the owners in plain forms, never as a free journal.
// Each lives in the owners' book (`money_owner_entries`), so store devices never hold it:
//
// - Equipment bought (from a bank account, the owner's own money, or owned before Bolusi), worn down
//   evenly over its months of use. What it has worn down is read from its age, never posted.
// - A loan taken (into a bank account, or still owed from before Bolusi), and each payment on it:
//   what pays the loan down, and the interest beside it.
// - A bank account's balance when Bolusi started.
// - The PPh final paid for a month (Laporan, Pajak): one for each month of the whole business.
import { z } from 'zod';

import { zUuid } from '@bolusi/schemas';

import { MAX_AMOUNT, MAX_DOCUMENT_LABEL, SYSTEM_ACCOUNT } from './constants.js';
import { zMonth } from './cost-months.js';
import { zLateDay } from './late.js';
import type { Posting } from './postings.js';

export const BOOK_KINDS = [
  'equipment_bought',
  'loan_received',
  'loan_paid',
  'opening_balance',
  'tax_paid',
] as const;
export type BookKind = (typeof BOOK_KINDS)[number];

/** Which way each entry moves the bank account it names, in Kas. */
export const BOOK_DIRECTION = {
  equipment_bought: 'out',
  loan_received: 'in',
  loan_paid: 'out',
  opening_balance: 'in',
  tax_paid: 'out',
} as const satisfies Readonly<Record<BookKind, 'in' | 'out'>>;

export const isBookKind = (kind: string): kind is BookKind =>
  (BOOK_KINDS as readonly string[]).includes(kind);

/** Where an entry's money came from or went: a bank account, the owner, or before Bolusi. */
export const BOOK_OWNER = 'owner' as const;
export const BOOK_OPENING = 'opening' as const;

/** The longest equipment is written down over: 50 years. */
export const MAX_LIFE_MONTHS = 600;
/** A loan's documents on its lines, so what is still owed on one loan is a sum. */
export const LOAN_DOCUMENT = 'loan' as const;

const zBank = z.string().regex(/^account:[0-9a-f-]{36}$/);
const zName = z.string().trim().min(1).max(MAX_DOCUMENT_LABEL);

/** Which sources each entry may name, and which of its fields it needs. */
const BOOK_SOURCES: Readonly<Record<BookKind, readonly string[]>> = {
  equipment_bought: ['bank', BOOK_OWNER, BOOK_OPENING],
  loan_received: ['bank', BOOK_OPENING],
  loan_paid: ['bank', BOOK_OWNER],
  opening_balance: ['bank'],
  tax_paid: ['bank', BOOK_OWNER],
};

/**
 * One guided entry. A single strict object, each kind's fields checked below: equipment has a name
 * and months of use; a loan a name (before Bolusi, `amount` is what is still owed); a payment its
 * loan and interest beside the principal (`amount`, which may be 0); a bank's balance only itself;
 * a tax payment the month it is for.
 */
const bookFields = {
  kind: z.enum(BOOK_KINDS),
  name: zName.optional(),
  amount: z.number().int().min(0).max(MAX_AMOUNT),
  source: z.union([zBank, z.literal(BOOK_OWNER), z.literal(BOOK_OPENING)]),
  lifeMonths: z.number().int().min(1).max(MAX_LIFE_MONTHS).optional(),
  loanId: zUuid.optional(),
  interest: z.number().int().min(0).max(MAX_AMOUNT).optional(),
};
export const bookRecordedPayloadV1 = z.object(bookFields).strict().superRefine(checkBookEntry);
const dayFits = (p: {
  readonly on?: string | null | undefined;
  readonly kind: BookKind;
  readonly source: string;
}): boolean => p.on == null || (p.kind !== 'opening_balance' && p.source !== BOOK_OPENING);
const DAY_ISSUE = { path: ['on'], message: 'what was there before Bolusi has no day' };
/** v2: the earlier day the money moved, when recorded late (late.ts); never what was there before Bolusi. */
const datedFields = { ...bookFields, on: zLateDay.optional() };
export const bookRecordedPayloadV2 = z
  .object(datedFields)
  .strict()
  .superRefine(checkBookEntry)
  .refine(dayFits, DAY_ISSUE);
/** v3: the month a tax payment is for. */
export const bookRecordedPayload = z
  .object({ ...datedFields, taxMonth: zMonth.optional() })
  .strict()
  .superRefine(checkBookEntry)
  .refine(dayFits, DAY_ISSUE);
export type BookRecorded = z.output<typeof bookRecordedPayload>;

function checkBookEntry(
  p: z.output<z.ZodObject<typeof bookFields>> & { readonly taxMonth?: string | undefined },
  ctx: z.RefinementCtx,
): void {
  const issue = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message });
  const source = zBank.safeParse(p.source).success ? 'bank' : p.source;
  if (!BOOK_SOURCES[p.kind].includes(source)) issue('source', 'not a source of this entry');
  const named = p.kind === 'equipment_bought' || p.kind === 'loan_received';
  if (named !== (p.name !== undefined)) issue('name', named ? 'required' : 'not for this entry');
  if ((p.kind === 'equipment_bought') !== (p.lifeMonths !== undefined)) {
    issue('lifeMonths', 'only and always for equipment');
  }
  const payment = p.kind === 'loan_paid';
  if (payment !== (p.loanId !== undefined)) issue('loanId', 'only and always for a payment');
  if (payment !== (p.interest !== undefined)) issue('interest', 'only and always for a payment');
  if ((p.kind === 'tax_paid') !== (p.taxMonth !== undefined)) {
    issue('taxMonth', 'only and always for a tax payment');
  }
  if (payment ? p.amount + (p.interest ?? 0) === 0 : p.amount === 0) {
    issue('amount', 'some money');
  }
}

/** The ledger account a source names: the owner's own money is their capital. */
export function bookAccountOf(source: string): string {
  if (source === BOOK_OWNER) return SYSTEM_ACCOUNT.ownerCapital;
  if (source === BOOK_OPENING) return SYSTEM_ACCOUNT.openingBalance;
  return source;
}

/** The fields of an entry its lines depend on. */
export interface BookEntry {
  readonly kind: BookKind;
  /** The ledger account the money came from or went to (`bookAccountOf`). */
  readonly account: string;
  readonly amount: number;
  readonly interest: number;
}

const line = (account: string, debit: number, credit: number): Posting => ({
  account,
  debit,
  credit,
});

/** An entry's ledger lines; none at zero. */
export function bookPostings(entry: BookEntry): Posting[] {
  const { account, amount, interest } = entry;
  const A = SYSTEM_ACCOUNT;
  const lines = ((): Posting[] => {
    switch (entry.kind) {
      case 'equipment_bought':
        return [line(A.equipment, amount, 0), line(account, 0, amount)];
      case 'loan_received':
        return [line(account, amount, 0), line(A.loanPayable, 0, amount)];
      case 'loan_paid':
        return [
          line(A.loanPayable, amount, 0),
          line(A.interest, interest, 0),
          line(account, 0, amount + interest),
        ];
      case 'tax_paid':
        return [line(A.incomeTax, amount, 0), line(account, 0, amount)];
      case 'opening_balance':
        return [line(account, amount, 0), line(A.openingBalance, 0, amount)];
    }
  })();
  return lines.filter((p) => p.debit !== 0 || p.credit !== 0);
}

/** An average month, so a write-down never depends on which months it spans. */
export const MONTH_MS = 2_629_746_000;

/** Equipment as it wears down: bought at `at` for `amount`, used over `lifeMonths`. */
export interface Equipment {
  readonly amount: number;
  readonly lifeMonths: number;
  readonly at: number;
}

/**
 * How much of its cost equipment has worn down by `at`, evenly over its months of use: nothing
 * before it was bought, all of it once they are over. A stretch of days wears down the difference of
 * two of these, so the months always add up to the cost exactly.
 */
export function wornDown(equipment: Equipment, at: number): number {
  if (at <= equipment.at) return 0;
  const share = Math.min(1, (at - equipment.at) / (equipment.lifeMonths * MONTH_MS));
  return Math.round(equipment.amount * share);
}
