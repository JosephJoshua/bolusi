// The `purchasing` commands: the only write path. Handlers compose op drafts; whether each may be
// recorded is its type's rule (rules.ts), run on the device before saving and on the server on push.
// Receiving writes the receipt and, next to it, the stock it brings in (inventory's own op), in one
// save: nothing listens for events.
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';
import { zMediaRef, zUuidV7, type MediaRef } from '@bolusi/schemas';

import { MAX_UNIT_COST } from '../inventory/constants.js';
import {
  receiptReversedOp,
  stockCostedOp,
  stockReceivedOp,
  type OpDraft,
} from '../inventory/commands.js';
import {
  MAX_LINE_NAME,
  MAX_LINE_QTY,
  MAX_NOTA_PAGES,
  MAX_ORDER_LINES,
  MAX_PURCHASING_NOTE,
  MAX_SUPPLIER_NAME,
  MAX_SUPPLIER_PHONE,
  PURCHASING_OP,
  PURCHASING_ORDER_ENTITY,
  PURCHASING_PERMISSION,
  PURCHASING_RECEIPT_ENTITY,
  PURCHASING_SUPPLIER_ENTITY,
} from './constants.js';
import {
  getOrderQuery,
  listSuppliersQuery,
  nextOrderNumberQuery,
  orderItemsQuery,
  type OrderDetailRow,
  type SupplierRow,
} from './queries.js';
import { zOptionalText } from '../shared/optional-text.js';
import { zItemPack } from '../inventory/item-pack.js';
import { billedCosts, deliveryCost } from './bills/landed.js';
import { MAX_NOTA_WORD, notaWord } from './nota-match.js';
import { orderActions } from './order-form.js';
import { PURCHASING_REFUSALS } from './rules.js';

function invalid(field: string, issue: string): DomainError {
  return new DomainError('VALIDATION_FAILED', { field, issue });
}

// ── suppliers ──────────────────────────────────────────────────────────────────────────────────

const zSupplierDetails = z
  .object({
    name: z.string().trim().min(1).max(MAX_SUPPLIER_NAME),
    phone: zOptionalText(MAX_SUPPLIER_PHONE),
    note: zOptionalText(MAX_PURCHASING_NOTE),
  })
  .strict();

export const addSupplierInput = zSupplierDetails;

async function suppliers(ctx: CommandContext): Promise<readonly SupplierRow[]> {
  return (await ctx.query(listSuppliersQuery, { text: '', includeArchived: true })).rows;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export async function addSupplierHandler(
  input: z.output<typeof addSupplierInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ supplierId: string }>> {
  // The same shop typed twice would split its orders over two names.
  if ((await suppliers(ctx)).some((row) => !row.archived && sameName(row.name, input.name))) {
    throw PURCHASING_REFUSALS.refuseOnDevice('supplierNameUsed', {
      code: 'VALIDATION_FAILED',
    });
  }
  const supplierId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: PURCHASING_OP.supplierAdded,
        entityType: PURCHASING_SUPPLIER_ENTITY,
        entityId: supplierId,
        payload: input,
      }),
    ],
    result: { supplierId },
  };
}

export const editSupplierInput = zSupplierDetails
  .extend({ supplierId: z.string().min(1), archived: z.boolean() })
  .strict();

export async function editSupplierHandler(
  input: z.output<typeof editSupplierInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ supplierId: string }>> {
  const { supplierId, ...details } = input;
  const all = await suppliers(ctx);
  const current = all.find((row) => row.id === supplierId);
  if (current === undefined) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: PURCHASING_SUPPLIER_ENTITY,
      entityId: supplierId,
    });
  }
  if (
    current.name === details.name &&
    current.phone === details.phone &&
    current.note === details.note &&
    current.archived === details.archived
  ) {
    throw invalid('name', 'nothing changed');
  }
  if (
    !details.archived &&
    all.some((row) => row.id !== supplierId && !row.archived && sameName(row.name, details.name))
  ) {
    throw PURCHASING_REFUSALS.refuseOnDevice('supplierNameUsed', {
      code: 'VALIDATION_FAILED',
    });
  }
  return {
    ops: [
      ctx.op({
        type: PURCHASING_OP.supplierEdited,
        entityType: PURCHASING_SUPPLIER_ENTITY,
        entityId: supplierId,
        payload: details,
      }),
    ],
    result: { supplierId },
  };
}

// ── orders ─────────────────────────────────────────────────────────────────────────────────────

const zLines = z
  .array(
    z
      .object({
        itemId: z.string().min(1),
        /** Always pieces. */
        qty: z.number().int().min(1).max(MAX_LINE_QTY),
        /** Ordered in this pack: `qty` is a whole number of them. */
        inPack: zItemPack.nullable().default(null),
      })
      .strict()
      .refine((line) => line.inPack === null || line.qty % line.inPack.size === 0, {
        message: 'not whole packs',
        path: ['qty'],
      }),
  )
  .min(1)
  .max(MAX_ORDER_LINES);

const zOrderDetails = z
  .object({
    supplierId: z.string().min(1),
    note: zOptionalText(MAX_PURCHASING_NOTE),
    lines: zLines,
  })
  .strict();

/**
 * The lines as the op carries them: each part once, named as the list names it now (what the
 * supplier is told). A part taken off the list is not ordered again.
 */
async function orderLines(ctx: CommandContext, lines: z.output<typeof zLines>) {
  if (new Set(lines.map((line) => line.itemId)).size !== lines.length) {
    throw invalid('lines', 'a part twice');
  }
  const items = new Map(
    (await ctx.query(orderItemsQuery, { itemIds: lines.map((line) => line.itemId) })).rows.map(
      (row) => [row.id, row],
    ),
  );
  return lines.map((line) => {
    const item = items.get(line.itemId);
    if (item === undefined) {
      throw new DomainError('ENTITY_NOT_FOUND', {
        entityType: 'inventory_item',
        entityId: line.itemId,
      });
    }
    if (item.archived) {
      throw PURCHASING_REFUSALS.refuseOnDevice('partArchived', {
        details: { entityType: 'inventory_item', entityId: line.itemId },
      });
    }
    return {
      itemId: line.itemId,
      name: item.name.slice(0, MAX_LINE_NAME),
      qty: line.qty,
      ...(line.inPack === null ? {} : { inPack: line.inPack }),
    };
  });
}

async function requireActiveSupplier(ctx: CommandContext, supplierId: string): Promise<void> {
  const supplier = (await suppliers(ctx)).find((row) => row.id === supplierId);
  if (supplier === undefined) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: PURCHASING_SUPPLIER_ENTITY,
      entityId: supplierId,
    });
  }
  if (supplier.archived) throw invalid('supplierId', 'archived');
}

async function loadOrder(ctx: CommandContext, orderId: string): Promise<OrderDetailRow> {
  const order = (await ctx.query(getOrderQuery, { orderId, now: null })).rows[0];
  if (order === undefined) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: PURCHASING_ORDER_ENTITY,
      entityId: orderId,
    });
  }
  return order;
}

function placeOp(ctx: CommandContext, orderId: string, orderNumber?: string): OpDraft {
  return ctx.op({
    type: PURCHASING_OP.orderPlaced,
    entityType: PURCHASING_ORDER_ENTITY,
    entityId: orderId,
    payload: orderNumber === undefined ? {} : { orderNumber },
  });
}

const zNotaWords = z
  .array(z.object({ itemId: z.string().min(1), text: z.string().max(MAX_NOTA_WORD) }).strict())
  .max(MAX_ORDER_LINES)
  .default([]);

/**
 * The supplier's own words for parts, kept so their next nota matches at once: only for `parts`,
 * each word once (the last part given it wins). No op when nothing is left to keep.
 */
function supplierWordsOps(
  ctx: CommandContext,
  supplierId: string,
  notaWords: readonly { readonly itemId: string; readonly text: string }[],
  parts: ReadonlySet<string>,
): OpDraft[] {
  const words = new Map<string, string>();
  for (const { itemId, text } of notaWords) {
    const word = notaWord(text);
    if (word !== '' && parts.has(itemId)) words.set(word, itemId);
  }
  if (words.size === 0) return [];
  return [
    ctx.op({
      type: PURCHASING_OP.supplierWordsKept,
      entityType: PURCHASING_SUPPLIER_ENTITY,
      entityId: supplierId,
      payload: { words: [...words].map(([word, itemId]) => ({ word, itemId })) },
    }),
  ];
}

function notaPhotoOp(ctx: CommandContext, orderId: string, photo: MediaRef): OpDraft {
  return ctx.op({
    type: PURCHASING_OP.notaPhotographed,
    entityType: PURCHASING_ORDER_ENTITY,
    entityId: orderId,
    payload: { photo },
  });
}

export const draftOrderInput = zOrderDetails
  .extend({
    /** The id a Tanya AI draft is saved under, so it never becomes two orders; else a new one. */
    orderId: zUuidV7.optional(),
    /** Place it at once ("Pesan"), or keep it a draft to finish later. */
    place: z.boolean().default(false),
    /**
     * The pages of the supplier's nota the order was read from ("Dari foto nota"): kept on the
     * order as it is placed, so Terima barang opens on the same pages.
     */
    notaPhotos: z.array(zMediaRef).max(MAX_NOTA_PAGES).default([]),
    /**
     * The nota lines the person matched to a part by hand while reading it in: kept as the
     * supplier's words, so Terima barang and their next nota take the same part at once.
     */
    notaWords: zNotaWords,
  })
  .strict()
  .refine((input) => input.place || input.notaPhotos.length === 0, {
    message: 'a nota belongs to a placed order',
    path: ['notaPhotos'],
  })
  .refine((input) => input.notaPhotos.length > 0 || input.notaWords.length === 0, {
    message: 'words come from a nota',
    path: ['notaWords'],
  })
  .refine(
    (input) =>
      new Set(input.notaPhotos.map((photo) => photo.mediaId)).size === input.notaPhotos.length,
    { message: 'a page twice', path: ['notaPhotos'] },
  );

export async function draftOrderHandler(
  input: z.output<typeof draftOrderInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ orderId: string; orderNumber: string }>> {
  await requireActiveSupplier(ctx, input.supplierId);
  const lines = await orderLines(ctx, input.lines);
  const { orderNumber } = (await ctx.query(nextOrderNumberQuery, { deviceId: ctx.deviceId }))
    .rows[0]!;
  const orderId = input.orderId ?? ctx.newId();
  const ops = [
    ctx.op({
      type: PURCHASING_OP.orderDrafted,
      entityType: PURCHASING_ORDER_ENTITY,
      entityId: orderId,
      payload: { orderNumber, supplierId: input.supplierId, note: input.note, lines },
    }),
  ];
  if (input.place) ops.push(placeOp(ctx, orderId, orderNumber));
  for (const photo of input.notaPhotos) ops.push(notaPhotoOp(ctx, orderId, photo));
  ops.push(
    ...supplierWordsOps(
      ctx,
      input.supplierId,
      input.notaWords,
      new Set(lines.map((line) => line.itemId)),
    ),
  );
  return { ops, result: { orderId, orderNumber } };
}

function requireDraft(order: OrderDetailRow): void {
  if (order.status !== 'draft') throw invalid('orderId', `order is ${order.status}`);
}

export const editOrderInput = zOrderDetails
  .extend({ orderId: z.string().min(1), place: z.boolean().default(false) })
  .strict();

/** Change a draft, and place it when asked. A draft saved unchanged and placed is just placed. */
export async function editOrderHandler(
  input: z.output<typeof editOrderInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ orderId: string }>> {
  const order = await loadOrder(ctx, input.orderId);
  requireDraft(order);
  const lines = await orderLines(ctx, input.lines);
  const unchanged =
    order.supplierId === input.supplierId &&
    order.note === input.note &&
    order.lines.length === lines.length &&
    order.lines.every((line, i) => {
      const next = lines[i]!;
      return (
        line.itemId === next.itemId &&
        line.qty === next.qty &&
        // The same pieces in packs or one by one read differently to the supplier.
        line.inPack?.name === next.inPack?.name &&
        line.inPack?.size === next.inPack?.size
      );
    });
  if (unchanged && !input.place) throw invalid('lines', 'nothing changed');
  // A supplier archived since the draft was written is not ordered from.
  if (order.supplierId !== input.supplierId || input.place) {
    await requireActiveSupplier(ctx, input.supplierId);
  }
  const ops: OpDraft[] = [];
  if (!unchanged) {
    ops.push(
      ctx.op({
        type: PURCHASING_OP.orderEdited,
        entityType: PURCHASING_ORDER_ENTITY,
        entityId: order.id,
        payload: { supplierId: input.supplierId, note: input.note, lines },
      }),
    );
  }
  if (input.place) ops.push(placeOp(ctx, order.id));
  return { ops, result: { orderId: order.id } };
}

export const cancelOrderInput = z
  .object({ orderId: z.string().min(1), reason: zOptionalText(MAX_PURCHASING_NOTE) })
  .strict();

/** Cancel an order (or drop a draft). What already arrived stays in stock; the rest is closed. */
export async function cancelOrderHandler(
  input: z.output<typeof cancelOrderInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ orderId: string }>> {
  const order = await loadOrder(ctx, input.orderId);
  if (order.status === 'cancelled') throw invalid('orderId', 'already cancelled');
  // Everything came: there is nothing left to stop waiting for.
  if (!orderActions(order.stage).includes('cancel')) throw invalid('orderId', 'nothing to come');
  return {
    ops: [
      ctx.op({
        type: PURCHASING_OP.orderCancelled,
        entityType: PURCHASING_ORDER_ENTITY,
        entityId: order.id,
        payload: { reason: input.reason },
      }),
    ],
    result: { orderId: order.id },
  };
}

// ── receiving ──────────────────────────────────────────────────────────────────────────────────

export const addNotaPhotoInput = z
  .object({ orderId: z.string().min(1), photo: zMediaRef })
  .strict();

/**
 * Keep a photo of the supplier's nota on an order being received. Its upload rides the op, like a
 * servisan's photos, so a photo taken offline goes up when the device is back online; AI can then
 * read the order's lines from it (docs/ai.md).
 */
export async function addNotaPhotoHandler(
  input: z.output<typeof addNotaPhotoInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ orderId: string }>> {
  const order = await loadOrder(ctx, input.orderId);
  if (order.status !== 'ordered') throw invalid('orderId', 'not placed');
  return { ops: [notaPhotoOp(ctx, order.id, input.photo)], result: { orderId: order.id } };
}

export const receiveOrderInput = z
  .object({
    orderId: z.string().min(1),
    /**
     * What arrived, per part; a part that did not come is left out or sent as 0. `unitCost` is
     * what a piece cost, when the buyer has it (from the supplier's nota); it can be filled later.
     */
    lines: z
      .array(
        z
          .object({
            itemId: z.string().min(1),
            qty: z.number().int().min(0).max(MAX_LINE_QTY),
            unitCost: z.number().int().min(0).max(MAX_UNIT_COST).nullable().default(null),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_ORDER_LINES),
    note: zOptionalText(MAX_PURCHASING_NOTE),
    /**
     * The supplier's nota line each part was received by, when the form was filled from a nota:
     * kept as that supplier's words for the part, so its next nota matches at once.
     */
    notaWords: zNotaWords,
  })
  .strict();

/**
 * Record what arrived on a placed order: the receipt, and each part into this store's stock. More
 * than was ordered is allowed (the supplier sent extra); the order then reads "Diterima lebih".
 */
export async function receiveOrderHandler(
  input: z.output<typeof receiveOrderInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ receiptId: string }>> {
  const order = await loadOrder(ctx, input.orderId);
  if (order.status !== 'ordered') throw invalid('orderId', `order is ${order.status}`);
  // Someone who only counts deliveries in (a Kasir) types no prices and keeps no nota words: both
  // come off the supplier's nota, which is the buyers'.
  if (!ctx.colleagueHasPermission(ctx.userId, PURCHASING_PERMISSION.buy)) {
    if (input.lines.some((line) => line.unitCost !== null)) {
      throw invalid('lines', 'prices are typed by whoever buys');
    }
    if (input.notaWords.length > 0) throw invalid('notaWords', 'kept by whoever buys');
  }
  const arrived = input.lines.filter((line) => line.qty > 0);
  if (arrived.length === 0) throw invalid('lines', 'nothing arrived');
  if (new Set(arrived.map((line) => line.itemId)).size !== arrived.length) {
    throw invalid('lines', 'a part twice');
  }
  const onOrder = new Set(order.lines.map((line) => line.itemId));
  if (arrived.some((line) => !onOrder.has(line.itemId))) throw invalid('lines', 'not on the order');
  const receiptId = ctx.newId();
  const source = { kind: 'purchase_receipt' as const, id: receiptId, label: order.orderNumber };
  // A part its bills already priced comes in at that price, unless one was typed here.
  const billed = await billedCosts(ctx, order.id);
  // Quantities and prices travel apart: the receipt and stock moves reach every store device, the
  // prices only devices whose people may see costs.
  const ops: OpDraft[] = [
    ctx.op({
      type: PURCHASING_OP.orderReceived,
      entityType: PURCHASING_RECEIPT_ENTITY,
      entityId: receiptId,
      payload: {
        orderId: order.id,
        note: input.note,
        lines: arrived.map((line) => ({ itemId: line.itemId, qty: line.qty })),
      },
    }),
  ];
  for (const line of arrived) {
    const stock = stockReceivedOp(ctx, { itemId: line.itemId, qty: line.qty, source });
    ops.push(stock);
    const bill = billed.get(line.itemId);
    if (line.unitCost !== null) {
      const { unitCost } = line;
      ops.push(stockCostedOp(ctx, { movementId: stock.entityId, itemId: line.itemId, unitCost }));
    } else if (bill !== undefined) {
      // Its pieces' share of what the bills charged, after the deliveries before it took theirs.
      const totalCost = deliveryCost(bill.landed, bill.before, line.qty);
      ops.push(
        stockCostedOp(ctx, {
          movementId: stock.entityId,
          itemId: line.itemId,
          qty: line.qty,
          totalCost,
        }),
      );
    }
  }
  // Only words for parts that came.
  const came = new Set(arrived.map((line) => line.itemId));
  ops.push(...supplierWordsOps(ctx, order.supplierId, input.notaWords, came));
  return { ops, result: { receiptId } };
}

export const voidReceiptInput = z
  .object({
    orderId: z.string().min(1),
    receiptId: z.string().min(1),
    /** Why it is voided: required, as a bill's void is. */
    reason: z.string().trim().min(1).max(MAX_PURCHASING_NOTE),
  })
  .strict();

/**
 * Void a delivery recorded by mistake (owners): it stays on the order, marked, its parts leave this
 * store's stock again, and the order waits for them. The rules refuse it once the parts moved on.
 */
export async function voidReceiptHandler(
  input: z.output<typeof voidReceiptInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ receiptId: string }>> {
  const order = await loadOrder(ctx, input.orderId);
  const receipt = order.receipts.find((row) => row.id === input.receiptId);
  if (receipt === undefined) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: PURCHASING_RECEIPT_ENTITY,
      entityId: input.receiptId,
    });
  }
  if (receipt.voidedAt !== null) throw invalid('receiptId', 'already voided');
  const source = { kind: 'purchase_receipt' as const, id: receipt.id, label: order.orderNumber };
  return {
    // The parts leave stock first: the void requires them (rules requireReversed).
    ops: [
      ...receipt.lines.map((line) =>
        receiptReversedOp(ctx, { itemId: line.itemId, qty: line.qty, source }),
      ),
      ctx.op({
        type: PURCHASING_OP.receiptVoided,
        entityType: PURCHASING_RECEIPT_ENTITY,
        entityId: receipt.id,
        payload: { reason: input.reason },
      }),
    ],
    result: { receiptId: receipt.id },
  };
}
