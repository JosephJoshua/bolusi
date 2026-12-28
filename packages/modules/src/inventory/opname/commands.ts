// The stock opname commands. Counting writes only counts; stock moves when an approver approves,
// one adjustment per part that differs, in the same save as the approval.
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';
import { zMediaRef } from '@bolusi/schemas';

import { zOptionalText } from '../../shared/optional-text.js';
import {
  INVENTORY_MOVEMENT_ENTITY,
  INVENTORY_OP,
  INVENTORY_OPNAME_COUNT_ENTITY,
  INVENTORY_OPNAME_ENTITY,
  INVENTORY_OPNAME_SHEET_ENTITY,
  MAX_COUNTED_QTY,
  MAX_OPNAME_CATEGORIES,
} from '../constants.js';
import { MAX_OPNAME_NOTE, MAX_RECOUNT_PARTS } from './operations.js';
import {
  nextOpnameNumberQuery,
  opnameApprovalPlanQuery,
  opnameSheetPrintQuery,
  opnameSheetQuery,
  type OpnameApprovalPlan,
  type OpnameSheetLine,
} from './queries.js';
import { sheetCovers } from './state.js';

/** The most photos of a filled sheet one save keeps. */
export const MAX_SHEET_PHOTOS = 100;

/** The most counts one save sends: a long sheet saves in runs of these. */
export const MAX_COUNTS_PER_SAVE = 200;

function invalid(field: string, issue: string): DomainError {
  return new DomainError('VALIDATION_FAILED', { field, issue });
}

function notFound(opnameId: string): DomainError {
  return new DomainError('ENTITY_NOT_FOUND', {
    entityType: INVENTORY_OPNAME_ENTITY,
    entityId: opnameId,
  });
}

async function loadSheet(ctx: CommandContext, opnameId: string) {
  const sheet = (await ctx.query(opnameSheetQuery, { opnameId })).rows[0];
  if (sheet === undefined) throw notFound(opnameId);
  return sheet;
}

// ── start ──────────────────────────────────────────────────────────────────────────────────────

export const startOpnameInput = z
  .object({
    /** Null for the whole store. */
    categoryIds: z.array(z.string().min(1)).min(1).max(MAX_OPNAME_CATEGORIES).nullable(),
    note: zOptionalText(MAX_OPNAME_NOTE),
  })
  .strict();

export async function startOpnameHandler(
  input: z.output<typeof startOpnameInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ opnameId: string; opnameNumber: string }>> {
  const { opnameNumber } = (await ctx.query(nextOpnameNumberQuery, { deviceId: ctx.deviceId }))
    .rows[0]!;
  const opnameId = ctx.newId();
  const categoryIds = input.categoryIds === null ? null : [...new Set(input.categoryIds)];
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.opnameStarted,
        entityType: INVENTORY_OPNAME_ENTITY,
        entityId: opnameId,
        payload: { opnameNumber, categoryIds, note: input.note },
      }),
    ],
    result: { opnameId, opnameNumber },
  };
}

// ── print a sheet ──────────────────────────────────────────────────────────────────────────────

export const printOpnameSheetInput = z.object({ opnameId: z.string().min(1) }).strict();

/**
 * Record a paper count sheet. Its counts, typed in later, are judged against stock as of now, and
 * the review marks parts that moved before they were typed in.
 */
export async function printOpnameSheetHandler(
  input: z.output<typeof printOpnameSheetInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ sheetId: string }>> {
  await loadSheet(ctx, input.opnameId);
  const sheetId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.opnameSheetPrinted,
        entityType: INVENTORY_OPNAME_SHEET_ENTITY,
        entityId: sheetId,
        payload: { opnameId: input.opnameId },
      }),
    ],
    result: { sheetId },
  };
}

// ── count ──────────────────────────────────────────────────────────────────────────────────────

export const countOpnameInput = z
  .object({
    opnameId: z.string().min(1),
    /** The paper sheet these were counted on, or null when counted here and now. */
    sheetId: z.string().min(1).nullable().default(null),
    counts: z
      .array(
        z
          .object({
            itemId: z.string().min(1),
            counted: z.number().int().min(0).max(MAX_COUNTED_QTY),
            /** The part's Rusak pieces rather than its usable stock. */
            rusak: z.boolean().default(false),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_COUNTS_PER_SAVE),
    /** The photos of the filled sheet these were read from, kept with the opname. */
    photos: z.array(zMediaRef).max(MAX_SHEET_PHOTOS).default([]),
  })
  .strict()
  .refine((input) => input.sheetId !== null || input.photos.length === 0, {
    message: 'a photo is of a sheet',
    path: ['photos'],
  });

/** Record what was counted. A part counted again replaces its earlier count. */
export async function countOpnameHandler(
  input: z.output<typeof countOpnameInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ countIds: readonly string[] }>> {
  const keys = input.counts.map((count) => `${count.itemId}:${String(count.rusak)}`);
  if (new Set(keys).size !== keys.length) {
    throw invalid('counts', 'a part twice');
  }
  // A place sent back after the sheet was printed is counted on the shelf now, never off that sheet.
  let printedAt: number | null = null;
  const awaited = new Map<string, OpnameSheetLine['awaits']>();
  if (input.sheetId !== null) {
    const sheet = (await ctx.query(opnameSheetPrintQuery, { sheetId: input.sheetId })).rows[0];
    if (sheet === undefined || sheet.opnameId !== input.opnameId) {
      throw invalid('sheetId', 'not a sheet of this opname');
    }
    printedAt = sheet.printedAt;
    for (const line of (await loadSheet(ctx, input.opnameId)).lines) {
      if (line.recount) awaited.set(line.itemId, line.awaits);
    }
  }
  const countIds: string[] = [];
  const ops = input.counts.map((count) => {
    const countId = ctx.newId();
    const offSheet =
      printedAt !== null &&
      sheetCovers(printedAt, awaited.get(count.itemId)?.[count.rusak ? 'rusak' : 'stock']);
    countIds.push(countId);
    return ctx.op({
      type: INVENTORY_OP.opnameCounted,
      entityType: INVENTORY_OPNAME_COUNT_ENTITY,
      entityId: countId,
      payload: {
        opnameId: input.opnameId,
        itemId: count.itemId,
        counted: count.counted,
        sheetId: offSheet ? input.sheetId : null,
        countedAt: offSheet ? printedAt : null,
        ...(count.rusak ? { rusak: true } : {}),
      },
    });
  });
  const { sheetId } = input;
  if (sheetId !== null) {
    for (const photo of input.photos) {
      ops.push(
        ctx.op({
          type: INVENTORY_OP.opnameSheetPhotographed,
          entityType: INVENTORY_OPNAME_SHEET_ENTITY,
          entityId: sheetId,
          payload: { opnameId: input.opnameId, photo },
        }),
      );
    }
  }
  return { ops, result: { countIds } };
}

// ── end counting ───────────────────────────────────────────────────────────────────────────────

export const submitOpnameInput = z.object({ opnameId: z.string().min(1) }).strict();

/** End the counting: the opname waits for approval. */
export async function submitOpnameHandler(
  input: z.output<typeof submitOpnameInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ opnameId: string }>> {
  await loadSheet(ctx, input.opnameId);
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.opnameSubmitted,
        entityType: INVENTORY_OPNAME_ENTITY,
        entityId: input.opnameId,
        payload: {},
      }),
    ],
    result: { opnameId: input.opnameId },
  };
}

// ── recount ────────────────────────────────────────────────────────────────────────────────────

export const askOpnameRecountInput = z
  .object({
    opnameId: z.string().min(1),
    itemIds: z.array(z.string().min(1)).min(1).max(MAX_RECOUNT_PARTS),
    note: zOptionalText(MAX_OPNAME_NOTE),
  })
  .strict();

/** Send parts back to be counted again, by someone other than who counted them. */
export async function askOpnameRecountHandler(
  input: z.output<typeof askOpnameRecountInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ opnameId: string }>> {
  const sheet = await loadSheet(ctx, input.opnameId);
  const byItem = new Map(sheet.lines.map((line) => [line.itemId, line]));
  const itemIds = [...new Set(input.itemIds)];
  const lines = itemIds.map((itemId) => {
    const line = byItem.get(itemId);
    if (line === undefined) throw invalid('itemIds', 'not in this opname');
    return { itemId, fromUser: line.countedBy };
  });
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.opnameRecountAsked,
        entityType: INVENTORY_OPNAME_ENTITY,
        entityId: input.opnameId,
        payload: { lines, note: input.note },
      }),
    ],
    result: { opnameId: input.opnameId },
  };
}

// ── approve ────────────────────────────────────────────────────────────────────────────────────

export const approveOpnameInput = z
  .object({
    opnameId: z.string().min(1),
    /** Set parts nobody counted to 0 ("Anggap 0"). */
    missingAsZero: z.boolean(),
    note: zOptionalText(MAX_OPNAME_NOTE),
  })
  .strict();

/** Approve: each part that differs is set to its count, as of when it was counted. */
export async function approveOpnameHandler(
  input: z.output<typeof approveOpnameInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ opnameId: string; adjusted: number }>> {
  const plan = (
    await ctx.query(opnameApprovalPlanQuery, {
      opnameId: input.opnameId,
      missingAsZero: input.missingAsZero,
    })
  ).rows[0];
  if (plan === undefined) throw notFound(input.opnameId);
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.opnameApproved,
        entityType: INVENTORY_OPNAME_ENTITY,
        entityId: input.opnameId,
        payload: {
          missingAsZero: input.missingAsZero,
          note: input.note,
          adjusted: plan.adjustments.length,
        },
      }),
      ...adjustmentOps(ctx, input.opnameId, plan),
    ],
    result: { opnameId: input.opnameId, adjusted: plan.adjustments.length },
  };
}

/** The stock changes of an approval plan, each as of when its part was counted. */
function adjustmentOps(ctx: CommandContext, opnameId: string, plan: OpnameApprovalPlan) {
  return plan.adjustments.map((adjustment) =>
    ctx.op({
      type: INVENTORY_OP.opnameStockAdjusted,
      entityType: INVENTORY_MOVEMENT_ENTITY,
      entityId: ctx.newId(),
      payload: {
        itemId: adjustment.itemId,
        opnameId,
        label: plan.opnameNumber,
        counted: adjustment.counted,
        expected: adjustment.expected,
        countedAt: adjustment.countedAt,
        ...(adjustment.place === 'rusak' ? { rusak: true } : {}),
      },
    }),
  );
}

export const applyOpnameInput = z.object({ opnameId: z.string().min(1) }).strict();

/**
 * Make the stock changes an approved opname named that never arrived ("belum diterapkan"). The
 * rules take them only from its approver, each matching its count.
 */
export async function applyOpnameHandler(
  input: z.output<typeof applyOpnameInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ opnameId: string; adjusted: number }>> {
  const plan = (
    await ctx.query(opnameApprovalPlanQuery, { opnameId: input.opnameId, missingAsZero: false })
  ).rows[0];
  if (plan === undefined) throw notFound(input.opnameId);
  if (plan.stage !== 'approved') throw invalid('opnameId', 'not approved');
  return {
    ops: adjustmentOps(ctx, input.opnameId, plan),
    result: { opnameId: input.opnameId, adjusted: plan.adjustments.length },
  };
}

// ── cancel ─────────────────────────────────────────────────────────────────────────────────────

export const rejectOpnameInput = z
  .object({ opnameId: z.string().min(1), note: zOptionalText(MAX_OPNAME_NOTE) })
  .strict();

/** Cancel the opname: nothing moves, and the store may start another. */
export async function rejectOpnameHandler(
  input: z.output<typeof rejectOpnameInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ opnameId: string }>> {
  await loadSheet(ctx, input.opnameId);
  return {
    ops: [
      ctx.op({
        type: INVENTORY_OP.opnameRejected,
        entityType: INVENTORY_OPNAME_ENTITY,
        entityId: input.opnameId,
        payload: { note: input.note },
      }),
    ],
    result: { opnameId: input.opnameId },
  };
}
