// Putting what AI read off photos of a filled count sheet on the opname's parts (docs/ai.md). The
// model only copies each row's printed number, its part name and the boxes; which part a row is, is
// decided here by the printed name, not the number alone: parts added, archived or renamed since the
// sheet was printed move every number after them. A name written exactly is that part; one read a
// little differently has to be plainly one part (core search/goods.ts) or a person says so. Nothing
// is saved from it: the person checks the counts, and a row that cannot be trusted is left for them
// to count again.
import { goodsRanker, likeliestGoods } from '@bolusi/core';
import type { ReadCountSheetRes } from '@bolusi/schemas';

import type { CategoryRow } from '../queries.js';
import type { OpnameSheetLine } from './queries.js';
import { sheetCovers } from './state.js';
import { sheetGroups } from './view.js';

/**
 * Why a row read is not put on its part as it is:
 * - `unclear`: the model could not read a box clearly.
 * - `name`: its name could not be read, or is not plainly the part it is put on.
 * - `repeated`: its row number was read twice on one photo, so which row it is, is a guess.
 * - `noPart`: neither its number nor its name is a part on this sheet.
 * - `twice`: two rows put different counts on one part.
 * - `blocked`: the part waits to be counted again since this sheet was printed: on the shelf, never
 *   off the old sheet.
 */
export type SheetScanIssue = 'unclear' | 'name' | 'repeated' | 'noPart' | 'twice' | 'blocked';

export interface SheetScanRow {
  /** `page.index`, both from 0. */
  readonly key: string;
  /** The photo it was read from, from 0 in the order they were taken. */
  readonly page: number;
  /** The printed row number. */
  readonly row: number;
  /** The part name as printed on the row. */
  readonly readName: string;
  /** The part it belongs on; null when none. */
  readonly itemId: string | null;
  readonly partName: string | null;
  /** True when the row number now belongs to another part and the name decided. */
  readonly moved: boolean;
  readonly count: number | null;
  readonly damaged: number | null;
  /** What the sheet holds for the part already, to show what a save replaces. */
  readonly before: { readonly count: number | null; readonly damaged: number | null } | null;
  /** Where the row sits down its photo, 0 to 1; null when the model could not tell. */
  readonly top: number | null;
  readonly issue: SheetScanIssue | null;
}

export interface SheetScan {
  /** Every row read, in paper order (page by page, top to bottom). */
  readonly rows: readonly SheetScanRow[];
  /** Photos whose printed opname number is another opname's: none of their rows are taken. */
  readonly otherSheets: readonly number[];
}

/**
 * The rows read from one photo per sheet page, put on the opname's parts. `lines` and `categories`
 * are what the sheet lists, the same rows `opnameSheetDocument` printed and numbered at `printedAt`.
 */
export function matchSheetScan(
  opname: { readonly opnameNumber: string },
  lines: readonly OpnameSheetLine[],
  categories: readonly Pick<CategoryRow, 'id' | 'name'>[],
  pages: readonly ReadCountSheetRes[],
  printedAt: number,
): SheetScan {
  const numbered = sheetGroups(lines, categories).flatMap((group) => group.lines);
  const named = new Map<string, OpnameSheetLine[]>();
  for (const line of numbered) {
    const name = foldName(line.name);
    named.set(name, [...(named.get(name) ?? []), line]);
  }
  const byId = new Map(numbered.map((line) => [line.itemId, line]));
  const rank = goodsRanker(numbered.map((line) => ({ id: line.itemId, name: line.name })));
  const partFor = (
    row: number,
    printed: string,
  ): { line: OpnameSheetLine; moved: boolean; sure: boolean } | null => {
    const at = numbered[row - 1];
    const on = (line: OpnameSheetLine, sure: boolean) => ({ line, moved: line !== at, sure });
    // A name the model could not copy leaves only the number, which may have moved.
    if (printed.trim() === '') return at === undefined ? null : on(at, false);
    const same = named.get(foldName(printed)) ?? [];
    if (at !== undefined && same.includes(at)) return on(at, true);
    if (same.length > 0) return on(same[0]!, same.length === 1);
    const ranked = rank(printed);
    const best = likeliestGoods(ranked);
    if (best === null) return null;
    if (best.sure) return on(byId.get(best.id)!, true);
    // Several may be it: the one the number says, when it is among them.
    const numberFits = at !== undefined && ranked.some((one) => one.id === at.itemId);
    return on(numberFits ? at : byId.get(best.id)!, false);
  };

  const otherSheets: number[] = [];
  const read: SheetScanRow[] = [];
  pages.forEach((page, p) => {
    const reference = page.reading.reference?.trim() ?? '';
    if (reference !== '' && !sameNumber(reference, opname.opnameNumber)) {
      otherSheets.push(p);
      return;
    }
    const repeated = new Set(page.repeatedRows);
    page.reading.lines.forEach((line, index) => {
      const part = repeated.has(line.row) ? null : partFor(line.row, line.name);
      const issue: SheetScanIssue | null = repeated.has(line.row)
        ? 'repeated'
        : part === null
          ? 'noPart'
          : !coversLine(part.line, printedAt)
            ? 'blocked'
            : !part.sure
              ? 'name'
              : line.sure
                ? null
                : 'unclear';
      read.push({
        key: `${p}.${index}`,
        page: p,
        row: line.row,
        readName: line.name,
        itemId: part?.line.itemId ?? null,
        partName: part?.line.name ?? null,
        moved: part?.moved ?? false,
        count: line.count,
        damaged: line.damaged,
        before:
          part === null || (part.line.counted === null && part.line.countedRusak === null)
            ? null
            : { count: part.line.counted, damaged: part.line.countedRusak },
        top: line.top == null ? null : line.top / 1000,
        issue,
      });
    });
  });

  // One part on two rows read surely with the same counts is one page taken twice, kept once. Any
  // other second row is a question for the person: a guessed one may be another part's, so it stays
  // in view beside the sure one, and different counts mark them both.
  const byPart = new Map<string, SheetScanRow[]>();
  const dropped = new Set<string>();
  for (const row of read) {
    if (row.itemId === null || row.issue === 'repeated') continue;
    const had = byPart.get(row.itemId) ?? [];
    const again =
      row.issue === null && had.some((one) => one.issue === null && sameCounts(one, row));
    if (again) dropped.add(row.key);
    else byPart.set(row.itemId, [...had, row]);
  }
  const twice = new Set<string>();
  for (const rows of byPart.values()) {
    if (rows.every((row) => sameCounts(row, rows[0]!))) continue;
    for (const row of rows) twice.add(row.key);
  }
  return {
    rows: read
      .filter((row) => !dropped.has(row.key))
      .map((row) => (twice.has(row.key) && row.issue === null ? { ...row, issue: 'twice' } : row)),
    otherSheets,
  };
}

/** Whether a sheet printed at `printedAt` may give this part's counts: not once it was sent back. */
function coversLine(line: OpnameSheetLine, printedAt: number): boolean {
  return sheetCovers(printedAt, line.awaits.stock) && sheetCovers(printedAt, line.awaits.rusak);
}

const sameCounts = (a: SheetScanEdit, b: SheetScanEdit): boolean =>
  a.count === b.count && a.damaged === b.damaged;

/** A part name as printed, however the model spaced or cased it. */
function foldName(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** An opname number as printed, however the model spaced or cased it. */
function sameNumber(read: string, number: string): boolean {
  const fold = (text: string) => text.toUpperCase().replace(/[^0-9A-Z]/g, '');
  return fold(read) === fold(number);
}

/** A row's counts as the person settled them: what they typed over what was read. */
export interface SheetScanEdit {
  readonly count: number | null;
  readonly damaged: number | null;
}

/** The counts a save sends, and what it does with each row. */
export interface SheetScanSave {
  readonly counts: readonly {
    readonly itemId: string;
    readonly counted: number;
    readonly rusak: boolean;
  }[];
  /** The rows whose counts are sent, by key. */
  readonly saved: ReadonlySet<string>;
  /** The rows held back because another row says other counts of their part, by key. */
  readonly differ: ReadonlySet<string>;
}

/**
 * What a save sends: each row on a part with a number, read clearly or settled by the person. A row
 * with an issue the person did not settle is not sent, to count again. Rows that say different
 * counts of one part are none of them sent until all but one are left out (both boxes emptied); a
 * guess nobody settled holds back only a row nobody settled either.
 */
export function sheetScanCounts(
  scan: SheetScan,
  edits: ReadonlyMap<string, SheetScanEdit>,
): SheetScanSave {
  const rows = scan.rows.flatMap((row) => {
    if (row.itemId === null || row.issue === 'blocked' || row.issue === 'repeated') return [];
    const edit = edits.get(row.key);
    // Both boxes emptied by the person: this row is left out.
    if (edit !== undefined && edit.count === null && edit.damaged === null) return [];
    const settled = edit !== undefined;
    return [
      {
        key: row.key,
        itemId: row.itemId,
        count: settled ? edit.count : row.count,
        damaged: settled ? edit.damaged : row.damaged,
        settled,
        stands: settled || row.issue === null || row.issue === 'twice',
      },
    ];
  });
  const counts: { itemId: string; counted: number; rusak: boolean }[] = [];
  const saved = new Set<string>();
  const differ = new Set<string>();
  const sent = new Set<string>();
  for (const row of rows) {
    if (!row.stands) continue;
    const rivals = rows.filter(
      (one) => one.itemId === row.itemId && (one.stands || !row.settled) && !sameCounts(one, row),
    );
    if (rivals.length > 0) {
      differ.add(row.key);
      continue;
    }
    if (row.count === null && row.damaged === null) continue;
    saved.add(row.key);
    if (sent.has(row.itemId)) continue;
    sent.add(row.itemId);
    if (row.count !== null) counts.push({ itemId: row.itemId, counted: row.count, rusak: false });
    if (row.damaged !== null) {
      counts.push({ itemId: row.itemId, counted: row.damaged, rusak: true });
    }
  }
  return { counts, saved, differ };
}

/**
 * What asking the server to read a count-sheet photo came to. `notYet` is a photo the server does
 * not have yet (still on this device, or no connection): ask again later.
 */
export type CountSheetReadOutcome =
  | { readonly kind: 'read'; readonly result: ReadCountSheetRes }
  | { readonly kind: 'notYet' }
  | { readonly kind: 'budget' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'denied' };
