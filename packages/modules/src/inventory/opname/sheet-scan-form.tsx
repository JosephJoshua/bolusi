// "Isi dari foto" on a printed count sheet being typed in, for the phone and the PC (docs/ai.md):
// each photo of the filled sheet is read by the server, its rows are put on the opname's parts
// (`sheet-scan.ts`), and the person checks them beside the photo before one save. A row read
// unclearly, or one that cannot be put on a part, is not saved: it is left for the person to type
// from the paper or to count again. Nothing is saved until the person saves.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import { useMemo, useState } from 'react';

import {
  useActionRunner,
  useCapture,
  usePaperPages,
  type ActionRunner,
  type PaperPage,
} from '../../screen-kit/index.js';
import { ti } from '../i18n.js';
import type { CategoryRow } from '../queries.js';
import { useInventoryRuntime } from '../runtime.js';
import { MAX_COUNTS_PER_SAVE } from './commands.js';
import type { OpnameRow, OpnameSheetLine, OpnameSheetPrintRow } from './queries.js';
import {
  matchSheetScan,
  sheetScanCounts,
  type SheetScan,
  type SheetScanEdit,
  type SheetScanRow,
} from './sheet-scan.js';
import type { ReadCountSheetRes } from '@bolusi/schemas';
import { linesPrinted, parseCount } from './view.js';

/** One row read, as the review draws it. */
export interface SheetScanRowView extends SheetScanRow {
  /** From 1, in the order the review lists them. */
  readonly number: number;
  /** What the boxes hold now: the person's typing over what was read. */
  readonly countText: string;
  readonly damagedText: string;
  /** The person typed over what was read. */
  readonly edited: boolean;
  /** Saved when the person saves: on a part, with a number, and nothing in doubt left. */
  readonly saves: boolean;
  /** The person can settle it by typing what the paper says. */
  readonly editable: boolean;
}

export interface SheetScanSummary {
  readonly rows: number;
  /** Rows a save sends. */
  readonly saved: number;
  /** Counts a save sends, stock and Rusak apart. */
  readonly counts: number;
  /** Rows not saved: to type from the paper or count again. */
  readonly left: number;
  /** Photos of another opname's sheet. */
  readonly otherSheets: number;
}

export interface SheetScanForm {
  readonly runner: ActionRunner;
  readonly pages: readonly (PaperPage<ReadCountSheetRes> & { readonly number: number })[];
  /** Still reading a page. */
  readonly reading: boolean;
  readonly rows: readonly SheetScanRowView[];
  readonly summary: SheetScanSummary;
  /** Photograph a page of the sheet and read it. */
  readonly take: () => void;
  readonly again: () => void;
  readonly remove: (mediaId: string) => void;
  /** The person looked at a marked row on the photo and it says what was read. */
  readonly confirm: (key: string) => void;
  /** Type what the paper says over a row's box. */
  readonly edit: (key: string, box: 'count' | 'damaged', text: string) => void;
  /** Save every row that saves, as counts on the sheet being typed in. */
  readonly save: () => void;
  readonly dirty: boolean;
}

/** Whether this person on this device can fill a sheet from a photo. */
export function useSheetScanOffered(): boolean {
  const runtime = useInventoryRuntime();
  return (
    runtime.capturePhoto !== undefined &&
    runtime.readCountSheet !== undefined &&
    runtime.hasPermission(PLATFORM_PERMISSION.aiScan)
  );
}

export function useSheetScanForm(
  opname: Pick<OpnameRow, 'id' | 'opnameNumber'>,
  lines: readonly OpnameSheetLine[],
  categories: readonly Pick<CategoryRow, 'id' | 'name'>[],
  sheet: Pick<OpnameSheetPrintRow, 'sheetId' | 'printedAt'>,
  onDone: (saved: SheetScanSummary) => void,
): SheetScanForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const { capture } = useCapture(runner);
  const paper = usePaperPages(
    runtime.readCountSheet,
    (result) => result.reading.lines.length === 0,
  );
  const [edits, setEdits] = useState<ReadonlyMap<string, SheetScanEdit>>(new Map());

  const read = paper.pages.map(
    (page) => page.result ?? { reading: { reference: null, lines: [] }, repeatedRows: [] },
  );
  const readKey = paper.pages.map((page) => `${page.mediaId}:${page.stage}`).join(',');
  const scan: SheetScan = useMemo(
    () =>
      matchSheetScan(
        opname,
        linesPrinted(lines, sheet.printedAt),
        categories,
        read,
        runtime.userId,
      ),
    // `read` follows `readKey`: a new reading, not a new array, matches again.
    [opname, lines, sheet.printedAt, categories, readKey, runtime.userId],
  );
  const counts = sheetScanCounts(scan, edits);
  const saving = new Set(counts.map((count) => count.itemId));

  const rows: SheetScanRowView[] = scan.rows.map((row, index) => {
    const edit = edits.get(row.key);
    const count = edit === undefined ? row.count : edit.count;
    const damaged = edit === undefined ? row.damaged : edit.damaged;
    const editable = row.itemId !== null && row.issue !== 'blocked' && row.issue !== 'repeated';
    return {
      ...row,
      number: index + 1,
      countText: count === null ? '' : String(count),
      damagedText: damaged === null ? '' : String(damaged),
      edited: edit !== undefined,
      editable,
      saves:
        editable &&
        (row.issue === null || edit !== undefined) &&
        (count !== null || damaged !== null) &&
        row.itemId !== null &&
        saving.has(row.itemId),
    };
  });
  const summary: SheetScanSummary = {
    rows: rows.length,
    saved: rows.filter((row) => row.saves).length,
    counts: counts.length,
    left: rows.filter((row) => !row.saves).length,
    otherSheets: scan.otherSheets.length,
  };

  const take = (): void => {
    const camera = runtime.capturePhoto;
    if (camera === undefined) return;
    void capture(() => camera({ title: ti('inventory.opname.scan.camera') })).then((captured) => {
      if (captured === undefined || captured === null) return;
      paper.add(captured.mediaRef.mediaId, { kind: 'signed', ...captured.mediaRef });
    });
  };

  const edit = (key: string, box: 'count' | 'damaged', text: string): void => {
    const row = scan.rows.find((one) => one.key === key);
    const typed = parseCount(text);
    // Anything but a count (a scanned code) leaves the box as it was.
    if (row === undefined || typed === 'invalid') return;
    setEdits((now) => {
      const before = now.get(key) ?? { count: row.count, damaged: row.damaged };
      const next = new Map(now);
      next.set(key, { ...before, [box]: typed });
      return next;
    });
  };

  const confirm = (key: string): void => {
    const row = scan.rows.find((one) => one.key === key);
    if (row === undefined) return;
    setEdits((now) =>
      new Map(now).set(key, now.get(key) ?? { count: row.count, damaged: row.damaged }),
    );
  };

  const save = (): void => {
    if (counts.length === 0) return;
    void runner
      .run(async () => {
        for (let at = 0; at < counts.length; at += MAX_COUNTS_PER_SAVE) {
          await runtime.run('countOpname', {
            opnameId: opname.id,
            sheetId: sheet.sheetId,
            counts: counts.slice(at, at + MAX_COUNTS_PER_SAVE),
          });
        }
        return true;
      })
      .then((saved) => {
        if (saved === true) onDone(summary);
      });
  };

  return {
    runner,
    pages: paper.pages.map((page, index) => ({ ...page, number: index + 1 })),
    reading: paper.pages.some((page) => page.stage === 'reading'),
    rows,
    summary,
    take,
    again: paper.again,
    remove: paper.remove,
    confirm,
    edit,
    save,
    dirty: paper.pages.length > 0,
  };
}

/** Why a row is not saved as read, in the review's words; null for a row that saves as read. */
export function sheetScanIssueText(row: SheetScanRowView): string | null {
  if (row.issue === null) {
    return row.moved
      ? ti('inventory.opname.scan.issue.moved', { row: row.row, name: row.readName })
      : null;
  }
  if (row.edited && row.saves) return null;
  return ti(`inventory.opname.scan.issue.${row.issue}`);
}

/** What the review says of the photos: still reading, or what stopped a page. */
export function sheetScanStatus(
  pages: readonly Pick<PaperPage<unknown>, 'stage'>[],
  summary: SheetScanSummary,
): { readonly text: string | null; readonly problem: boolean; readonly again: boolean } {
  const has = (stage: PaperPage<unknown>['stage']) => pages.some((page) => page.stage === stage);
  if (has('reading'))
    return { text: ti('inventory.opname.scan.reading'), problem: false, again: false };
  if (has('denied'))
    return { text: ti('inventory.opname.scan.denied'), problem: true, again: false };
  if (has('budget'))
    return { text: ti('inventory.opname.scan.budget'), problem: true, again: false };
  if (has('later')) return { text: ti('inventory.opname.scan.later'), problem: true, again: true };
  if (has('unavailable')) {
    return { text: ti('inventory.opname.scan.unavailable'), problem: true, again: true };
  }
  if (summary.otherSheets > 0) {
    return { text: ti('inventory.opname.scan.otherSheet'), problem: true, again: false };
  }
  if (has('empty')) return { text: ti('inventory.opname.scan.empty'), problem: true, again: false };
  return { text: null, problem: false, again: false };
}
