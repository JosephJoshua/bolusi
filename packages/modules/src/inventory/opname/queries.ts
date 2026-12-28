// The stock opname queries. Counting screens read `opnameSheet`, which never says what the store
// should have: counting is blind. Only those who run opnames read `opnameReview`, with each part's
// difference, and its value only for whoever may see costs. Both read through state.ts, the same
// fold the rules judge by.
import { sql } from 'kysely';
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';
import type { MediaRefMime, ThumbnailRef } from '@bolusi/schemas';

import { deviceCode } from '../../shared/device-code.js';
import { userNames } from '../../shared/user-names.js';
import {
  INVENTORY_OP,
  INVENTORY_PERMISSION,
  OPNAME_USE_KIND,
  type OpnameStage,
  type StockPlace,
} from '../constants.js';
import type { InventoryDatabase } from '../schema.js';
import { loadTransferStates } from '../transfers/state.js';
import { highestRefusedCounter } from '../../shared/refused-numbers.js';
import {
  adjustmentOf,
  averageCosts,
  latestCounts,
  loadOpnameHead,
  lossValue,
  unpricedLoss,
  opnameCounts,
  opnameLines,
  opnameRecounts,
  openOpnameIn,
  awaitedRecounts,
  inScope,
  listedItems,
  sheetCountMovements,
  scopeItems,
  storeMovements,
  toHead,
  uncountedAtOf,
  type AwaitedCount,
  type OpnameCount,
  type OpnameHead,
  type OpnameLine,
  type OpnameRecount,
  type ScopeItem,
  type StoreMovement,
} from './state.js';

type Qctx = QueryContext<InventoryDatabase>;

function storeOf(qctx: Qctx): string {
  return qctx.storeId ?? '';
}

async function headHere(qctx: Qctx, opnameId: string): Promise<OpnameHead | undefined> {
  const head = await loadOpnameHead(qctx.db, qctx.tenantId, opnameId);
  return head?.storeId === storeOf(qctx) ? head : undefined;
}

export interface OpnameRow extends OpnameHead {
  readonly startedByName: string | null;
  readonly closedByName: string | null;
  /** Parts in scope. */
  readonly partCount: number;
  /** Parts counted at least once. */
  readonly countedCount: number;
  /** Parts waiting for a recount. */
  readonly recountCount: number;
  /** Everyone who counted. */
  readonly counters: readonly { readonly userId: string; readonly name: string | null }[];
  /** Approved, the stock changes it names that have not arrived: "belum diterapkan". */
  readonly unapplied: number;
}

/** Each part and place an approved opname has changed so far. */
async function adjustedLines(
  qctx: Qctx,
  head: OpnameHead,
): Promise<{ readonly itemId: string; readonly place: string }[]> {
  if (head.stage !== 'approved') return [];
  return qctx.db
    .selectFrom('inventoryMovements')
    .select(['itemId', 'place'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', head.storeId)
    .where('useKind', '=', OPNAME_USE_KIND)
    .where('useId', '=', head.id)
    .execute();
}

/** Every part this store's opnames may list, and its moves of the archived ones: one read a query. */
interface Shelf {
  readonly items: readonly ScopeItem[];
  readonly archivedMoves: ReadonlyMap<string, readonly StoreMovement[]>;
}

async function shelfOf(qctx: Qctx): Promise<Shelf> {
  const items = await scopeItems(qctx.db, qctx.tenantId, null);
  const archived = items.filter((item) => item.archived).map((item) => item.id);
  return {
    items,
    archivedMoves: await storeMovements(
      qctx.db,
      { tenantId: qctx.tenantId, storeId: storeOf(qctx) },
      archived,
    ),
  };
}

/** The parts an opname lists to count, `counted` its latest count of each part. */
function listedOf(
  head: OpnameHead,
  shelf: Shelf,
  counted: ReadonlyMap<string, OpnameCount>,
): ScopeItem[] {
  const items = shelf.items.filter((item) => inScope(head.categoryIds, item));
  return listedItems(items, head, counted, shelf.archivedMoves);
}

async function toRow(qctx: Qctx, head: OpnameHead, shelf: Shelf): Promise<OpnameRow> {
  const counts = await opnameCounts(qctx.db, qctx.tenantId, head.id);
  const byPart = latestCounts(counts, null);
  const recounts = await opnameRecounts(qctx.db, qctx.tenantId, head.id);
  const counterIds = [...new Set(counts.map((count) => count.userId))];
  const names = await userNames(qctx.db, [head.startedBy, head.closedBy, ...counterIds]);
  return {
    ...head,
    startedByName: names.get(head.startedBy) ?? null,
    closedByName: head.closedBy === null ? null : (names.get(head.closedBy) ?? null),
    partCount: listedOf(head, shelf, byPart).length,
    countedCount: latestCounts(counts, 'stock').size,
    recountCount: awaitedRecounts(
      recounts,
      counts,
      await sheetCountMovements(
        qctx.db,
        { tenantId: qctx.tenantId, storeId: head.storeId },
        counts,
      ),
    ).size,
    counters: counterIds.map((userId) => ({ userId, name: names.get(userId) ?? null })),
    unapplied:
      head.adjusted === null
        ? 0
        : Math.max(0, head.adjusted - (await adjustedLines(qctx, head)).length),
  };
}

// ── currentOpname ──────────────────────────────────────────────────────────────────────────────

export const currentOpnameInput = z.object({}).strict();

/** The store's open opname, if any, with its progress. */
export async function currentOpnameHandler(
  _input: z.output<typeof currentOpnameInput>,
  qctx: Qctx,
): Promise<QueryPage<OpnameRow>> {
  const head = await openOpnameIn(qctx.db, qctx.tenantId, storeOf(qctx));
  return {
    rows: head === undefined ? [] : [await toRow(qctx, head, await shelfOf(qctx))],
    nextCursor: null,
  };
}

export const currentOpnameQuery = {
  name: 'currentOpname',
  permission: INVENTORY_PERMISSION.read,
  input: currentOpnameInput,
  handler: currentOpnameHandler,
} as const;

// ── listOpnames ────────────────────────────────────────────────────────────────────────────────

export const OPNAMES_PAGE = 30;

export const listOpnamesInput = z.object({ cursor: z.string().nullable().default(null) }).strict();

/** This store's opnames, newest first. */
export async function listOpnamesHandler(
  input: z.output<typeof listOpnamesInput>,
  qctx: Qctx,
): Promise<QueryPage<OpnameRow>> {
  let query = qctx.db
    .selectFrom('inventoryOpnames')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeOf(qctx));
  if (input.cursor !== null) query = query.where('startedAt', '<', Number(input.cursor));
  const rows = await query
    .orderBy('startedAt', 'desc')
    .limit(OPNAMES_PAGE + 1)
    .execute();
  const page = rows.slice(0, OPNAMES_PAGE).map(toHead);
  const out: OpnameRow[] = [];
  const shelf = await shelfOf(qctx);
  for (const head of page) out.push(await toRow(qctx, head, shelf));
  return {
    rows: out,
    nextCursor: rows.length > OPNAMES_PAGE ? String(page[page.length - 1]!.startedAt) : null,
  };
}

export const listOpnamesQuery = {
  name: 'listOpnames',
  permission: INVENTORY_PERMISSION.read,
  input: listOpnamesInput,
  handler: listOpnamesHandler,
} as const;

// ── opnameSheet (blind) ────────────────────────────────────────────────────────────────────────

export interface OpnameSheetLine {
  readonly itemId: string;
  readonly name: string;
  readonly code: string | null;
  readonly barcode: string | null;
  readonly categoryId: string | null;
  readonly archived: boolean;
  /** When the part was added: one added after a paper sheet was printed is not on that sheet. */
  readonly createdAt: number;
  /** The latest count of its usable stock, or null while nobody counted it. */
  readonly counted: number | null;
  /** The latest count of its Rusak pieces, or null while nobody counted them. */
  readonly countedRusak: number | null;
  /** Who counted the part last, either place: best not who recounts it. */
  readonly countedBy: string | null;
  readonly countedByName: string | null;
  readonly countedAt: number | null;
  /** To be counted again, best by someone other than `recountFrom`. */
  readonly recount: boolean;
  /** Since when its stock, and its Rusak pieces, wait to be counted again; null when they do not. */
  readonly awaits: AwaitedCount;
  readonly recountFrom: string | null;
  /** Broken pieces of a Kiriman here that belong to neither store yet: not to be counted. */
  readonly undecided: number;
}

/** A part's line on the count sheet, from the opname's counts: blind, never what it should have. */
export function toSheetLine(
  item: ScopeItem,
  counts: {
    readonly stock: ReadonlyMap<string, OpnameCount>;
    readonly rusak: ReadonlyMap<string, OpnameCount>;
    readonly byPart: ReadonlyMap<string, OpnameCount>;
  },
  recounts: ReadonlyMap<string, OpnameRecount>,
  awaited: ReadonlyMap<string, AwaitedCount>,
  nameOf: (userId: string) => string | null,
  undecided = 0,
): OpnameSheetLine {
  const last = counts.byPart.get(item.id);
  const recount = awaited.has(item.id);
  return {
    itemId: item.id,
    name: item.name,
    code: item.code,
    barcode: item.barcode,
    categoryId: item.categoryId,
    archived: item.archived,
    createdAt: item.createdAt,
    counted: counts.stock.get(item.id)?.counted ?? null,
    countedRusak: counts.rusak.get(item.id)?.counted ?? null,
    countedBy: last?.userId ?? null,
    countedByName: last === undefined ? null : nameOf(last.userId),
    countedAt: counts.stock.get(item.id)?.countedAt ?? null,
    recount,
    awaits: awaited.get(item.id) ?? { stock: null, rusak: null },
    recountFrom: recount ? (recounts.get(item.id)?.fromUser ?? null) : null,
    undecided,
  };
}

/** Per part, pieces reported broken on Kiriman to this store that wait for the sender's decision. */
async function undecidedPieces(qctx: Qctx, storeId: string): Promise<ReadonlyMap<string, number>> {
  const reported = await qctx.db
    .selectFrom('inventoryTransferDamages as d')
    .innerJoin('inventoryTransfers as t', 't.id', 'd.transferId')
    .select('d.transferId')
    .distinct()
    .where('d.tenantId', '=', qctx.tenantId)
    .where('t.toStoreId', '=', storeId)
    .where('d.withdrawnAt', 'is', null)
    .execute();
  const pieces = new Map<string, number>();
  if (reported.length === 0) return pieces;
  const states = await loadTransferStates(
    qctx.db,
    qctx.tenantId,
    reported.map((row) => row.transferId),
  );
  for (const { lines } of states.values()) {
    for (const { itemId, broken } of lines) {
      if (broken > 0) pieces.set(itemId, (pieces.get(itemId) ?? 0) + broken);
    }
  }
  return pieces;
}

/** The sheet's counts by part: of its stock, of its Rusak pieces, and the last of either. */
export function sheetCounts(counts: readonly OpnameCount[]) {
  return {
    stock: latestCounts(counts, 'stock'),
    rusak: latestCounts(counts, 'rusak'),
    byPart: latestCounts(counts, null),
  };
}

export interface OpnameSheet {
  readonly opname: OpnameRow;
  /** By category order then name, as the paper sheet prints. */
  readonly lines: readonly OpnameSheetLine[];
}

export const opnameSheetInput = z.object({ opnameId: z.string().min(1) }).strict();

/** What to count and what has been counted, never what the store should have. */
export async function opnameSheetHandler(
  input: z.output<typeof opnameSheetInput>,
  qctx: Qctx,
): Promise<QueryPage<OpnameSheet>> {
  const head = await headHere(qctx, input.opnameId);
  if (head === undefined) return { rows: [], nextCursor: null };
  const shelf = await shelfOf(qctx);
  const all = await opnameCounts(qctx.db, qctx.tenantId, head.id);
  const counts = sheetCounts(all);
  const recounts = await opnameRecounts(qctx.db, qctx.tenantId, head.id);
  const awaited = awaitedRecounts(
    recounts,
    all,
    await sheetCountMovements(qctx.db, { tenantId: qctx.tenantId, storeId: head.storeId }, all),
  );
  const names = await userNames(
    qctx.db,
    [...counts.byPart.values()].map((count) => count.userId),
  );
  const categoryNames = new Map(
    (
      await qctx.db
        .selectFrom('inventoryCategories')
        .select(['id', 'name'])
        .where('tenantId', '=', qctx.tenantId)
        .execute()
    ).map((row) => [row.id, row.name]),
  );
  const undecided = await undecidedPieces(qctx, head.storeId);
  const lines = listedOf(head, shelf, counts.byPart)
    .map((item) =>
      toSheetLine(
        item,
        counts,
        recounts,
        awaited,
        (userId) => names.get(userId) ?? null,
        undecided.get(item.id),
      ),
    )
    .sort((a, b) => {
      const ca = a.categoryId === null ? '￿' : (categoryNames.get(a.categoryId) ?? '');
      const cb = b.categoryId === null ? '￿' : (categoryNames.get(b.categoryId) ?? '');
      return ca.localeCompare(cb) || a.name.localeCompare(b.name);
    });
  return { rows: [{ opname: await toRow(qctx, head, shelf), lines }], nextCursor: null };
}

export const opnameSheetQuery = {
  name: 'opnameSheet',
  permission: INVENTORY_PERMISSION.read,
  input: opnameSheetInput,
  handler: opnameSheetHandler,
} as const;

// ── opnameSheetPrint (a printed sheet, for typing in) ─────────────────────────────────────────

export const opnameSheetPrintInput = z.object({ sheetId: z.string().min(1) }).strict();

export interface OpnameSheetPrintRow {
  readonly sheetId: string;
  readonly opnameId: string;
  readonly printedAt: number;
  readonly printedBy: string;
  readonly printedByName: string | null;
}

export async function opnameSheetPrintHandler(
  input: z.output<typeof opnameSheetPrintInput>,
  qctx: Qctx,
): Promise<QueryPage<OpnameSheetPrintRow>> {
  const row = await qctx.db
    .selectFrom('inventoryOpnameSheets')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeOf(qctx))
    .where('id', '=', input.sheetId)
    .executeTakeFirst();
  if (row === undefined) return { rows: [], nextCursor: null };
  const names = await userNames(qctx.db, [row.printedBy]);
  return {
    rows: [
      {
        sheetId: row.id,
        opnameId: row.opnameId,
        printedAt: Number(row.printedAt),
        printedBy: row.printedBy,
        printedByName: names.get(row.printedBy) ?? null,
      },
    ],
    nextCursor: null,
  };
}

export const opnameSheetPrintQuery = {
  name: 'opnameSheetPrint',
  permission: INVENTORY_PERMISSION.read,
  input: opnameSheetPrintInput,
  handler: opnameSheetPrintHandler,
} as const;

/** The sheets printed for an opname, newest first, for picking which one is being typed in. */
export const opnameSheetsInput = z.object({ opnameId: z.string().min(1) }).strict();

export async function opnameSheetsHandler(
  input: z.output<typeof opnameSheetsInput>,
  qctx: Qctx,
): Promise<QueryPage<OpnameSheetPrintRow>> {
  const rows = await qctx.db
    .selectFrom('inventoryOpnameSheets')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeOf(qctx))
    .where('opnameId', '=', input.opnameId)
    .orderBy('printedAt', 'desc')
    .execute();
  const names = await userNames(
    qctx.db,
    rows.map((row) => row.printedBy),
  );
  return {
    rows: rows.map((row) => ({
      sheetId: row.id,
      opnameId: row.opnameId,
      printedAt: Number(row.printedAt),
      printedBy: row.printedBy,
      printedByName: names.get(row.printedBy) ?? null,
    })),
    nextCursor: null,
  };
}

export const opnameSheetsQuery = {
  name: 'opnameSheets',
  permission: INVENTORY_PERMISSION.read,
  input: opnameSheetsInput,
  handler: opnameSheetsHandler,
} as const;

// ── opnameReview (differences, for whoever runs opnames) ──────────────────────────────────────

export interface OpnameReviewLine {
  readonly itemId: string;
  /** Its stock, or its Rusak pieces: a part with Rusak pieces has a line for each. */
  readonly place: StockPlace;
  readonly name: string;
  readonly code: string | null;
  readonly categoryId: string | null;
  readonly counted: number | null;
  readonly countedBy: string | null;
  readonly countedByName: string | null;
  readonly countedAt: number | null;
  readonly fromSheet: boolean;
  readonly expected: number;
  /** Counted less expected; null while uncounted. */
  readonly difference: number | null;
  /** Moves between the sheet's printing and the count being typed in. */
  readonly movedWhileCounted: number;
  readonly recountPending: boolean;
  /** Sent back and counted again by the same person: no second person looked. */
  readonly sameCounter: boolean;
  /** Average cost per piece, only for those who may see costs (otherwise null). */
  readonly unitCost: number | null;
}

/** How many parts "Anggap 0" would write off, their stock and their Rusak pieces apart. */
export function uncountedParts(
  lines: readonly Pick<OpnameReviewLine, 'place' | 'counted' | 'expected'>[],
): Pick<OpnameReview, 'uncountedWithStock' | 'uncountedRusak'> {
  const at = (place: StockPlace): number =>
    lines.filter((line) => line.place === place && line.counted === null && line.expected !== 0)
      .length;
  return { uncountedWithStock: at('stock'), uncountedRusak: at('rusak') };
}

/** Whether a line belongs in the review: counted, off from nothing, or sent back. */
export function reviewed(line: OpnameLine): boolean {
  return line.count !== null || line.expected !== 0 || line.recountPending;
}

export function toReviewLine(
  line: OpnameLine,
  item: Pick<ScopeItem, 'name' | 'code' | 'categoryId'> | undefined,
  nameOf: (userId: string) => string | null,
  unitCost: number | null,
): OpnameReviewLine {
  return {
    itemId: line.itemId,
    place: line.place,
    name: item?.name ?? '',
    code: item?.code ?? null,
    categoryId: item?.categoryId ?? null,
    counted: line.count?.counted ?? null,
    countedBy: line.count?.userId ?? null,
    countedByName: line.count === null ? null : nameOf(line.count.userId),
    countedAt: line.count?.countedAt ?? null,
    fromSheet: line.count !== null && line.count.sheetId !== null,
    expected: line.expected,
    difference: line.difference,
    movedWhileCounted: line.movedWhileCounted,
    recountPending: line.recountPending,
    sameCounter: line.sameCounter,
    unitCost,
  };
}

export interface OpnameReview {
  readonly opname: OpnameRow;
  readonly lines: readonly OpnameReviewLine[];
  /** Pieces missing and found over counted parts. */
  readonly missingQty: number;
  readonly foundQty: number;
  /** Uncounted parts the store has stock of: what "Anggap 0" would write off. */
  readonly uncountedWithStock: number;
  /** Parts whose Rusak pieces nobody counted, their stock counted or not: written off with them. */
  readonly uncountedRusak: number;
  /**
   * What the missing pieces are worth at average cost, with `missingAsZero` as asked; null for a
   * reader who may not see costs. A gain never offsets a loss.
   */
  readonly lossValue: number | null;
  readonly gainValue: number | null;
  /**
   * Some missing part has no average cost yet, so no stock loss limit covers the approval; null for
   * a reader who may not see costs, as `lossValue`.
   */
  readonly unpricedLoss: boolean | null;
  /** The filled paper sheets its counts were read from, in the order they were taken. */
  readonly sheetPhotos: readonly OpnameSheetPhoto[];
}

export interface OpnameSheetPhoto {
  readonly mediaId: string;
  readonly ref: ThumbnailRef;
  readonly takenAt: number;
  readonly takenByName: string | null;
}

export const opnameReviewInput = z
  .object({ opnameId: z.string().min(1), missingAsZero: z.boolean().default(false) })
  .strict();

export async function opnameReviewHandler(
  input: z.output<typeof opnameReviewInput>,
  qctx: Qctx,
): Promise<QueryPage<OpnameReview>> {
  const head = await headHere(qctx, input.opnameId);
  if (head === undefined) return { rows: [], nextCursor: null };
  const items = await scopeItems(qctx.db, qctx.tenantId, head.categoryIds);
  const byId = new Map<string, Pick<ScopeItem, 'name' | 'code' | 'categoryId'>>(
    items.map((item) => [item.id, item]),
  );
  const uncountedAt = uncountedAtOf(head);
  const { lines, movements } = await opnameLines(
    qctx.db,
    head,
    qctx.tenantId,
    items.map((item) => item.id),
    uncountedAt,
  );
  const extraIds = lines.map((line) => line.itemId).filter((id) => !byId.has(id));
  if (extraIds.length > 0) {
    const extra = await qctx.db
      .selectFrom('inventoryItems')
      .select(['id', 'name', 'code', 'categoryId'])
      .where('tenantId', '=', qctx.tenantId)
      .where('id', 'in', extraIds)
      .execute();
    for (const row of extra) byId.set(row.id, row);
  }
  const seesCost = qctx.hasPermission(INVENTORY_PERMISSION.readCost);
  const averages = seesCost
    ? await averageCosts(qctx.db, { tenantId: qctx.tenantId, storeId: head.storeId }, movements)
    : new Map<string, number | null>();
  const photos = await qctx.db
    .selectFrom('inventoryOpnameSheetPhotos')
    .select(['mediaId', 'mediaSha256', 'mediaMime', 'capturedAt', 'addedBy'])
    .where('tenantId', '=', qctx.tenantId)
    .where('opnameId', '=', head.id)
    .orderBy('capturedAt')
    .orderBy('mediaId')
    .execute();
  const names = await userNames(qctx.db, [
    ...lines.map((line) => line.count?.userId ?? null),
    ...photos.map((photo) => photo.addedBy),
  ]);
  const reviewLines = lines
    .filter(reviewed)
    .map((line) =>
      toReviewLine(
        line,
        byId.get(line.itemId),
        (userId) => names.get(userId) ?? null,
        seesCost ? (averages.get(line.itemId) ?? null) : null,
      ),
    );
  // Once approved, as it was approved.
  const missingAsZero = head.stage === 'approved' ? head.missingAsZero : input.missingAsZero;
  const adjustments = lines.flatMap((line) => {
    const adjustment = adjustmentOf(line, missingAsZero, uncountedAt);
    return adjustment === null ? [] : [{ itemId: line.itemId, ...adjustment }];
  });
  let gain = 0;
  for (const a of adjustments) {
    if (a.counted > a.expected) gain += (a.counted - a.expected) * (averages.get(a.itemId) ?? 0);
  }
  return {
    rows: [
      {
        opname: await toRow(qctx, head, await shelfOf(qctx)),
        lines: reviewLines,
        // What the approval writes: with "Anggap 0", uncounted stock goes missing too.
        missingQty: adjustments.reduce((sum, a) => sum + Math.max(0, a.expected - a.counted), 0),
        foundQty: adjustments.reduce((sum, a) => sum + Math.max(0, a.counted - a.expected), 0),
        ...uncountedParts(lines.map((line) => ({ ...line, counted: line.count?.counted ?? null }))),
        lossValue: seesCost ? lossValue(adjustments, averages) : null,
        gainValue: seesCost ? gain : null,
        unpricedLoss: seesCost ? unpricedLoss(adjustments, averages) : null,
        sheetPhotos: photos.map((photo) => ({
          mediaId: photo.mediaId,
          ref: {
            kind: 'signed' as const,
            mediaId: photo.mediaId,
            sha256: photo.mediaSha256,
            mime: photo.mediaMime as MediaRefMime,
          },
          takenAt: Number(photo.capturedAt),
          takenByName: names.get(photo.addedBy) ?? null,
        })),
      },
    ],
    nextCursor: null,
  };
}

export const opnameReviewQuery = {
  name: 'opnameReview',
  permission: INVENTORY_PERMISSION.manageOpname,
  input: opnameReviewInput,
  handler: opnameReviewHandler,
} as const;

// ── opnameApprovalPlan (the approve command's read) ───────────────────────────────────────────

export const opnameApprovalPlanInput = z
  .object({ opnameId: z.string().min(1), missingAsZero: z.boolean() })
  .strict();

export interface OpnameApprovalPlan {
  readonly opnameId: string;
  readonly opnameNumber: string;
  readonly stage: OpnameStage;
  readonly adjustments: readonly {
    readonly itemId: string;
    readonly place: StockPlace;
    readonly counted: number;
    readonly expected: number;
    readonly countedAt: number;
  }[];
}

export async function opnameApprovalPlanHandler(
  input: z.output<typeof opnameApprovalPlanInput>,
  qctx: Qctx,
): Promise<QueryPage<OpnameApprovalPlan>> {
  const head = await headHere(qctx, input.opnameId);
  if (head === undefined) return { rows: [], nextCursor: null };
  const uncountedAt = head.submittedAt ?? head.startedAt;
  const items = await scopeItems(qctx.db, qctx.tenantId, head.categoryIds);
  // Approved already: the changes it named that have not arrived, as it was approved.
  const done = new Set(
    (await adjustedLines(qctx, head)).map((line) => `${line.itemId}:${line.place}`),
  );
  const missingAsZero = head.stage === 'approved' ? head.missingAsZero : input.missingAsZero;
  const { lines } = await opnameLines(
    qctx.db,
    head,
    qctx.tenantId,
    items.map((item) => item.id),
    uncountedAt,
  );
  return {
    rows: [
      {
        opnameId: head.id,
        opnameNumber: head.opnameNumber,
        stage: head.stage,
        adjustments: lines.flatMap((line) => {
          const adjustment = adjustmentOf(line, missingAsZero, uncountedAt);
          return adjustment === null || done.has(`${line.itemId}:${line.place}`)
            ? []
            : [{ itemId: line.itemId, ...adjustment }];
        }),
      },
    ],
    nextCursor: null,
  };
}

export const opnameApprovalPlanQuery = {
  name: 'opnameApprovalPlan',
  permission: INVENTORY_PERMISSION.approveOpname,
  input: opnameApprovalPlanInput,
  handler: opnameApprovalPlanHandler,
} as const;

// ── nextOpnameNumber ───────────────────────────────────────────────────────────────────────────

export const nextOpnameNumberInput = z.object({ deviceId: z.string().min(1) }).strict();

/** The next `SO-<device code>-<counter>` for this device, as transfer numbers are minted. */
export async function nextOpnameNumberHandler(
  input: z.output<typeof nextOpnameNumberInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly opnameNumber: string }>> {
  const prefix = `SO-${deviceCode(input.deviceId)}-`;
  const row = await qctx.db
    .selectFrom('inventoryOpnames')
    .select(
      sql<
        number | null
      >`MAX(CASE WHEN length(opname_number) BETWEEN 11 AND 16 AND substr(opname_number, 8) NOT GLOB '*[^0-9]*' THEN CAST(substr(opname_number, 8) AS INTEGER) END)`.as(
        'counter',
      ),
    )
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeOf(qctx))
    .where(sql<string>`substr(opname_number, 1, 7)`, '=', prefix)
    .executeTakeFirst();
  const refused = await highestRefusedCounter(
    qctx.db,
    [INVENTORY_OP.opnameStarted],
    'opnameNumber',
    prefix,
  );
  const highest = Math.max(Number(row?.counter ?? 0), refused);
  return {
    rows: [{ opnameNumber: `${prefix}${String(highest + 1).padStart(4, '0')}` }],
    nextCursor: null,
  };
}

export const nextOpnameNumberQuery = {
  name: 'nextOpnameNumber',
  permission: INVENTORY_PERMISSION.manageOpname,
  input: nextOpnameNumberInput,
  handler: nextOpnameNumberHandler,
} as const;
