// The servisan behind an intake's diagnosis hints (`intake-hints.ts`): this store's repaired
// servisan of the same phone within a year, with what each charged. Read by everyone who sees
// servisan, on the device, so the hint shows with no connection.
import { z } from 'zod';

import { shopSynonyms, type QueryContext, type QueryPage } from '@bolusi/core';

import { REPAIR_PERMISSION } from './constants.js';
import { catalogKeys } from './device-models.js';
import { HINT_DAYS, intakeHints, NO_HINTS, type IntakeHints } from './intake-hints.js';
import type { RecordedRepairType } from './intake-options.js';
import type { RepairDatabase } from './schema.js';

type Qctx = QueryContext<RepairDatabase>;

/** The most servisan of one phone read: the newest, which say most about what comes in now. */
const HINT_TICKETS_MAX = 300;

export const intakeHintsInput = z
  .object({
    brand: z.string().max(200),
    model: z.string().max(200),
    complaint: z.string().max(2000),
    now: z.number().int().nonnegative(),
  })
  .strict();

export async function intakeHintsHandler(
  input: z.output<typeof intakeHintsInput>,
  qctx: Qctx,
): Promise<QueryPage<IntakeHints>> {
  const { db, tenantId, storeId } = qctx;
  const none = { rows: [NO_HINTS], nextCursor: null };
  if (storeId === null || input.model.trim() === '' || input.complaint.trim() === '') return none;
  // The same phone however it was written ("Samsung A14", "Samsung Galaxy A14").
  const keys = new Set(catalogKeys(input.brand, input.model).filter((key) => key !== ''));
  const words = input.model.trim().toLowerCase().split(/\s+/);
  const modelWord = (words.find((word) => /\d/.test(word)) ?? words[words.length - 1]!).replace(
    /[%_\\]/g,
    '',
  );
  const rows = await db
    .selectFrom('repairTickets')
    .select(['id', 'deviceBrand', 'deviceModel', 'complaint', 'repairTypesJson'])
    .where('tenantId', '=', tenantId)
    .where('storeId', '=', storeId)
    .where('createdAt', '>=', input.now - HINT_DAYS * 86_400_000)
    .where('claimOfTicketId', 'is', null)
    .where('outcome', '=', 'repaired')
    // Narrowed in the database to models that carry this one's number ("a14"), so a year of a
    // busy store's servisan is not read for one phone; the keys below decide.
    .where((eb) => eb(eb.fn<string>('lower', ['deviceModel']), 'like', `%${modelWord}%`))
    .orderBy('createdAt', 'desc')
    .limit(HINT_TICKETS_MAX * 4)
    .execute();
  const same = rows
    .filter((row) => catalogKeys(row.deviceBrand, row.deviceModel).some((key) => keys.has(key)))
    .slice(0, HINT_TICKETS_MAX);
  if (same.length === 0) return none;

  const charges = new Map<string, number>();
  const lines = await db
    .selectFrom('repairQuoteLines')
    .select(['ticketId', 'amount'])
    .where('tenantId', '=', tenantId)
    .where(
      'ticketId',
      'in',
      same.map((row) => row.id),
    )
    .where('status', 'in', ['intake', 'applied'])
    .where('amount', '>', 0)
    .execute();
  for (const line of lines) {
    charges.set(line.ticketId, (charges.get(line.ticketId) ?? 0) + line.amount);
  }
  const hints = intakeHints(
    same.map((row) => ({
      complaint: row.complaint,
      types: JSON.parse(row.repairTypesJson) as RecordedRepairType[],
      charged: charges.get(row.id) ?? 0,
    })),
    input.complaint,
    await shopSynonyms(qctx),
  );
  return { rows: [hints], nextCursor: null };
}

export const intakeHintsQuery = {
  name: 'intakeHints',
  permission: REPAIR_PERMISSION.read,
  input: intakeHintsInput,
  handler: intakeHintsHandler,
} as const;
