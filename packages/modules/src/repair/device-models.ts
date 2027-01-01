// Phone models to suggest at intake: the crawled catalog (with photos) plus the models this store
// has already taken in, so a phone missing from the catalog is suggested after its first intake.
//
// Found with the shared fuzzy search (core search/), so "samsng a55", "redmi note13" or a maker
// code like "A556" all find their model. The catalog is ~13k rows and changes only when the device
// downloads a new page of it; learned models change with every intake. Both are kept in one
// in-memory index per store (live-index.ts): a catalog download marks the whole index stale (it
// reports the `phone_models` table), an intake reloads just its own model.
import { z } from 'zod';

import { zPhoneSpecs, type PhoneSpecs } from '@bolusi/schemas';

import {
  type QueryContext,
  type QueryPage,
  type ReadonlyProjectionDb,
  type SearchDocument,
  searchIndexFor,
  type SearchScope,
  type SearchSource,
  shopSynonyms,
} from '@bolusi/core';

import { REPAIR_PERMISSION, REPAIR_TABLE, REPAIR_TICKET_ENTITY } from './constants.js';
import type { RepairDatabase } from './schema.js';

import {
  brandMakers,
  compactModel,
  modelLookupKeys,
  phoneKey,
  phoneSearchText,
  plusInWords,
  silent4g,
  storedModelKey,
  without4g,
} from '../shared/model-key.js';

export { phoneKey };

export const PHONE_MODELS_TABLE = 'phone_models';

type Db = ReadonlyProjectionDb<RepairDatabase>;

export type DeviceModelKind = 'phone' | 'tablet' | 'watch';

export interface DeviceModelPhoto {
  readonly modelId: number;
  readonly sha256: string;
}

export interface DeviceModelRow {
  /** Stable within this device: `c:<catalog id>` or `l:<brand and model as typed>`. */
  readonly key: string;
  readonly brand: string;
  /** What goes in the ticket's model field: `Galaxy A55`. */
  readonly model: string;
  /** Null for a model learned from an intake. */
  readonly kind: DeviceModelKind | null;
  readonly announcedYear: number | null;
  readonly photo: DeviceModelPhoto | null;
  /** The spec sheet, from `findDeviceModel` only (search rows leave it empty), or a learned model. */
  readonly specs: PhoneSpecs;
  /** True when it came from this store's own intakes, not the catalog. */
  readonly learned: boolean;
}

/** Letters and digits only, lower case: how two spellings of one model are told apart. */
const compact = compactModel;

/** Whether two brand-and-model spellings are the same model ("samsung" "a-55" = "Samsung" "A55"). */
export function sameDeviceModel(
  a: { readonly brand: string; readonly model: string },
  b: { readonly brand: string; readonly model: string },
): boolean {
  const key = compact(a.brand, a.model);
  return key !== '' && key === compact(b.brand, b.model);
}

/**
 * The ways staff may write a catalog model: with or without the brand, and without the series
 * word GSMArena puts first ("Samsung A55" for "Samsung Galaxy A55"). An intake whose brand and
 * model compact to one of these is that catalog model, so it is not suggested twice. This is an
 * exact comparison on purpose: it decides identity, not what a search finds.
 */
export function catalogKeys(brand: string, name: string): string[] {
  return spellings(brand, name).map((parts) => compact(...parts));
}

/** With the brand, without it, and without the series word. */
function spellings(brand: string, name: string): readonly (readonly string[])[] {
  const tail = name.trim().split(/\s+/).slice(1).join(' ');
  return [[brand, name], [name], ...(tail === '' ? [] : [[brand, tail]])];
}

/** The keys a price row's phone is stored under (`storedModelKey`), one per `catalogKeys` way. */
export function storedCatalogKeys(brand: string, name: string): string[] {
  return spellings(brand, name)
    .map((parts) => storedModelKey(...parts))
    .filter((key) => key !== '');
}

/** The stored keys a phone's price rows may be under; `samePhone` then decides which are its. */
export function catalogLookupKeys(brand: string, name: string): string[] {
  const plain = without4g(name);
  // However it is spelled and whichever maker is said, with a "4G" at the end or without.
  const names = [name, phoneSearchText(name)].flatMap((one) => [one, without4g(one)]);
  return [
    ...new Set(
      brandMakers(brand).flatMap((maker) =>
        [...new Set([...names, `${plain} 4G`])]
          .flatMap((one) => spellings(maker, one))
          .flatMap((parts) => modelLookupKeys(...parts))
          .filter((key) => key !== ''),
      ),
    ),
  ];
}

/** Whether two spellings name one phone, for its price (`phoneKey`). */
export function samePhone(
  a: { readonly brand: string; readonly model: string },
  b: { readonly brand: string; readonly model: string },
): boolean {
  const key = phoneKey(a.brand, a.model);
  return key !== '' && key === phoneKey(b.brand, b.model);
}

/**
 * Whether two brand-and-model spellings may be one phone, written any of the ways `catalogKeys`
 * allows ("Samsung" "A54" and "Samsung" "Galaxy A54"): a servisan typed before intake stored the
 * catalog's spelling still matches the same phone named the catalog's way now. It also takes some
 * phones for each other (Redmi 12 and Xiaomi 12), so a price never goes by it: `samePhone`.
 */
export function sameModelAnySpelling(
  a: { readonly brand: string; readonly model: string },
  b: { readonly brand: string; readonly model: string },
): boolean {
  const keys = new Set(catalogKeys(a.brand, a.model).filter((key) => key !== ''));
  return samePhone(a, b) || catalogKeys(b.brand, b.model).some((key) => keys.has(key));
}

/**
 * The ways the catalog may write a phone staff name: as typed, with its shorthand written out, and
 * with the maker a series word stands for ("iPhone" "iPhone 11" is Apple's).
 */
function typedKeys(brand: string, model: string): ReadonlySet<string> {
  const names = [model, phoneSearchText(model)];
  const makers = brandMakers(brand);
  return new Set(
    [
      ...makers.flatMap((maker) => names.map((name) => compact(maker, name))),
      // The series word said as the brand is in the name already.
      ...(makers.length > 1 ? names.map((name) => compact(name)) : []),
    ].filter((key) => key !== ''),
  );
}

/**
 * The phones of `rows` a typed name is one of: written so, or, when none is, the same but for a
 * "4G" at its end that says nothing of them ("A13 4G" is the A13, never the A13 5G).
 */
export function namedInCatalog<T extends { readonly brand: string; readonly name: string }>(
  rows: readonly T[],
  brand: string,
  model: string,
): T[] {
  const named = (as: string): T[] => {
    const wanted = typedKeys(brand, as);
    return rows.filter((row) => catalogKeys(row.brand, row.name).some((key) => wanted.has(key)));
  };
  const exact = named(model);
  const plain = without4g(model);
  if (exact.length > 0 || plain === model) return exact;
  return named(plain).filter((row) => silent4g({ brand: row.brand, model: row.name }));
}

/** What `search` finds for a typed phone; "A13 4G" also finds what "A13" does, after it. */
export function searchPhones<T extends { readonly id: string }>(
  text: string,
  search: (text: string) => readonly T[],
): T[] {
  const typed = phoneSearchText(text);
  const hits = search(typed);
  const plain = without4g(typed);
  if (plain === typed) return [...hits];
  const seen = new Set(hits.map((hit) => hit.id));
  return [...hits, ...search(plain).filter((hit) => !seen.has(hit.id))];
}

const CATALOG_PREFIX = 'c:';
const LEARNED_PREFIX = 'l:';

function learnedKey(brand: string, model: string): string {
  return LEARNED_PREFIX + JSON.stringify([brand.trim(), model.trim()]);
}

function parseLearnedKey(key: string): [string, string] | null {
  try {
    const value: unknown = JSON.parse(key.slice(LEARNED_PREFIX.length));
    return Array.isArray(value) && value.length === 2 ? (value as [string, string]) : null;
  } catch {
    return null;
  }
}

function catalogRows(db: Db) {
  return db
    .selectFrom('phoneModels')
    .select(['id', 'brand', 'name', 'kind', 'announcedYear', 'modelCodes', 'photoSha256']);
}

/** The stored spec sheet, or none when it does not read as one (it came over the wire as JSON). */
function parseSpecs(text: string): PhoneSpecs {
  try {
    const parsed = zPhoneSpecs.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

type CatalogRow = Awaited<ReturnType<ReturnType<typeof catalogRows>['execute']>>[number];

function catalogDocument(row: CatalogRow): SearchDocument {
  return {
    id: CATALOG_PREFIX + String(row.id),
    text: [row.brand, plusInWords(row.name)],
    codes: row.modelCodes === '' ? [] : row.modelCodes.split(','),
    codesNameOthers: true,
    // Newer models first among equal matches: those are the ones that come in.
    rank: row.announcedYear ?? 0,
  };
}

function intakeModels(db: Db, scope: SearchScope) {
  return db
    .selectFrom('repairTickets')
    .select(['deviceBrand', 'deviceModel', 'createdAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId);
}

type IntakeModel = { deviceBrand: string; deviceModel: string; createdAt: number };

/** One document per model the store took in that the catalog does not have, latest spelling. */
function learnedDocuments(
  intakes: readonly IntakeModel[],
  covered: ReadonlySet<string>,
): SearchDocument[] {
  const latest = new Map<string, IntakeModel>();
  for (const intake of intakes) {
    const { deviceBrand: brand, deviceModel: model } = intake;
    const key = compact(brand, model);
    if (key === '') continue;
    const known = [
      model,
      ...(silent4g({ brand, model: without4g(model) }) ? [without4g(model)] : []),
    ];
    if (known.some((one) => [...typedKeys(brand, one)].some((way) => covered.has(way)))) continue;
    const seen = latest.get(key);
    if (seen === undefined || Number(intake.createdAt) > Number(seen.createdAt)) {
      latest.set(key, intake);
    }
  }
  return [...latest.values()].map((intake) => ({
    id: learnedKey(intake.deviceBrand, intake.deviceModel),
    text: [intake.deviceBrand, phoneSearchText(intake.deviceModel)],
    // Rank by year like the catalog does; a model the store saw lately counts as this year's.
    rank: new Date(Number(intake.createdAt)).getUTCFullYear(),
  }));
}

async function coveredKeys(db: Db, brands?: readonly string[]): Promise<Set<string>> {
  let query = db.selectFrom('phoneModels').select(['brand', 'name']);
  if (brands !== undefined) {
    if (brands.length === 0) return new Set();
    query = query.where((eb) => eb(eb.fn('lower', ['brand']), 'in', brands.flatMap(brandMakers)));
  }
  const keys = new Set<string>();
  for (const row of await query.execute()) {
    for (const key of catalogKeys(row.brand, row.name)) keys.add(key);
  }
  return keys;
}

export const deviceModelSearchSource: SearchSource<RepairDatabase> = {
  name: 'repair.deviceModels',
  tables: [PHONE_MODELS_TABLE, REPAIR_TABLE.tickets],
  entityTypes: [REPAIR_TICKET_ENTITY],
  async loadAll(db, scope) {
    const catalog = await catalogRows(db).execute();
    const covered = new Set<string>();
    for (const row of catalog) for (const key of catalogKeys(row.brand, row.name)) covered.add(key);
    return [
      ...catalog.map(catalogDocument),
      ...learnedDocuments(await intakeModels(db, scope).execute(), covered),
    ];
  },
  async loadChanged(db, scope, changed) {
    const ticketIds = changed.get(REPAIR_TICKET_ENTITY) ?? [];
    if (ticketIds.length === 0) return { documents: [], checked: [] };
    const intakes: IntakeModel[] = [];
    for (let i = 0; i < ticketIds.length; i += 500) {
      intakes.push(
        ...(await intakeModels(db, scope)
          .where('id', 'in', ticketIds.slice(i, i + 500))
          .execute()),
      );
    }
    // A learned model is never removed by a later change: once seen, it stays a suggestion.
    const covered = await coveredKeys(db, [...new Set(intakes.map((i) => i.deviceBrand))]);
    return { documents: learnedDocuments(intakes, covered), checked: [] };
  },
};

export const searchDeviceModelsInput = z
  .object({
    text: z.string().max(200),
    limit: z.number().int().min(1).max(20).default(6),
  })
  .strict();

export type SearchDeviceModelsInput = z.infer<typeof searchDeviceModelsInput>;

function toRow(row: CatalogRow, specs: PhoneSpecs = {}): DeviceModelRow {
  return {
    key: CATALOG_PREFIX + String(row.id),
    brand: row.brand,
    model: row.name,
    kind: row.kind as DeviceModelKind,
    announcedYear: row.announcedYear,
    photo: row.photoSha256 === null ? null : { modelId: row.id, sha256: row.photoSha256 },
    specs,
    learned: false,
  };
}

export async function searchDeviceModelsHandler(
  input: SearchDeviceModelsInput,
  qctx: QueryContext<RepairDatabase>,
): Promise<QueryPage<DeviceModelRow>> {
  const index = await searchIndexFor(qctx, deviceModelSearchSource);
  // A few extra hits, since two spellings of one learned model may both be indexed.
  const synonyms = await shopSynonyms(qctx);
  const keys = searchPhones(input.text, (text) =>
    index.search(text, input.limit + 4, synonyms),
  ).map((hit) => hit.id);
  const catalogIds = keys
    .filter((key) => key.startsWith(CATALOG_PREFIX))
    .map((key) => Number(key.slice(CATALOG_PREFIX.length)));
  const catalog = new Map(
    catalogIds.length === 0
      ? []
      : (await catalogRows(qctx.db).where('id', 'in', catalogIds).execute()).map((row) => [
          CATALOG_PREFIX + String(row.id),
          toRow(row),
        ]),
  );
  const rows: DeviceModelRow[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    let row: DeviceModelRow | undefined;
    if (key.startsWith(LEARNED_PREFIX)) {
      const parsed = parseLearnedKey(key);
      if (parsed !== null) {
        row = {
          key,
          brand: parsed[0],
          model: parsed[1],
          kind: null,
          announcedYear: null,
          photo: null,
          specs: {},
          learned: true,
        };
      }
    } else {
      row = catalog.get(key);
    }
    if (row === undefined) continue;
    const identity = compact(row.brand, row.model);
    if (seen.has(identity)) continue;
    seen.add(identity);
    rows.push(row);
    if (rows.length === input.limit) break;
  }
  return { rows, nextCursor: null };
}

export const searchDeviceModelsQuery = {
  name: 'searchDeviceModels',
  permission: REPAIR_PERMISSION.intake,
  input: searchDeviceModelsInput,
  handler: searchDeviceModelsHandler,
} as const;

export const findDeviceModelInput = z
  .object({ brand: z.string().max(100), model: z.string().max(200) })
  .strict();

export type FindDeviceModelInput = z.infer<typeof findDeviceModelInput>;

/** How many search hits a brand-less lookup checks for an exact spelling. */
const BRANDLESS_CANDIDATES = 10;

/**
 * The catalog model a brand and model name are, with its specs: for the ticket's photo and spec
 * sheet, and for filling in the brand at intake. An exact match on the compacted spelling (see
 * `catalogKeys`), never a near miss. With no brand, the model name must name exactly one catalog
 * model ("Galaxy A55", "Samsung A55", "iPhone 13"); one that several brands share finds nothing.
 */
export async function findDeviceModelHandler(
  input: FindDeviceModelInput,
  qctx: QueryContext<RepairDatabase>,
): Promise<QueryPage<DeviceModelRow>> {
  const brand = input.brand.trim();
  const wanted = compact(brand, input.model);
  const key = phoneKey(brand, input.model);
  if (compact(input.model) === '') return { rows: [], nextCursor: null };
  const select = () => catalogRows(qctx.db).select('specs');
  let matches;
  if (brand !== '') {
    const candidates = await select()
      .where((eb) => eb(eb.fn('lower', ['brand']), 'in', brandMakers(brand)))
      .orderBy('announcedYear', 'desc')
      .execute();
    matches = namedInCatalog(candidates, brand, input.model);
  } else {
    // The search index narrows 13k models to a few, so typing is not a table scan per key press.
    const index = await searchIndexFor(qctx, deviceModelSearchSource);
    const synonyms = await shopSynonyms(qctx);
    const ids = searchPhones(input.model, (text) =>
      index.search(text, BRANDLESS_CANDIDATES, synonyms),
    )
      .filter((hit) => hit.id.startsWith(CATALOG_PREFIX))
      .map((hit) => Number(hit.id.slice(CATALOG_PREFIX.length)));
    const candidates = ids.length === 0 ? [] : await select().where('id', 'in', ids).execute();
    matches = namedInCatalog(candidates, brand, input.model);
    if (matches.length > 1) return { rows: [], nextCursor: null };
  }
  // A name that is one model exactly is that model, before one that only ends the same way
  // ("Xiaomi 12" is not the Redmi 12).
  const match =
    matches.find((row) => compact(row.brand, row.name) === wanted) ??
    matches.find((row) => phoneKey(row.brand, row.name) === key) ??
    matches[0];
  return {
    rows: match === undefined ? [] : [toRow(match, parseSpecs(match.specs))],
    nextCursor: null,
  };
}

export const findDeviceModelQuery = {
  name: 'findDeviceModel',
  permission: REPAIR_PERMISSION.read,
  input: findDeviceModelInput,
  handler: findDeviceModelHandler,
} as const;
