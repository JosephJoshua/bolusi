// The repair price list as the screens read it: the business's rows with what this store charges,
// found by phone with the shared fuzzy search ("samsng a12" finds the A12's prices), or narrowed to
// one repair type. Every staff member who sees servisan reads it, so the counter can answer "berapa
// ganti LCD A12?" without opening an intake.
import { sql, type RawBuilder } from 'kysely';
import { z } from 'zod';

import {
  searchIndexFor,
  shopSynonyms,
  type ChangedEntities,
  type QueryContext,
  type QueryPage,
  type ReadonlyProjectionDb,
  type SearchDocument,
  type SearchScope,
  type SearchSource,
} from '@bolusi/core';

import { REPAIR_PERMISSION, REPAIR_PRICE_ENTITY, REPAIR_TABLE } from './constants.js';
import {
  modelNumbersMatch,
  parseModels,
  priceModelLabel,
  priceRows,
  pricesForModels,
  toPriceRow,
  type PriceModel,
  type PriceRow,
} from './price-rows.js';
import { MAX_PRICE_MODELS, zOptionId } from './operations.js';
import { readIntakeOptionSettings } from './queries.js';
import { zPartFit } from '../inventory/operations.js';
import type { RepairDatabase } from './schema.js';
import { phoneSearchText } from '../shared/model-key.js';
import { searchPhones } from './device-models.js';

type Qctx = QueryContext<RepairDatabase>;
type Db = ReadonlyProjectionDb<RepairDatabase>;

export { priceModelLabel, type PriceModel, type PriceRow };

// ── search ─────────────────────────────────────────────────────────────────────────────────────

/** SQLite caps bound parameters; a big sync can change thousands of rows at once. */
const CHUNK = 500;

function searchRows(db: Db, scope: SearchScope) {
  return db
    .selectFrom('repairPrices')
    .select(['id', 'modelsJson'])
    .where('tenantId', '=', scope.tenantId)
    .where('removed', '=', 0);
}

type SearchRow = Awaited<ReturnType<ReturnType<typeof searchRows>['execute']>>[number];

/** A row as the fuzzy search sees it: its phones. */
export function priceDocument(row: {
  readonly id: string;
  readonly models: readonly PriceModel[];
}): SearchDocument {
  return {
    id: row.id,
    text: row.models.map((model) => phoneSearchText(priceModelLabel(model))),
    // A phone's model and its codes ("Galaxy A15", "A15"): a search that is exactly one lists only
    // the rows that carry it, not the A12 or C15 a typo away.
    codes: row.models.flatMap(({ model }) => [
      model,
      ...model.split(/\s+/).filter((word) => /\d/.test(word) && /[a-z]/i.test(word)),
    ]),
    rank: 1,
  };
}

const documentOf = (row: SearchRow): SearchDocument =>
  priceDocument({ id: row.id, models: parseModels(row.modelsJson) });

export const priceSearchSource: SearchSource<RepairDatabase> = {
  name: 'repair.prices',
  tables: [REPAIR_TABLE.prices],
  entityTypes: [REPAIR_PRICE_ENTITY],
  async loadAll(db, scope) {
    return (await searchRows(db, scope).execute()).map(documentOf);
  },
  async loadChanged(db, scope, changed: ChangedEntities) {
    const ids = changed.get(REPAIR_PRICE_ENTITY) ?? [];
    const found: SearchDocument[] = [];
    for (let i = 0; i < ids.length; i += CHUNK) {
      const rows = await searchRows(db, scope)
        .where('id', 'in', ids.slice(i, i + CHUNK))
        .execute();
      found.push(...rows.map(documentOf));
    }
    return { documents: found, checked: ids };
  },
};

// ── priceList ──────────────────────────────────────────────────────────────────────────────────

/** The PC's sheet holds the whole list at once; a phone pages through it. */
export const MAX_PRICE_PAGE = 5000;
const MAX_SEARCH_WINDOW = 5000;

export const priceListInput = z
  .object({
    /** Phones typed to find, fuzzily; '' lists every row. */
    text: z.string().max(200).default(''),
    /** Only this repair type's rows. */
    repairType: zOptionId.nullable().default(null),
    /** Leave out the repair types this store hides, as the counter quotes only what it offers. */
    storeOnly: z.boolean().default(false),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(MAX_PRICE_PAGE).default(50),
  })
  .strict();

/** A column's position in one of the owner's lists; null or a value off the list goes last. */
function listOrder(column: RawBuilder<unknown>, items: readonly { readonly id: string }[]) {
  return items.length === 0
    ? sql<number>`0`
    : sql<number>`CASE ${column} ${sql.join(
        items.map((item, i) => sql`WHEN ${item.id} THEN ${i}`),
        sql` `,
      )} ELSE ${items.length} END`;
}

/**
 * The list's rows with this store's prices: ranked by how well their phones match the text, or with
 * no text by repair type, then phone, then grade (each in its list's order), so a type's rows read together.
 */
export async function priceListHandler(
  input: z.output<typeof priceListInput>,
  qctx: Qctx,
): Promise<QueryPage<PriceRow>> {
  let query = priceRows(qctx);
  if (input.repairType !== null) query = query.where('p.repairType', '=', input.repairType);
  if (input.storeOnly && qctx.storeId !== null) {
    const hidden = (await readIntakeOptionSettings(qctx.db, qctx.tenantId, qctx.storeId)).hidden
      .repairTypes;
    if (hidden.length > 0) query = query.where('p.repairType', 'not in', hidden);
  }

  if (input.text.trim() !== '') {
    // The filter drops hits the index ranked, so the window widens until it holds the page.
    const index = await searchIndexFor(qctx, priceSearchSource);
    const synonyms = await shopSynonyms(qctx);
    const wanted = input.offset + input.limit + 1;
    let window = wanted;
    let ranked: PriceRow[] = [];
    for (;;) {
      const ids = searchPhones(input.text, (text) => index.search(text, window, synonyms)).map(
        (hit) => hit.id,
      );
      if (ids.length === 0) return { rows: [], nextCursor: null };
      const found = new Map<string, PriceRow>();
      for (let i = 0; i < ids.length; i += CHUNK) {
        const rows = await query.where('p.id', 'in', ids.slice(i, i + CHUNK)).execute();
        for (const row of rows) found.set(row.id, toPriceRow(row));
      }
      ranked = ids.flatMap((id) => {
        const row = found.get(id);
        return row !== undefined && modelNumbersMatch(row.models, input.text) ? [row] : [];
      });
      if (ranked.length >= wanted || ids.length < window || window >= MAX_SEARCH_WINDOW) break;
      window = Math.min(window * 4, MAX_SEARCH_WINDOW);
    }
    const page = ranked.slice(input.offset, input.offset + input.limit);
    const more = ranked.length > input.offset + input.limit;
    return { rows: page, nextCursor: more ? String(input.offset + input.limit) : null };
  }

  // The business's repair types in the order its list has them, as the intake offers them.
  const { lists } = await readIntakeOptionSettings(qctx.db, qctx.tenantId, null);
  const typeOrder = listOrder(sql`p.repair_type`, lists.repairTypes);
  const gradeOrder = listOrder(sql`p.grade`, lists.grades);
  const rows = await query
    .orderBy(typeOrder)
    .orderBy('p.repairType')
    .orderBy(sql`lower(p.models_json)`)
    .orderBy(gradeOrder)
    .orderBy('p.id')
    .limit(input.limit + 1)
    .offset(input.offset)
    .execute();
  const more = rows.length > input.limit;
  return {
    rows: rows.slice(0, input.limit).map(toPriceRow),
    nextCursor: more ? String(input.offset + input.limit) : null,
  };
}

export const priceListQuery = {
  name: 'priceList',
  permission: REPAIR_PERMISSION.read,
  input: priceListInput,
  handler: priceListHandler,
} as const;

// ── pricesForModels ────────────────────────────────────────────────────────────────────────────

export const pricesForModelsInput = z
  .object({
    models: z.array(zPartFit).min(1).max(MAX_PRICE_MODELS),
    repairType: zOptionId.nullable().default(null),
  })
  .strict();

/**
 * The rows that price any of these phones, however each was written ("Samsung A12" is the
 * catalog's "Galaxy A12", `catalogKeys`): the prices a servisan's phone is quoted from, and the
 * rows a new one would repeat. An exact comparison on purpose: it decides which phone a price is
 * for, not what a search finds.
 */
export async function pricesForModelsHandler(
  input: z.output<typeof pricesForModelsInput>,
  qctx: Qctx,
): Promise<QueryPage<PriceRow>> {
  return { rows: await pricesForModels(qctx, input.models, input.repairType), nextCursor: null };
}

export const pricesForModelsQuery = {
  name: 'pricesForModels',
  permission: REPAIR_PERMISSION.read,
  input: pricesForModelsInput,
  handler: pricesForModelsHandler,
} as const;
