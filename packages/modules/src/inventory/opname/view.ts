// What the stock opname screens (phone and PC) work out before they draw or call a command: the
// stage's chip, the count sheet's search and filters, a typed count, and the review's filters and
// totals. The commands and rules judge everything again; these only keep the screens honest.
import { FuzzyIndex, type Synonyms } from '@bolusi/core';
import {
  formatDayTime,
  formatDayTimeInText,
  formatNumber,
  formatTime,
  joinFactsWhole,
} from '@bolusi/i18n';

import { MAX_COUNTED_QTY, type OpnameStage } from '../constants.js';
import { ti } from '../i18n.js';
import type { CategoryRow } from '../queries.js';
import type { OpnameReviewLine, OpnameRow, OpnameSheetLine } from './queries.js';

export const OPNAME_STAGE_CHIP: Readonly<
  Record<
    OpnameStage,
    {
      readonly tone: 'neutral' | 'warning' | 'success' | 'danger';
      readonly icon: 'pending' | 'check' | 'warning' | 'remove';
    }
  >
> = {
  counting: { tone: 'neutral', icon: 'pending' },
  submitted: { tone: 'warning', icon: 'pending' },
  approved: { tone: 'success', icon: 'check' },
  rejected: { tone: 'neutral', icon: 'remove' },
};

/** "Semua barang" or the counted categories by name, "LCD, Baterai". */
export function opnameScopeText(
  opname: Pick<OpnameRow, 'categoryIds'>,
  categories: readonly Pick<CategoryRow, 'id' | 'name'>[],
): string {
  if (opname.categoryIds === null) return ti('inventory.opname.scope.all');
  const names = new Map(categories.map((category) => [category.id, category.name]));
  return opname.categoryIds
    .map((id) => names.get(id) ?? ti('inventory.opname.scope.unknown'))
    .join(', ');
}

/** "12 dari 40 dihitung". */
export function opnameProgressText(row: Pick<OpnameRow, 'countedCount' | 'partCount'>): string {
  return ti('inventory.opname.progress', { counted: row.countedCount, total: row.partCount });
}

// ── starting ───────────────────────────────────────────────────────────────────────────────────

export interface StartDraft {
  /** The whole store, or only the picked categories. */
  readonly whole: boolean;
  readonly categoryIds: readonly string[];
  readonly note: string;
}

export const EMPTY_START: StartDraft = { whole: true, categoryIds: [], note: '' };

export function canStart(draft: StartDraft): boolean {
  return draft.whole || draft.categoryIds.length > 0;
}

export function startChanged(draft: StartDraft): boolean {
  return !draft.whole || draft.categoryIds.length > 0 || draft.note.trim() !== '';
}

export function startInput(draft: StartDraft) {
  return {
    categoryIds: draft.whole ? null : [...draft.categoryIds],
    note: draft.note,
  };
}

/** The categories an opname can be started for: live ones, by name. */
export function startableCategories<T extends Pick<CategoryRow, 'archived' | 'name'>>(
  categories: readonly T[],
): T[] {
  return categories
    .filter((category) => !category.archived)
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ── counting ───────────────────────────────────────────────────────────────────────────────────

/** What a count box holds: digits only, so a stray letter never saves. Null for an empty box. */
export function parseCount(text: string): number | null {
  const digits = text.replace(/\D/g, '');
  if (digits === '') return null;
  return Math.min(MAX_COUNTED_QTY, Number(digits));
}

export const SHEET_FILTERS = ['all', 'uncounted', 'recount'] as const;
export type SheetFilter = (typeof SHEET_FILTERS)[number];

export function sheetFilterCount(lines: readonly OpnameSheetLine[], filter: SheetFilter): number {
  return lines.filter((line) => sheetLineShows(line, filter)).length;
}

function sheetLineShows(line: OpnameSheetLine, filter: SheetFilter): boolean {
  if (filter === 'uncounted') return line.counted === null;
  if (filter === 'recount') return line.recount;
  return true;
}

/**
 * The lines to show: those of the filter, and for typed text the ones it finds, best first, with
 * the app's typo-tolerant search over name, code and barcode. Without text, paper order.
 */
export function sheetLinesShown(
  lines: readonly OpnameSheetLine[],
  filter: SheetFilter,
  text: string,
  synonyms: Synonyms,
): readonly OpnameSheetLine[] {
  const shown = lines.filter((line) => sheetLineShows(line, filter));
  if (text.trim() === '') return shown;
  const index = new FuzzyIndex(
    shown.map((line, rank) => ({
      id: line.itemId,
      text: [line.name, line.code, line.barcode].filter((part): part is string => part !== null),
      rank: -rank,
    })),
  );
  const byId = new Map(shown.map((line) => [line.itemId, line]));
  return index.search(text, shown.length, synonyms).map((hit) => byId.get(hit.id)!);
}

/** The part a scanner's code names exactly (its barcode or code), for a jump straight to its box. */
export function lineByCode(
  lines: readonly OpnameSheetLine[],
  code: string,
): OpnameSheetLine | null {
  const wanted = code.trim().toLowerCase();
  if (wanted === '') return null;
  return (
    lines.find(
      (line) => line.barcode?.toLowerCase() === wanted || line.code?.toLowerCase() === wanted,
    ) ?? null
  );
}

/** Lines in runs under their category's name, as they print on paper. */
export function sheetGroups<T extends Pick<OpnameSheetLine, 'categoryId'>>(
  lines: readonly T[],
  categories: readonly Pick<CategoryRow, 'id' | 'name'>[],
): readonly { readonly key: string; readonly title: string; readonly lines: readonly T[] }[] {
  const names = new Map(categories.map((category) => [category.id, category.name]));
  const groups: { key: string; title: string; lines: T[] }[] = [];
  for (const line of lines) {
    const key = line.categoryId ?? '';
    const last = groups.at(-1);
    if (last?.key === key) last.lines.push(line);
    else
      groups.push({
        key,
        title:
          line.categoryId === null
            ? ti('inventory.opname.sheet.noCategory')
            : (names.get(line.categoryId) ?? ti('inventory.opname.scope.unknown')),
        lines: [line],
      });
  }
  return groups;
}

/** A row of a count sheet: a category's title, or a part to count under it (`group`). */
export type SheetEntry =
  | { readonly kind: 'group'; readonly key: string; readonly title: string }
  | { readonly kind: 'line'; readonly line: OpnameSheetLine; readonly group: string };

/**
 * The sheet's rows, as the phone and the PC list them: under category titles in paper order, or,
 * for typed text, the found parts best first in one run with no titles in between.
 */
export function sheetEntries(
  shown: readonly OpnameSheetLine[],
  categories: readonly Pick<CategoryRow, 'id' | 'name'>[],
  searching: boolean,
): readonly SheetEntry[] {
  if (searching) return shown.map((line) => ({ kind: 'line', line, group: '' }));
  return sheetGroups(shown, categories).flatMap((group): SheetEntry[] => [
    { kind: 'group', key: group.key, title: group.title },
    ...group.lines.map((line): SheetEntry => ({ kind: 'line', line, group: group.title })),
  ]);
}

/** When a paper sheet was printed, short: its time today, else its date and time. */
export function sheetPrintedText(printedAt: number, now: number): string {
  return new Date(printedAt).toDateString() === new Date(now).toDateString()
    ? formatTime(printedAt)
    : formatDayTime(printedAt, now);
}

/** A printed sheet by when and who, the name kept whole when it wraps. */
export function sheetLabel(sheet: {
  readonly printedAt: number;
  readonly printedByName: string | null;
}): string {
  return ti('inventory.opname.paper.sheetLabel', {
    date: formatDayTimeInText(sheet.printedAt),
    name: joinFactsWhole([sheet.printedByName ?? '']),
  });
}

/** "Dihitung Andi Pratama", the name kept whole when it wraps. */
export function countedByText(name: string): string {
  return ti('inventory.opname.sheet.countedBy', { name: joinFactsWhole([name]) });
}

/** Who may count this line now: a part sent back is counted again by someone else. */
export function countBlocked(line: OpnameSheetLine, userId: string): boolean {
  return line.sentBackFrom === userId;
}

/** The next part after `itemId` in `lines` this person may count, or null at the end. */
export function nextCountable(
  lines: readonly OpnameSheetLine[],
  itemId: string,
  userId: string,
): OpnameSheetLine | null {
  const at = lines.findIndex((line) => line.itemId === itemId);
  return lines.slice(at + 1).find((line) => !countBlocked(line, userId)) ?? null;
}

// ── review ─────────────────────────────────────────────────────────────────────────────────────

export const REVIEW_FILTERS = ['differs', 'uncounted', 'changed', 'all'] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];

function reviewLineShows(line: OpnameReviewLine, filter: ReviewFilter): boolean {
  if (filter === 'differs') return line.difference !== null && line.difference !== 0;
  if (filter === 'uncounted') return line.counted === null;
  if (filter === 'changed') return line.movedWhileCounted !== 0 || line.recountPending;
  return true;
}

export function reviewLinesShown(
  lines: readonly OpnameReviewLine[],
  filter: ReviewFilter,
): readonly OpnameReviewLine[] {
  return lines.filter((line) => reviewLineShows(line, filter));
}

export function reviewFilterCount(
  lines: readonly OpnameReviewLine[],
  filter: ReviewFilter,
): number {
  return lines.filter((line) => reviewLineShows(line, filter)).length;
}

/** "−2", "+1", "0": a difference with its sign, as the review shows it. */
/** A stock figure, which can be below zero: written with a true minus, as a difference is. */
export function stockFigure(qty: number): string {
  return qty < 0 ? `−${formatNumber(-qty)}` : formatNumber(qty);
}

export function signedDifference(difference: number): string {
  if (difference > 0) return `+${String(difference)}`;
  if (difference < 0) return `−${String(-difference)}`;
  return '0';
}

/** A review line's own key: a part with Rusak pieces has a line for each place. */
export function reviewLineKey(line: Pick<OpnameReviewLine, 'itemId' | 'place'>): string {
  return line.place === 'stock' ? line.itemId : `${line.itemId}:${line.place}`;
}

/**
 * Lines the approver may send back: counted ones not already waiting for a recount, and a paper
 * sheet's line that changed while it was counted (a count typed in after counting ended).
 */
export function recountable(lines: readonly OpnameReviewLine[]): readonly OpnameReviewLine[] {
  return lines.filter(
    (line) => line.counted !== null && (!line.recountPending || line.movedWhileCounted !== 0),
  );
}

/**
 * Whether the opname waits on this approver: its counting ended, no part waits for a recount, and
 * they may approve it. A limited approver (a Manajer) never approves an opname they counted in, nor
 * one losing more than their limit; a loss they cannot read (no costs) is theirs to try, and the
 * rules judge it.
 */
export function waitsOnApprover(
  opname: Pick<OpnameRow, 'stage' | 'recountCount' | 'counters'>,
  approver: { readonly userId: string; readonly limit: number | null },
  loss: number | null,
): boolean {
  if (opname.stage !== 'submitted' || opname.recountCount > 0) return false;
  if (approver.limit === null) return true;
  if (opname.counters.some((counter) => counter.userId === approver.userId)) return false;
  return loss === null || loss <= approver.limit;
}

/** Why the approval cannot go ahead yet, or null when it can. */
export type ApproveProblem = 'counting' | 'recountPending' | 'nothingCounted';

export function approveProblem(
  opname: Pick<OpnameRow, 'stage' | 'recountCount' | 'countedCount'>,
  missingAsZero: boolean,
): ApproveProblem | null {
  if (opname.stage === 'counting') return 'counting';
  if (opname.recountCount > 0) return 'recountPending';
  if (opname.countedCount === 0 && !missingAsZero) return 'nothingCounted';
  return null;
}

/** The filter a review opens on: what differs, or every part when nothing does. */
export function openingReviewFilter(lines: readonly OpnameReviewLine[]): ReviewFilter {
  return reviewFilterCount(lines, 'differs') > 0 ? 'differs' : 'all';
}
