// "Belum ada harga": the repairs this store did lately on phones the price list does not price, with
// what the counter charged for them, so the owner fills the list from the work that comes in. Each
// gap is one repair type, grade and phone; its suggested price is the middle of what the store
// charged when that repair was the servisan's only one (a servisan with two repairs has no price
// for each). Only whoever changes the list reads it.
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';

import { REPAIR_PERMISSION } from './constants.js';
import { catalogKeys, phoneKey } from './device-models.js';
import type { RecordedRepairType } from './intake-options.js';
import { parseModels } from './price-rows.js';
import type { RepairDatabase } from './schema.js';

type Qctx = QueryContext<RepairDatabase>;

/** How far back a gap is looked for by default: a season of a store's work. */
export const PRICE_GAP_DAYS = 90;
/** The most gaps listed: the ones that come in most, which the owner fills first. */
export const PRICE_GAPS_MAX = 100;

export interface PriceGapRow {
  /** `type|grade|phone`, the gap's own id. */
  readonly id: string;
  readonly repairType: string;
  readonly grade: string | null;
  /** The phone as the counter wrote it most often. */
  readonly brand: string;
  readonly model: string;
  /** How many servisan had this repair on this phone. */
  readonly count: number;
  /** The middle of what was charged when it was the servisan's only repair; null when never. */
  readonly suggested: number | null;
  readonly lastAt: number;
}

export const priceGapsInput = z.object({ since: z.number().int().nonnegative() }).strict();

function keysOf(brand: string, model: string): string[] {
  return catalogKeys(brand, model).filter((key) => key !== '');
}

function middle(amounts: readonly number[]): number | null {
  if (amounts.length === 0) return null;
  const sorted = [...amounts].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  // An even count takes the lower of the two middles: a suggestion never rounds a price up.
  return sorted.length % 2 === 1 ? sorted[mid]! : sorted[mid - 1]!;
}

/** A servisan as the gaps read it: its phone, repairs, when it came in and what it charged. */
export interface GapTicket {
  readonly id: string;
  readonly brand: string;
  readonly model: string;
  readonly types: readonly Pick<RecordedRepairType, 'item' | 'grade'>[];
  readonly createdAt: number;
  /** Its parts and labour. */
  readonly charged: number;
}

/**
 * The repairs on phones the list does not price, the most common first. `listed` says whether the
 * list prices a repair at a grade for the phone of this `phoneKey`.
 */
export function priceGaps(
  tickets: readonly GapTicket[],
  listed: (phone: string, repairType: string, grade: string | null) => boolean,
): PriceGapRow[] {
  const gaps = new Map<
    string,
    {
      repairType: string;
      grade: string | null;
      phones: Map<string, { brand: string; model: string; n: number }>;
      count: number;
      alone: number[];
      lastAt: number;
    }
  >();
  for (const ticket of tickets) {
    const phone = phoneKey(ticket.brand, ticket.model);
    if (phone === '') continue;
    const types = ticket.types;
    for (const type of types) {
      const grade = type.grade?.item ?? null;
      if (listed(phone, type.item, grade)) continue;
      const id = `${type.item}|${grade ?? ''}|${phone}`;
      const gap = gaps.get(id) ?? {
        repairType: type.item,
        grade,
        phones: new Map(),
        count: 0,
        alone: [] as number[],
        lastAt: 0,
      };
      const written = `${ticket.brand.trim()} ${ticket.model.trim()}`;
      const spelling = gap.phones.get(written) ?? {
        brand: ticket.brand.trim(),
        model: ticket.model.trim(),
        n: 0,
      };
      spelling.n += 1;
      gap.phones.set(written, spelling);
      gap.count += 1;
      gap.lastAt = Math.max(gap.lastAt, ticket.createdAt);
      if (types.length === 1 && ticket.charged > 0) gap.alone.push(ticket.charged);
      gaps.set(id, gap);
    }
  }
  return [...gaps]
    .map(([id, gap]): PriceGapRow => {
      const phone = [...gap.phones.values()].sort((a, b) => b.n - a.n)[0]!;
      return {
        id,
        repairType: gap.repairType,
        grade: gap.grade,
        brand: phone.brand,
        model: phone.model,
        count: gap.count,
        suggested: middle(gap.alone),
        lastAt: gap.lastAt,
      };
    })
    .sort(
      (a, b) =>
        b.count - a.count ||
        `${a.brand} ${a.model}`.localeCompare(`${b.brand} ${b.model}`) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, PRICE_GAPS_MAX);
}

export async function priceGapsHandler(
  input: z.output<typeof priceGapsInput>,
  qctx: Qctx,
): Promise<QueryPage<PriceGapRow>> {
  const { db, tenantId, storeId } = qctx;
  if (storeId === null) return { rows: [], nextCursor: null };
  const tickets = await db
    .selectFrom('repairTickets')
    .select(['id', 'deviceBrand', 'deviceModel', 'repairTypesJson', 'createdAt'])
    .where('tenantId', '=', tenantId)
    .where('storeId', '=', storeId)
    .where('createdAt', '>=', input.since)
    .where('claimOfTicketId', 'is', null)
    .where('outcome', '!=', 'cancelled')
    .execute();
  if (tickets.length === 0) return { rows: [], nextCursor: null };

  // What the list prices, by phone key: the repair types and grades it has a row for.
  const allKeys = [...new Set(tickets.flatMap((t) => keysOf(t.deviceBrand, t.deviceModel)))];
  const priced = new Set<string>();
  for (let at = 0; at < allKeys.length; at += 500) {
    const rows = await db
      .selectFrom('repairPriceModels as m')
      .innerJoin('repairPrices as p', 'p.id', 'm.priceId')
      .select(['p.modelsJson', 'p.repairType', 'p.grade'])
      .where('m.tenantId', '=', tenantId)
      .where('p.tenantId', '=', tenantId)
      .where('p.removed', '=', 0)
      .where('m.modelKey', 'in', allKeys.slice(at, at + 500))
      .execute();
    for (const row of rows) {
      for (const model of parseModels(row.modelsJson)) {
        priced.add(`${phoneKey(model.brand, model.model)}|${row.repairType}|${row.grade ?? ''}`);
      }
    }
  }
  const listed = (phone: string, type: string, grade: string | null): boolean =>
    priced.has(`${phone}|${type}|`) || (grade !== null && priced.has(`${phone}|${type}|${grade}`));

  // What each servisan charged: its parts and labour.
  const charges = new Map<string, number>();
  for (let at = 0; at < tickets.length; at += 500) {
    const rows = await db
      .selectFrom('repairQuoteLines')
      .select(['ticketId', 'amount'])
      .where('tenantId', '=', tenantId)
      .where(
        'ticketId',
        'in',
        tickets.slice(at, at + 500).map((t) => t.id),
      )
      .where('status', 'in', ['intake', 'applied'])
      .where('amount', '>', 0)
      .execute();
    for (const row of rows)
      charges.set(row.ticketId, (charges.get(row.ticketId) ?? 0) + row.amount);
  }

  const rows = priceGaps(
    tickets.map((ticket) => ({
      id: ticket.id,
      brand: ticket.deviceBrand,
      model: ticket.deviceModel,
      types: JSON.parse(ticket.repairTypesJson) as RecordedRepairType[],
      createdAt: ticket.createdAt,
      charged: charges.get(ticket.id) ?? 0,
    })),
    listed,
  );
  return { rows, nextCursor: null };
}

export const priceGapsQuery = {
  name: 'priceGaps',
  permission: REPAIR_PERMISSION.managePrices,
  input: priceGapsInput,
  handler: priceGapsHandler,
} as const;
