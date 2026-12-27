// The stock opname op types (product-scope.md, "Stock opname"). Each is store-scoped. Counts are
// their own entities, so several people counting offline on phones and the PC never collide; the
// opname's own record carries its stages. Stock moves only when an approval posts
// `inventory.opname_stock_adjusted`, one movement per part that differs, as of when it was counted.
import { z } from 'zod';

import type { OperationDeclaration } from '@bolusi/core';
import { zMediaRef, zUuidV7 } from '@bolusi/schemas';

import { zOptionalPayloadText } from '../../shared/optional-text.js';
import {
  INVENTORY_MOVEMENT_ENTITY,
  INVENTORY_OP,
  INVENTORY_OPNAME_COUNT_ENTITY,
  INVENTORY_OPNAME_ENTITY,
  INVENTORY_OPNAME_SHEET_ENTITY,
  INVENTORY_PERMISSION,
  MAX_COUNTED_QTY,
  MAX_OPNAME_CATEGORIES,
} from '../constants.js';
import type { InventoryDatabase } from '../schema.js';
import {
  opnameApprovedApplier,
  opnameCountedApplier,
  opnameRecountAskedApplier,
  opnameRejectedApplier,
  opnameSheetPhotographedApplier,
  opnameSheetPrintedApplier,
  opnameStartedApplier,
  opnameStockAdjustedApplier,
  opnameSubmittedApplier,
} from './applier.js';
import {
  opnameApprovedRule,
  opnameCountedRule,
  opnameRecountAskedRule,
  opnameRejectedRule,
  opnameSheetPhotographedRule,
  opnameSheetPrintedRule,
  opnameStartedRule,
  opnameStockAdjustedRule,
  opnameSubmittedRule,
} from './rules.js';

export const MAX_OPNAME_NOTE = 500;
/** The most parts one recount ask sends back. */
export const MAX_RECOUNT_PARTS = 500;

/** `SO-K7Q-0001`: the starting device's code and its own counter. */
export const OPNAME_NUMBER_PATTERN = /^SO-[0-9A-Z]{3}-\d{4,9}$/;

const zTime = z.number().int().min(0);
const zQty = z.number().int().min(0).max(MAX_COUNTED_QTY);

export const opnameStartedPayload = z
  .object({
    opnameNumber: z.string().regex(OPNAME_NUMBER_PATTERN),
    /** Null for the whole store. */
    categoryIds: z
      .array(zUuidV7)
      .min(1)
      .max(MAX_OPNAME_CATEGORIES)
      .refine((ids) => new Set(ids).size === ids.length, { message: 'a category twice' })
      .nullable(),
    note: zOptionalPayloadText(MAX_OPNAME_NOTE),
  })
  .strict();

export const opnameSheetPrintedPayload = z.object({ opnameId: zUuidV7 }).strict();

export const opnameSheetPhotographedPayload = z
  .object({ opnameId: zUuidV7, photo: zMediaRef })
  .strict();

export const opnameCountedPayload = z
  .object({
    opnameId: zUuidV7,
    itemId: zUuidV7,
    counted: zQty,
    /** The sheet it was counted on, or null when counted on this device. */
    sheetId: zUuidV7.nullable(),
    /** A sheet's count: when the sheet was printed (the rule checks). Null: this op's own time. */
    countedAt: zTime.nullable(),
    /** A count of the part's Rusak pieces; absent for its usable stock. */
    rusak: z.literal(true).optional(),
  })
  .strict()
  .refine((payload) => (payload.sheetId === null) === (payload.countedAt === null), {
    message: 'countedAt goes with a sheet',
  });

export const opnameSubmittedPayload = z.object({}).strict();

export const opnameRecountAskedPayload = z
  .object({
    /** Each part sent back, with who made its latest count: they may not count it again. */
    lines: z
      .array(z.object({ itemId: zUuidV7, fromUser: zUuidV7.nullable() }).strict())
      .min(1)
      .max(MAX_RECOUNT_PARTS)
      .refine((lines) => new Set(lines.map((line) => line.itemId)).size === lines.length, {
        message: 'a part twice',
      }),
    note: zOptionalPayloadText(MAX_OPNAME_NOTE),
  })
  .strict();

export const opnameApprovedPayload = z
  .object({
    /** True when parts nobody counted are set to 0. */
    missingAsZero: z.boolean(),
    note: zOptionalPayloadText(MAX_OPNAME_NOTE),
    /** How many stock changes follow it: the rule checks, so a change left out shows. */
    adjusted: z.number().int().min(0),
  })
  .strict();

export const opnameRejectedPayload = z
  .object({ note: zOptionalPayloadText(MAX_OPNAME_NOTE) })
  .strict();

export const opnameStockAdjustedPayload = z
  .object({
    itemId: zUuidV7,
    opnameId: zUuidV7,
    /** The opname's number, filed with the movement for lists. */
    label: z.string().regex(OPNAME_NUMBER_PATTERN),
    counted: zQty,
    /** What the approving device showed the store had then; history only, as a count's. */
    expected: z.number().int().min(-MAX_COUNTED_QTY).max(MAX_COUNTED_QTY),
    /** When it was counted: the movement stands as of then, so later moves still apply. */
    countedAt: zTime,
    /** Sets the part's Rusak pieces; absent for its usable stock. */
    rusak: z.literal(true).optional(),
  })
  .strict();

const P = INVENTORY_PERMISSION;

export const OPNAME_OPERATIONS: Readonly<Record<string, OperationDeclaration<InventoryDatabase>>> =
  {
    [INVENTORY_OP.opnameStarted]: {
      schemaVersion: 1,
      payload: opnameStartedPayload,
      reversal: 'Closed by inventory.opname_rejected; nothing moves until it is approved.',
      apply: opnameStartedApplier,
      rule: opnameStartedRule,
      permission: P.manageOpname,
      read: P.read,
      entityType: INVENTORY_OPNAME_ENTITY,
    },
    [INVENTORY_OP.opnameSheetPrinted]: {
      schemaVersion: 1,
      payload: opnameSheetPrintedPayload,
      reversal: 'None needed: a sheet only fixes when its counts are judged.',
      apply: opnameSheetPrintedApplier,
      rule: opnameSheetPrintedRule,
      permission: P.count,
      read: P.read,
      entityType: INVENTORY_OPNAME_SHEET_ENTITY,
    },
    [INVENTORY_OP.opnameCounted]: {
      schemaVersion: 1,
      payload: opnameCountedPayload,
      reversal: 'Replaced by another inventory.opname_counted of the same part.',
      apply: opnameCountedApplier,
      rule: opnameCountedRule,
      permission: P.count,
      read: P.read,
      entityType: INVENTORY_OPNAME_COUNT_ENTITY,
    },
    [INVENTORY_OP.opnameSheetPhotographed]: {
      schemaVersion: 1,
      payload: opnameSheetPhotographedPayload,
      reversal: 'Not reversible: the photo is evidence of what was counted and is never removed.',
      apply: opnameSheetPhotographedApplier,
      rule: opnameSheetPhotographedRule,
      permission: P.count,
      read: P.read,
      entityType: INVENTORY_OPNAME_SHEET_ENTITY,
    },
    [INVENTORY_OP.opnameSubmitted]: {
      schemaVersion: 1,
      payload: opnameSubmittedPayload,
      reversal: 'Reopened for chosen parts by inventory.opname_recount_asked.',
      apply: opnameSubmittedApplier,
      rule: opnameSubmittedRule,
      permission: P.count,
      read: P.read,
      entityType: INVENTORY_OPNAME_ENTITY,
    },
    [INVENTORY_OP.opnameRecountAsked]: {
      schemaVersion: 1,
      payload: opnameRecountAskedPayload,
      reversal: 'Done once someone else counts the parts again.',
      apply: opnameRecountAskedApplier,
      rule: opnameRecountAskedRule,
      permission: P.manageOpname,
      read: P.read,
      entityType: INVENTORY_OPNAME_ENTITY,
    },
    [INVENTORY_OP.opnameApproved]: {
      // Approving a store's finished count is the owner's decision, made visiting it too.
      anyStore: true,
      schemaVersion: 1,
      payload: opnameApprovedPayload,
      reversal: 'Final: a later count or opname corrects the stock.',
      apply: opnameApprovedApplier,
      rule: opnameApprovedRule,
      permission: P.approveOpname,
      read: P.read,
      entityType: INVENTORY_OPNAME_ENTITY,
    },
    [INVENTORY_OP.opnameRejected]: {
      schemaVersion: 1,
      payload: opnameRejectedPayload,
      reversal: 'Final: the store starts another opname.',
      apply: opnameRejectedApplier,
      rule: opnameRejectedRule,
      permission: P.manageOpname,
      read: P.read,
      entityType: INVENTORY_OPNAME_ENTITY,
    },
    [INVENTORY_OP.opnameStockAdjusted]: {
      // Written with the approval, or applying it later: the counting was done at the store.
      anyStore: true,
      schemaVersion: 1,
      payload: opnameStockAdjustedPayload,
      reversal: 'Corrected by a later count of the same part.',
      apply: opnameStockAdjustedApplier,
      rule: opnameStockAdjustedRule,
      permission: P.approveOpname,
      read: P.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
    },
  };
