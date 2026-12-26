// A store cost's receipt read by the server's AI (docs/ai.md): what it fills on the Kas keluar form,
// and what the form says of it. Only empty fields are filled, a total read unclearly fills nothing,
// and a total or date that does not match what is typed is said beside the photo, never changed.
import type { ReadReceiptRes, ReceiptCategoryChoice } from '@bolusi/schemas';

import { dayOf } from '../screen-kit/days.js';
import type { PaperPageStage, PaperReadOutcome } from '../screen-kit/paper-read.js';

import type { MoneyKey } from './i18n.js';

/** What asking the server to read a receipt photo came to. */
export type ReceiptReadOutcome = PaperReadOutcome<ReadReceiptRes>;

export type ReceiptReader = (
  mediaId: string,
  categories: readonly ReceiptCategoryChoice[],
) => Promise<ReceiptReadOutcome>;

/** What the form holds when a reading lands. */
export interface ReceiptFormNow {
  readonly digits: string;
  readonly reason: string;
  /** undefined until a category is picked; null for "Lainnya". */
  readonly category: string | null | undefined;
  /** The categories the form offers now, by id. */
  readonly categoryIds: readonly string[];
}

/** The fields a reading fills: only those still empty. */
export interface ReceiptFill {
  readonly digits?: string;
  readonly reason?: string;
  readonly category?: string;
}

export function receiptFill(result: ReadReceiptRes, now: ReceiptFormNow): ReceiptFill {
  const { reading } = result;
  const fill: { digits?: string; reason?: string; category?: string } = {};
  if (now.digits === '' && reading.sure && reading.totalRp !== null && reading.totalRp > 0) {
    fill.digits = String(reading.totalRp);
  }
  const what = reading.what?.trim() ?? '';
  if (now.reason.trim() === '' && what !== '') fill.reason = what;
  if (
    now.category === undefined &&
    reading.categoryId !== null &&
    now.categoryIds.includes(reading.categoryId)
  ) {
    fill.category = reading.categoryId;
  }
  return fill;
}

/** A field once the photo that filled it is taken again: empty, unless the person changed it. */
export const takenBack = <T>(now: T, filled: T | undefined): T | undefined =>
  filled !== undefined && now === filled ? undefined : now;

/**
 * What the form says of the receipt: one line, a warning where something does not match. A line
 * about the amount stands under the amount (`at: 'amount'`); the rest beside the photo.
 */
export interface ReceiptNote {
  readonly key: MoneyKey;
  readonly warning: boolean;
  readonly values?: Readonly<Record<string, string | number>>;
  readonly at?: 'amount';
}

export function receiptNote(
  stage: PaperPageStage | null,
  result: ReadReceiptRes | null,
  amount: number | null,
  filled: boolean,
  now: number,
  format: { readonly money: (rp: number) => string; readonly date: (day: string) => string },
): ReceiptNote | null {
  switch (stage) {
    case null:
    case 'denied':
      return null;
    case 'reading':
      return { key: 'money.receiptScan.reading', warning: false };
    case 'later':
    case 'stopped':
      return { key: 'money.receiptScan.later', warning: false };
    case 'budget':
      return { key: 'money.receiptScan.budget', warning: true };
    case 'unavailable':
      return { key: 'money.receiptScan.unavailable', warning: true };
    case 'empty':
      return { key: 'money.receiptScan.empty', warning: true };
    case 'read':
      break;
  }
  if (result === null) return null;
  const { reading } = result;
  if (reading.totalRp !== null && !reading.sure) {
    return {
      key: 'money.receiptScan.unclear',
      warning: true,
      at: 'amount',
      values: { amount: format.money(reading.totalRp) },
    };
  }
  if (reading.totalRp !== null && amount !== null && amount !== reading.totalRp) {
    return {
      key: 'money.receiptScan.otherTotal',
      warning: true,
      at: 'amount',
      values: { amount: format.money(reading.totalRp) },
    };
  }
  if (reading.date !== null && reading.date !== dayOf(now)) {
    return {
      key: 'money.receiptScan.otherDay',
      warning: true,
      values: { date: format.date(reading.date) },
    };
  }
  return filled ? { key: 'money.receiptScan.filled', warning: false } : null;
}

/** Nothing on the photo to fill a form with: not a receipt, or too unclear. */
export function receiptEmpty(result: ReadReceiptRes): boolean {
  return result.reading.totalRp === null && result.reading.what === null;
}
