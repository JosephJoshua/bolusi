// A price row as every reader takes it: the business's row with what this store charges, and the
// rows that price a phone, read by the price list's queries and by the servisan rules alike.
import type { QueryContext } from '@bolusi/core';

import { namesModelNumbers, saysModelNumber, writtenPhoneKey } from '../shared/model-key.js';
import { catalogLookupKeys, samePhone } from './device-models.js';
import type { RepairDatabase } from './schema.js';

type Qctx = Pick<QueryContext<RepairDatabase>, 'db' | 'tenantId' | 'storeId'>;

export interface PriceModel {
  readonly brand: string;
  readonly model: string;
}

export interface PriceRow {
  readonly id: string;
  readonly repairType: string;
  /** The part grade's id on the owner's `grades` list; null when the row names none. */
  readonly grade: string | null;
  readonly models: readonly PriceModel[];
  /** The business's price. */
  readonly listAmount: number;
  /** What this store charges instead; null when it charges the list's price. */
  readonly storeAmount: number | null;
  /** What this store charges: its own price, else the list's. */
  readonly amount: number;
  readonly updatedAt: number;
}

/** "Samsung Galaxy A12", or the model alone when it was typed without a brand. */
export function priceModelLabel(model: PriceModel): string {
  return `${model.brand} ${model.model}`.trim();
}

/**
 * Whether a row prices the phone a search names by its model numbers: each number typed is one of
 * a phone's on the row, exactly. A typo in a name still finds the row ("samsng a12"), but "A57"
 * never finds the A5s or A7: a price quoted for the wrong phone is worse than none.
 */
export function modelNumbersMatch(models: readonly PriceModel[], text: string): boolean {
  if (!saysModelNumber(text)) return true;
  return models.some((model) => namesModelNumbers(model, text));
}

export function parseModels(text: string): PriceModel[] {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? (value as PriceModel[]) : [];
  } catch {
    return [];
  }
}

export function priceRows(qctx: Qctx) {
  return qctx.db
    .selectFrom('repairPrices as p')
    .leftJoin('repairStorePrices as s', (join) =>
      join.onRef('s.priceId', '=', 'p.id').on('s.storeId', '=', qctx.storeId ?? ''),
    )
    .select([
      'p.id',
      'p.repairType',
      'p.grade',
      'p.modelsJson',
      'p.amount',
      'p.updatedAt',
      's.amount as storeAmount',
      's.updatedAt as storeUpdatedAt',
    ])
    .where('p.tenantId', '=', qctx.tenantId)
    .where('p.removed', '=', 0);
}

type ListedRow = Awaited<ReturnType<ReturnType<typeof priceRows>['execute']>>[number];

export function toPriceRow(row: ListedRow): PriceRow {
  const listAmount = Number(row.amount);
  const storeAmount = row.storeAmount === null ? null : Number(row.storeAmount);
  return {
    id: row.id,
    repairType: row.repairType,
    grade: row.grade,
    models: parseModels(row.modelsJson),
    listAmount,
    storeAmount,
    amount: storeAmount ?? listAmount,
    updatedAt: Number(row.updatedAt),
  };
}

/**
 * The rows that price any of these phones (`samePhone`). A list with a row of its own for the name
 * as written ("A13 4G" beside "A13") prices that phone's repair by that row alone.
 */
export function rowsForPhones<
  T extends { readonly repairType: string; readonly models: readonly PriceModel[] },
>(rows: readonly T[], phones: readonly PriceModel[]): T[] {
  const written = (one: PriceModel): string => writtenPhoneKey(one.brand, one.model);
  const keep = new Set<T>();
  for (const phone of phones) {
    const own = rows.filter((row) => row.models.some((one) => samePhone(one, phone)));
    const asked = written(phone);
    const exact = own.filter((row) => row.models.some((one) => written(one) === asked));
    const separate = new Set(exact.map((row) => row.repairType));
    for (const row of own) {
      if (!separate.has(row.repairType) || exact.includes(row)) keep.add(row);
    }
  }
  return rows.filter((row) => keep.has(row));
}

/**
 * This store's rows for these phones, each with when it last changed (its store price too): the
 * servisan rules price a repair from the rows as they stood when it was priced.
 */
export async function pricesForModels(
  qctx: Qctx,
  models: readonly PriceModel[],
  repairType: string | null = null,
): Promise<(PriceRow & { readonly changedAt: number })[]> {
  const keys = [...new Set(models.flatMap((m) => catalogLookupKeys(m.brand, m.model)))];
  if (keys.length === 0) return [];
  let query = priceRows(qctx).where((eb) =>
    eb(
      'p.id',
      'in',
      eb
        .selectFrom('repairPriceModels')
        .select('priceId')
        .where('tenantId', '=', qctx.tenantId)
        .where('modelKey', 'in', keys),
    ),
  );
  if (repairType !== null) query = query.where('p.repairType', '=', repairType);
  const rows = await query.orderBy('p.repairType').orderBy('p.grade').orderBy('p.id').execute();
  // The keys only narrow the read: they take a Redmi 12 for the Xiaomi 12, an S10+ for the S10.
  return rowsForPhones(
    rows.map((row) => ({
      ...toPriceRow(row),
      changedAt: Math.max(Number(row.updatedAt), Number(row.storeUpdatedAt ?? 0)),
    })),
    models,
  );
}
