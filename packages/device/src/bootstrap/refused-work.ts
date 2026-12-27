// "Isi lagi" on Status data: an intake or a sale the server refused, as the form it was saved from,
// so nobody types it a second time. Read from the person's own signed ops of that one step.
import type { ClientDatabase } from '@bolusi/db-client';
import { markPartRedone, markRefusalsRedone, mediaRefsInPayload } from '@bolusi/core';
import { MONEY_OP } from '@bolusi/modules/money';
import {
  REPAIR_OP,
  refusedIntakeDraft,
  type Refill,
  type TicketDetailRow,
} from '@bolusi/modules/repair';
import { refusedCart, REFUSED_SALE_NOT_REFILLED, SALES_OP } from '@bolusi/modules/sales';
import type { SignedOperation } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

import { knownMedia } from '../media/queue.js';
import { payloadOf } from './refused-stock-subjects.js';

const REFILLABLE: readonly string[] = [REPAIR_OP.ticketOpened, SALES_OP.saleRecorded];

/** Whether an op of this type opens a record that "Isi lagi" can fill in again. */
export const isRefillable = (type: string): boolean => REFILLABLE.includes(type);

/**
 * A refused intake or sale saved again settles its refusal (core `markRefusalsRedone`); the money taken
 * with it only once money is entered again.
 */
export async function settleRedone(
  db: Kysely<ClientDatabase>,
  op: SignedOperation,
  at: number,
): Promise<void> {
  const ops = db as unknown as Parameters<typeof markRefusalsRedone>[0];
  if (isRefillable(op.type)) {
    await markRefusalsRedone(ops, op, at, [MONEY_OP.paymentReceived]);
  } else if (op.type === MONEY_OP.paymentReceived) {
    const { document } = op.payload as { readonly document: { readonly id: string } };
    const { type, userId, timestamp } = op;
    const payment = { type, userId, timestampMs: timestamp };
    await markPartRedone(ops, payment, document.id, REFILLABLE, at);
  }
}

/** Whether saving `row` again saves all of its step (`step`: the types refused with it). */
export const refillsWhole = (type: string, step: readonly string[]): boolean =>
  isRefillable(type) && !step.some((other) => REFUSED_SALE_NOT_REFILLED.includes(other));

/** Null when the op is not this person's refused intake or sale, or cannot be filled in again. */
export async function readRefill(
  db: Kysely<ClientDatabase>,
  userId: string,
  opId: string,
  ticketOf: (ticketId: string) => Promise<TicketDetailRow | null>,
  now: number,
): Promise<Refill | null> {
  const lead = await db
    .selectFrom('operations')
    .select(['type', 'entityId', 'timestampMs'])
    .where('id', '=', opId)
    .where('userId', '=', userId)
    .where('syncStatus', '=', 'rejected')
    .executeTakeFirst();
  if (lead === undefined) return null;
  const rows = await db
    .selectFrom('operations')
    .select(['type', 'entityId', 'signedCoreJcs'])
    .where('userId', '=', userId)
    .where('timestampMs', '=', lead.timestampMs)
    .where('syncStatus', '=', 'rejected')
    .orderBy('seq')
    .execute();
  const step = rows.map(({ type, entityId, signedCoreJcs }) => ({
    type,
    entityId,
    payload: (payloadOf(signedCoreJcs) ?? {}) as Record<string, unknown>,
  }));
  const types = step.map(({ type }) => type);
  if (!refillsWhole(lead.type, types)) return null;
  const payload = step.find(
    ({ type, entityId }) => type === lead.type && entityId === lead.entityId,
  )?.payload;
  const customer = await customerOf(db, payload?.['customerId']);
  if (lead.type === SALES_OP.saleRecorded) {
    const cart = refusedCart({
      saleId: lead.entityId,
      payload,
      customer,
      checkout: await checkoutOf(db, lead.entityId),
    });
    return cart === null ? null : { kind: 'sale', cart };
  }
  const claimOf = payload?.['claimOf'];
  const kept = await knownMedia(
    db,
    mediaRefsInPayload(payload).map(({ mediaId }) => mediaId),
  );
  const draft = refusedIntakeDraft({
    ticketId: lead.entityId,
    step,
    customer,
    claimed: typeof claimOf === 'string' ? await ticketOf(claimOf) : null,
    kept: (mediaId) => kept.has(mediaId),
    now,
  });
  return draft === null ? null : { kind: 'intake', draft };
}

async function customerOf(db: Kysely<ClientDatabase>, id: unknown) {
  if (typeof id !== 'string') return null;
  const row = await db
    .selectFrom('repairCustomers')
    .select(['name', 'phone'])
    .where('id', '=', id)
    .executeTakeFirst();
  return row === undefined ? null : { id, ...row };
}

async function checkoutOf(db: Kysely<ClientDatabase>, id: string) {
  const row = await db
    .selectFrom('salesCheckouts')
    .select(['saleNumber', 'total'])
    .where('id', '=', id)
    .executeTakeFirst();
  return row === undefined ? null : { id, ...row };
}
