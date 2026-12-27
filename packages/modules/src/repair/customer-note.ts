// The note staff keep on a customer ("minta ditelepon setelah jam 5"): one text for the customer, whichever
// of their records it was written on. Any counter reads and changes it; the customer never sees it.
import { z } from 'zod';

import {
  DomainError,
  type CommandContext,
  type CommandHandlerResult,
  type QueryContext,
  type QueryPage,
} from '@bolusi/core';

import { customerRecords } from '../shared/same-customer.js';

import { REPAIR_CUSTOMER_ENTITY, REPAIR_OP, REPAIR_PERMISSION } from './constants.js';
import { customerNotedPayload } from './operations.js';
import type { RepairDatabase } from './schema.js';

export interface CustomerNoteRow {
  /** The record the customer is kept under. */
  readonly customerId: string;
  /** Null while nothing is noted. */
  readonly note: string | null;
  /** The records that say something, to be put together when the note is saved. */
  readonly notedOn: readonly string[];
}

export const customerNoteInput = z.object({ customerId: z.string().min(1) }).strict();

/** One note out of what each of a customer's records says, the kept record's first. */
export function joinNotes(notes: readonly (string | null)[]): string | null {
  const said = [...new Set(notes.flatMap((note) => (note === null || note === '' ? [] : [note])))];
  return said.length === 0 ? null : said.join('\n');
}

async function customerNoteHandler(
  input: z.output<typeof customerNoteInput>,
  qctx: QueryContext<RepairDatabase>,
): Promise<QueryPage<CustomerNoteRow>> {
  const storeId = qctx.storeId ?? '';
  const mine = (await customerRecords(qctx.db, storeId)).all(input.customerId);
  const rows = await qctx.db
    .selectFrom('repairCustomers')
    .select(['id', 'note'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .where('id', 'in', [...mine])
    .execute();
  const noted = mine.flatMap((id) => rows.filter((row) => row.id === id && row.note !== null));
  return {
    rows: rows.some((row) => row.id === mine[0])
      ? [
          {
            customerId: mine[0]!,
            note: joinNotes(noted.map((row) => row.note)),
            notedOn: noted.map((row) => row.id),
          },
        ]
      : [],
    nextCursor: null,
  };
}

export const customerNoteQuery = {
  name: 'customerNote',
  permission: REPAIR_PERMISSION.read,
  input: customerNoteInput,
  handler: customerNoteHandler,
} as const;

export const noteCustomerInput = customerNoteInput.extend({
  note: customerNotedPayload.shape.note,
});

/** "Catatan pelanggan": the note as it reads from now on, on the kept record alone. */
export async function noteCustomerHandler(
  input: z.output<typeof noteCustomerInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ customerId: string }>> {
  const [was] = (await ctx.query(customerNoteQuery, { customerId: input.customerId })).rows;
  if (was === undefined) {
    throw new DomainError(
      'ENTITY_NOT_FOUND',
      { entityType: REPAIR_CUSTOMER_ENTITY, entityId: input.customerId },
      'no such customer at this store',
    );
  }
  if ((was.note ?? '') === input.note) {
    throw new DomainError(
      'VALIDATION_FAILED',
      { field: 'note', issue: 'nothing changed' },
      'the note reads the same',
    );
  }
  const noted = (entityId: string, note: string) =>
    ctx.op({
      type: REPAIR_OP.customerNoted,
      entityType: REPAIR_CUSTOMER_ENTITY,
      entityId,
      payload: { note },
    });
  return {
    ops: [
      noted(was.customerId, input.note),
      ...was.notedOn.filter((id) => id !== was.customerId).map((id) => noted(id, '')),
    ],
    result: { customerId: was.customerId },
  };
}
