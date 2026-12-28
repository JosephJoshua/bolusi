// "Isi dari foto" on a printed count sheet being typed in, for the phone and the PC (docs/ai.md):
// each photo of the filled sheet is read by the server, its rows are put on the opname's parts
// (`sheet-scan.ts`), and the person checks them beside the photo before one save. A row read
// unclearly, or one that cannot be put on a part, is not saved: it is left for the person to type
// from the paper or to count again. Nothing is saved until the person saves.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import { useMemo, useRef, useState } from 'react';

import {
  poorPhoto,
  useActionRunner,
  useCapture,
  usePaperPages,
  type ActionRunner,
  type PaperPage,
} from '../../screen-kit/index.js';
import { ti } from '../i18n.js';
import type { CategoryRow } from '../queries.js';
import { useInventoryRuntime } from '../runtime.js';
import { MAX_COUNTS_PER_SAVE, MAX_SHEET_PHOTOS } from './commands.js';
import type { OpnameRow, OpnameSheetLine, OpnameSheetPrintRow } from './queries.js';
import {
  matchSheetScan,
  sheetScanCounts,
  type SheetScan,
  type SheetScanEdit,
  type SheetScanRow,
} from './sheet-scan.js';
import type { MediaRef, ReadCountSheetRes } from '@bolusi/schemas';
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
  /** Both boxes are empty now, though something was read or typed: nothing of the row is saved. */
  readonly skipped: boolean;
  /** Left out on purpose with "Lewati baris ini": neither to look at nor still to save. */
  readonly leftOut: boolean;
  /** Its counts are what a save sends. */
  readonly saves: boolean;
  /** The person can settle it by typing what the paper says. */
  readonly editable: boolean;
  /** Not saved and not left out: the person still has to look at it. */
  readonly check: boolean;
  /**
   * Among the rows to look at. A row settled while a count is being typed keeps its place and its
   * boxes until the person goes on to another row or says it is done, so no digit is cut off.
   */
  readonly listed: boolean;
  /** Its boxes and its strip of the photo are open. */
  readonly open: boolean;
  /** Settled while its boxes are still open. */
  readonly settled: boolean;
}

export interface SheetScanSummary {
  readonly rows: number;
  /** Rows a save sends. */
  readonly saved: number;
  /** Counts a save sends, stock and Rusak apart. */
  readonly counts: number;
  /** Rows neither saved nor left out on purpose: to type from the paper or count again. */
  readonly left: number;
  /** Photos of another opname's sheet. */
  readonly otherSheets: number;
}

export interface SheetScanForm {
  readonly runner: ActionRunner;
  readonly pages: readonly (PaperPage<ReadCountSheetRes> & {
    readonly number: number;
    /** Its photo was too poor to read any row surely. */
    readonly poor: boolean;
  })[];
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
  /** Leave a row out: another row says what its part comes to. */
  readonly skip: (key: string) => void;
  /** Type what the paper says over a row's box. */
  readonly edit: (key: string, box: 'count' | 'damaged', text: string) => void;
  /** The person is in a row's box: it stays open, and the row typed in before closes. */
  readonly enter: (key: string) => void;
  /** The person is done typing. */
  readonly leave: () => void;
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
  const photos = useRef(new Map<string, MediaRef>());
  const [edits, setEdits] = useState<
    ReadonlyMap<string, SheetScanEdit & { readonly leftOut?: boolean }>
  >(new Map());
  // The row being typed in, and the rows that were not saved when its typing began: what is typed
  // can settle any of them (two rows of one part agree), and none may close or move meanwhile.
  const [typing, setTyping] = useState<{
    readonly key: string;
    readonly held: ReadonlySet<string>;
  } | null>(null);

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
        sheet.printedAt,
      ),
    // `read` follows `readKey`: a new reading, not a new array, matches again.
    [opname, lines, sheet.printedAt, categories, readKey],
  );
  const { counts, saved, differ } = sheetScanCounts(scan, edits);

  const rows: SheetScanRowView[] = scan.rows.map((row, index) => {
    const edit = edits.get(row.key);
    const count = edit === undefined ? row.count : edit.count;
    const damaged = edit === undefined ? row.damaged : edit.damaged;
    const editable = row.itemId !== null && row.issue !== 'blocked' && row.issue !== 'repeated';
    const saves = saved.has(row.key);
    const leftOut = edit?.leftOut === true;
    const check = !saves && !leftOut;
    const held = typing?.held.has(row.key) === true;
    return {
      ...row,
      issue: differ.has(row.key) ? 'twice' : row.issue === 'twice' ? null : row.issue,
      number: index + 1,
      countText: count === null ? '' : String(count),
      damagedText: damaged === null ? '' : String(damaged),
      edited: edit !== undefined,
      editable,
      skipped: editable && edit !== undefined && count === null && damaged === null,
      leftOut,
      saves,
      check,
      listed: check || (held && !leftOut),
      open: editable && (!saves || held),
      settled: editable && saves && held,
    };
  });
  const summary: SheetScanSummary = {
    rows: rows.length,
    saved: rows.filter((row) => row.saves).length,
    counts: counts.length,
    left: rows.filter((row) => row.check).length,
    otherSheets: scan.otherSheets.length,
  };

  const take = (): void => {
    const camera = runtime.capturePhoto;
    if (camera === undefined) return;
    void capture(() => camera({ title: ti('inventory.opname.scan.camera') })).then((captured) => {
      if (captured === undefined || captured === null) return;
      photos.current.set(captured.mediaRef.mediaId, captured.mediaRef);
      paper.add(captured.mediaRef.mediaId, { kind: 'signed', ...captured.mediaRef });
    });
  };

  const enter = (key: string): void => {
    if (typing?.key === key) return;
    setTyping({
      key,
      held: new Set(rows.filter((row) => !row.saves).map((row) => row.key)),
    });
  };
  const leave = (): void => setTyping(null);

  const edit = (key: string, box: 'count' | 'damaged', text: string): void => {
    const row = scan.rows.find((one) => one.key === key);
    const typed = parseCount(text);
    // Anything but a count (a scanned code) leaves the box as it was.
    if (row === undefined || typed === 'invalid') return;
    enter(key);
    setEdits((now) => {
      const { count, damaged } = now.get(key) ?? row;
      return new Map(now).set(key, { count, damaged, [box]: typed });
    });
  };

  const confirm = (key: string): void => {
    const row = scan.rows.find((one) => one.key === key);
    if (row === undefined) return;
    leave();
    setEdits((now) =>
      new Map(now).set(key, now.get(key) ?? { count: row.count, damaged: row.damaged }),
    );
  };

  const skip = (key: string): void => {
    leave();
    setEdits((now) => new Map(now).set(key, { count: null, damaged: null, leftOut: true }));
  };

  const save = (): void => {
    if (counts.length === 0) return;
    // The pages rows were read from; one of another sheet, or that says nothing, is not kept.
    const kept = paper.pages
      .filter((_, at) => scan.rows.some((row) => row.page === at))
      .flatMap((page) => photos.current.get(page.mediaId) ?? [])
      .slice(0, MAX_SHEET_PHOTOS);
    void runner
      .run(async () => {
        for (let at = 0; at < counts.length; at += MAX_COUNTS_PER_SAVE) {
          await runtime.run('countOpname', {
            opnameId: opname.id,
            sheetId: sheet.sheetId,
            counts: counts.slice(at, at + MAX_COUNTS_PER_SAVE),
            photos: at === 0 ? kept : [],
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
    pages: paper.pages.map((page, index) => ({
      ...page,
      number: index + 1,
      poor: poorPhoto(page.result?.reading.lines ?? []),
    })),
    reading: paper.pages.some((page) => page.stage === 'reading'),
    rows,
    summary,
    take,
    again: paper.again,
    remove: paper.remove,
    confirm,
    skip,
    edit,
    enter,
    leave,
    save,
    dirty: paper.pages.length > 0,
  };
}

/** Why a row is not saved as read, in the review's words; null for a row that saves as read. */
export function sheetScanIssueText(row: SheetScanRowView): string | null {
  if (row.skipped) return ti('inventory.opname.scan.issue.skipped');
  if (row.settled) return ti('inventory.opname.scan.settled');
  if (row.issue === null) {
    return row.moved
      ? ti('inventory.opname.scan.issue.moved', { row: row.row, name: row.readName })
      : null;
  }
  if (row.edited && row.saves) return null;
  if (row.issue === 'name') {
    return row.readName.trim() === ''
      ? ti('inventory.opname.scan.issue.noName')
      : ti('inventory.opname.scan.issue.name', { name: row.readName });
  }
  return ti(`inventory.opname.scan.issue.${row.issue}`);
}

/**
 * The one step offered on a marked row the person can settle: it is right (its part, or its
 * numbers), or, where rows say different counts of one part, leave it out; on a row settled by
 * typing, that the typing is done. Null when there is none.
 */
export function sheetScanStep(
  row: SheetScanRowView,
  form: Pick<SheetScanForm, 'confirm' | 'skip' | 'leave'>,
): {
  readonly kind: 'confirm' | 'skip' | 'done';
  readonly label: string;
  readonly run: () => void;
} | null {
  if (row.settled) {
    return { kind: 'done', label: ti('inventory.opname.scan.typed'), run: form.leave };
  }
  if (row.saves || !row.editable || row.skipped) return null;
  if (row.issue === 'twice') {
    return {
      kind: 'skip',
      label: ti('inventory.opname.scan.skip'),
      run: () => form.skip(row.key),
    };
  }
  return {
    kind: 'confirm',
    label: ti(
      row.issue === 'name' ? 'inventory.opname.scan.confirmPart' : 'inventory.opname.scan.confirm',
    ),
    run: () => form.confirm(row.key),
  };
}

/** What the review says of the photos: still reading, or what stopped a page. */
export function sheetScanStatus(
  pages: readonly (Pick<PaperPage<unknown>, 'stage'> & { readonly poor?: boolean })[],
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
  if (pages.some((page) => page.poor === true)) {
    return { text: ti('inventory.opname.scan.poor'), problem: true, again: false };
  }
  return { text: null, problem: false, again: false };
}
