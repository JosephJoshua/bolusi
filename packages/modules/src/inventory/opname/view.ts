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
import { storeDayOf } from '@bolusi/schemas';

import { MAX_TYPED_COUNT, type OpnameStage, type StockPlace } from '../constants.js';
import { ti } from '../i18n.js';
import type { CategoryRow } from '../queries.js';
import type {
  OpnameReviewLine,
  OpnameRow,
  OpnameSheetLine,
  OpnameSheetPhoto,
  OpnameSheetPrintRow,
} from './queries.js';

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

/**
 * What a count box holds: a whole number, null for an empty box, or `invalid` for anything else
 * ("12+7", a scanned barcode). Never a number read out of it: that would save a count nobody made.
 */
export function parseCount(text: string): number | null | 'invalid' {
  const typed = text.trim();
  if (typed === '') return null;
  const count = /^\d+$/.test(typed) ? Number(typed) : Number.POSITIVE_INFINITY;
  return count > MAX_TYPED_COUNT ? 'invalid' : count;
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

/**
 * The part whose code was scanned into a count box, or null when a count was typed. One to three
 * digits are always a count.
 */
export function scannedLine(
  lines: readonly OpnameSheetLine[],
  typed: string,
): OpnameSheetLine | null {
  return /^\d{1,3}$/.test(typed.trim()) ? null : lineByCode(lines, typed);
}

/** The count a box shows: none while its place waits to be counted again, so the recount is fresh. */
export function shownCount(
  line: Pick<OpnameSheetLine, 'counted' | 'countedRusak' | 'awaits'>,
  place: StockPlace,
): number | null {
  if (line.awaits[place] !== null) return null;
  return place === 'rusak' ? line.countedRusak : line.counted;
}

/** The parts a paper sheet could have on it: those there when it was printed. */
export function linesPrinted<T extends Pick<OpnameSheetLine, 'createdAt'>>(
  lines: readonly T[],
  printedAt: number,
): readonly T[] {
  return lines.filter((line) => line.createdAt <= printedAt);
}

/**
 * Each part's number on a paper sheet printed then: its place in the whole list, so a sheet of only
 * the parts still uncounted carries the same numbers as the screen it is typed into.
 */
export function sheetNumbers(
  lines: readonly Pick<OpnameSheetLine, 'itemId' | 'createdAt'>[],
  printedAt: number,
): ReadonlyMap<string, number> {
  return new Map(linesPrinted(lines, printedAt).map((line, index) => [line.itemId, index + 1]));
}

/**
 * What the list shows when a paper sheet is picked to type in: the parts still uncounted when some
 * were counted before it was printed (it then prints only those), else every part.
 */
export function sheetOpensOn(
  lines: readonly Pick<OpnameSheetLine, 'countedAt'>[],
  sheet: Pick<OpnameSheetPrintRow, 'printedAt'>,
): SheetFilter {
  return lines.some((line) => line.countedAt !== null && line.countedAt < sheet.printedAt)
    ? 'uncounted'
    : 'all';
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

/** Broken pieces of a Kiriman nobody decided on yet, said where the part is counted. */
export const undecidedText = (count: number): string =>
  ti('inventory.opname.sheet.undecided', { count });

/** When a paper sheet was printed, short: its time today, else its date and time. */
export function sheetPrintedText(printedAt: number, now: number): string {
  return storeDayOf(printedAt) === storeDayOf(now)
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

/**
 * Whether this person's own count of the line was sent back: someone else should count it again, but
 * they may when nobody else can.
 */
export function ownRecount(
  line: Pick<OpnameSheetLine, 'recount' | 'recountFrom'>,
  userId: string,
): boolean {
  return line.recount && line.recountFrom === userId;
}

/** The part after `itemId` in `lines`, or null at the end. */
export function nextLine(
  lines: readonly OpnameSheetLine[],
  itemId: string,
): OpnameSheetLine | null {
  const at = lines.findIndex((line) => line.itemId === itemId);
  return lines[at + 1] ?? null;
}

// ── review ─────────────────────────────────────────────────────────────────────────────────────

export const REVIEW_FILTERS = ['differs', 'uncounted', 'changed', 'all'] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];

export function reviewLinesShown(
  lines: readonly OpnameReviewLine[],
  filter: ReviewFilter,
): readonly OpnameReviewLine[] {
  if (filter === 'differs') {
    return lines.filter((line) => line.difference !== null && line.difference !== 0);
  }
  if (filter === 'changed') {
    return lines.filter(
      (line) => line.movedWhileCounted !== 0 || line.recountPending || line.sameCounter,
    );
  }
  if (filter === 'all') return lines;
  // A part once, as the opname counts it: by its stock, or by its Rusak pieces when it has no stock.
  // Rusak pieces nobody counted of a part whose stock is counted leave it a counted part.
  const byStock = new Set(
    lines.filter((line) => line.place === 'stock').map((line) => line.itemId),
  );
  return lines.filter(
    (line) => line.counted === null && (line.place === 'stock' || !byStock.has(line.itemId)),
  );
}

export function reviewFilterCount(
  lines: readonly OpnameReviewLine[],
  filter: ReviewFilter,
): number {
  return reviewLinesShown(lines, filter).length;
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
 * Lines whose part may be sent back to be counted. While it is counted: the counted ones not already
 * waiting for a recount, and a paper sheet's line that changed. Once counting ended every line may
 * be: sending one back opens the counting again, for a part nobody counted too.
 */
export function recountable(
  lines: readonly OpnameReviewLine[],
  stage: OpnameStage,
): readonly OpnameReviewLine[] {
  if (stage === 'submitted') return lines;
  if (stage !== 'counting') return [];
  const waiting = new Set(
    lines
      .filter((line) => line.recountPending && line.movedWhileCounted === 0)
      .map((line) => line.itemId),
  );
  return lines.filter((line) => line.counted !== null && !waiting.has(line.itemId));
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

/** "Difoto oleh Rina, 27 Des 14.05": who took a filled sheet's photo, and when. */
export function sheetPhotoText(photo: Pick<OpnameSheetPhoto, 'takenAt' | 'takenByName'>): string {
  return ti('inventory.opname.detail.sheetPhotoBy', {
    name: photo.takenByName ?? '',
    date: formatDayTimeInText(photo.takenAt),
  });
}
