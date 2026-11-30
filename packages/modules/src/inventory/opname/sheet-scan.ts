// Putting what AI read off photos of a filled count sheet on the opname's parts (docs/ai.md). The
// model only copies each row's printed number, its part name and the boxes; which part a row is, is
// decided here: the part the sheet numbers so, checked against the printed name with the search's
// fuzzy match, or, when the numbering has moved since printing, the part the name best fits. Nothing
// is saved from it: the person checks the counts, and a row that cannot be trusted is left for them
// to count again.
import { compileQuery, MIN_SCORE, scoreDocument } from '@bolusi/core';
import type { ReadCountSheetRes } from '@bolusi/schemas';

import type { CategoryRow } from '../queries.js';
import type { OpnameSheetLine } from './queries.js';
import { countBlocked, sheetGroups } from './view.js';

/** A name that fits a part this well is that part even when the row number says another. */
const SURE_NAME = 0.75;

/**
 * Why a row read is not put on its part as it is:
 * - `unclear`: the model could not read a box clearly.
 * - `repeated`: its row number was read twice on one photo, so which row it is, is a guess.
 * - `noPart`: neither its number nor its name is a part on this sheet.
 * - `twice`: two rows put different counts on one part.
 * - `blocked`: the part is waiting for someone else's recount.
 */
export type SheetScanIssue = 'unclear' | 'repeated' | 'noPart' | 'twice' | 'blocked';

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
 * are what the sheet lists, the same rows `opnameSheetDocument` printed and numbered.
 */
export function matchSheetScan(
  opname: { readonly opnameNumber: string },
  lines: readonly OpnameSheetLine[],
  categories: readonly Pick<CategoryRow, 'id' | 'name'>[],
  pages: readonly ReadCountSheetRes[],
  userId: string,
): SheetScan {
  const numbered = sheetGroups(lines, categories).flatMap((group) => group.lines);
  const queries = new Map<string, ReturnType<typeof compileQuery>>();
  const queryOf = (text: string) => {
    if (!queries.has(text)) queries.set(text, compileQuery(text));
    return queries.get(text) ?? null;
  };
  const fit = (printed: string, part: OpnameSheetLine): number => {
    const a = queryOf(printed);
    const b = queryOf(part.name);
    return Math.max(
      a === null ? 0 : scoreDocument(a, documentOf(part.name)),
      b === null ? 0 : scoreDocument(b, documentOf(printed)),
    );
  };
  const partFor = (
    row: number,
    printed: string,
  ): { line: OpnameSheetLine; moved: boolean } | null => {
    const at = numbered[row - 1];
    // A name the model could not copy leaves the number to decide.
    if (at !== undefined && (printed.trim() === '' || fit(printed, at) >= MIN_SCORE)) {
      return { line: at, moved: false };
    }
    let best: { line: OpnameSheetLine; score: number } | null = null;
    for (const line of numbered) {
      const score = fit(printed, line);
      if (score >= SURE_NAME && (best === null || score > best.score)) best = { line, score };
    }
    return best === null ? null : { line: best.line, moved: true };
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
          : countBlocked(part.line, userId)
            ? 'blocked'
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

  // One part on two rows: the same counts are one page taken twice and kept once; different counts
  // are a question for the person.
  const byPart = new Map<string, SheetScanRow[]>();
  for (const row of read) {
    if (row.itemId === null || row.issue === 'repeated') continue;
    byPart.set(row.itemId, [...(byPart.get(row.itemId) ?? []), row]);
  }
  const dropped = new Set<string>();
  const twice = new Set<string>();
  for (const rows of byPart.values()) {
    if (rows.length < 2) continue;
    const same = rows.every((r) => r.count === rows[0]!.count && r.damaged === rows[0]!.damaged);
    if (same) for (const r of rows.slice(1)) dropped.add(r.key);
    else for (const r of rows) twice.add(r.key);
  }
  return {
    rows: read
      .filter((row) => !dropped.has(row.key))
      .map((row) => (twice.has(row.key) && row.issue === null ? { ...row, issue: 'twice' } : row)),
    otherSheets,
  };
}

function documentOf(text: string) {
  return { id: '', text: [text], rank: 0 };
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

/**
 * The counts a save sends: each row on a part with a number, read clearly or typed by the person.
 * A row with an issue the person did not settle is left out and counted again.
 */
export function sheetScanCounts(
  scan: SheetScan,
  edits: ReadonlyMap<string, SheetScanEdit>,
): { readonly itemId: string; readonly counted: number; readonly rusak: boolean }[] {
  const counts: { itemId: string; counted: number; rusak: boolean }[] = [];
  const seen = new Set<string>();
  for (const row of scan.rows) {
    if (row.itemId === null || row.issue === 'blocked' || row.issue === 'repeated') continue;
    const edit = edits.get(row.key);
    if (row.issue !== null && edit === undefined) continue;
    const count = edit === undefined ? row.count : edit.count;
    const damaged = edit === undefined ? row.damaged : edit.damaged;
    if (count !== null && !seen.has(`${row.itemId}:false`)) {
      seen.add(`${row.itemId}:false`);
      counts.push({ itemId: row.itemId, counted: count, rusak: false });
    }
    if (damaged !== null && !seen.has(`${row.itemId}:true`)) {
      seen.add(`${row.itemId}:true`);
      counts.push({ itemId: row.itemId, counted: damaged, rusak: true });
    }
  }
  return counts;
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
