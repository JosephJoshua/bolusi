// Price changes filled in by Tanya AI (docs/ai.md, "Drafted actions"): which prices of the servisan
// price list or of the goods the person means, what each is now and what it becomes. The new price is
// worked out here, never by the model, by the rule of the price list's own "Ubah harga". The device
// shows old beside new and saves with the form's own command.
import type { TenantDb } from '@bolusi/db-server';
import {
  adjustAmount,
  adjustReady,
  parseModels,
  PERCENT_ROUNDING,
  priceModelsText,
  pricesForModels,
  REPAIR_PERMISSION,
  sameModelAnySpelling,
  type PriceAdjust,
  type PriceModel,
} from '@bolusi/modules/repair';
import { loadPrices, priceKey, SALES_PERMISSION } from '@bolusi/modules/sales';
import {
  AI_DRAFT_MAX_RP,
  AI_PRICES_DRAFT_MAX_ROWS,
  type RepairPricesDraft,
  type SalesPricesDraft,
} from '@bolusi/schemas';
import { sql } from 'kysely';

import { wordsIn } from './catalog.js';
import { offeredRepairs } from './intake-draft.js';
import { ToolRefusal, type AskPerson, type ToolRun } from './tool-kit.js';

/** How one price moves, as the model passes it. */
export interface AskedStep {
  readonly how: 'set' | 'raise' | 'lower';
  readonly amountRp?: number | undefined;
  readonly percent?: number | undefined;
}

export interface AskedRepairPrice extends AskedStep {
  readonly repairId?: string | undefined;
  readonly gradeId?: string | undefined;
  readonly phones?: readonly PriceModel[] | undefined;
}

export interface AskedGoodsPrice extends AskedStep {
  readonly item: string;
  readonly every?: boolean | undefined;
  readonly category?: string | undefined;
}

type PricesOf = 'business' | 'store';

/** What a price change is worked out with: who asks, their words, and the changes made before. */
export type PricesRun = Pick<ToolRun, 'db' | 'person' | 'said' | 'earlier'>;
export interface PricesAsked<C> {
  readonly changes: readonly C[];
  readonly thisStoreOnly?: boolean | undefined;
  readonly corrects: boolean;
}

/** Words that keep a price to one store, and those that name every one of them. */
const SAYS_STORE = /\b(?:toko|cabang|sini|store|outlet)\b/i;
const EVERY_STORE =
  /\b(?:semua|seluruh|setiap|tiap|all|every)\s+(?:toko|cabang|store|outlet)s?\b/gi;

/**
 * Whose prices the person changes: the business's list where they may, unless they said only this
 * store; else what their store charges. The model saying so is not enough.
 */
function pricesOf(
  { person, said }: PricesRun,
  permissions: { readonly business: string; readonly store: string },
  storeAlone: boolean,
): PricesOf {
  const business = person.holds(permissions.business, person.storeId);
  const store = person.holds(permissions.store, person.storeId);
  const thisStoreOnly = storeAlone && SAYS_STORE.test(said.replace(EVERY_STORE, ''));
  if (business && !(thisStoreOnly && store)) {
    if (thisStoreOnly) {
      throw new ToolRefusal('This person may change the price of every store, not of one store.');
    }
    return 'business';
  }
  if (store) return 'store';
  throw new ToolRefusal('This person is not allowed to change prices.');
}

const whichOf = (readings: readonly string[]): ToolRefusal =>
  new ToolRefusal(`That may be any of these: ${readings.join('; ')}. Ask back which one.`);

function stepOf(asked: AskedStep): PriceAdjust {
  if (asked.how === 'set' && asked.amountRp === undefined) {
    throw new ToolRefusal('Pass amountRp, the new price they said.');
  }
  if ((asked.amountRp === undefined) === (asked.percent === undefined)) {
    throw new ToolRefusal('Pass either amountRp or percent.');
  }
  const step: PriceAdjust =
    asked.amountRp !== undefined
      ? { mode: asked.how, unit: 'rupiah', value: asked.amountRp }
      : { mode: asked.how, unit: 'percent', value: asked.percent! };
  if (!adjustReady(step)) throw new ToolRefusal('That is not a price or a change of one.');
  return step;
}

/** Goods are cheaper than repairs, so a percentage of one lands on smaller steps, as Umum's do. */
const goodsStep = (exact: number): number => (exact >= 10_000 ? 500 : 100);
const repairStep = (): number => PERCENT_ROUNDING;

/** What a price becomes. A percentage is rounded, but never the other way or to no change. */
function moved(
  before: number,
  step: PriceAdjust,
  name: string,
  roundTo: (exact: number) => number,
): number {
  let after = adjustAmount(before, step);
  if (step.mode !== 'set' && step.unit === 'percent') {
    const up = step.mode === 'raise';
    const exact = (before * (100 + (up ? step.value : -step.value))) / 100;
    const to = roundTo(exact);
    const nearest = Math.round(exact / to) * to;
    const kept = up ? nearest > before : nearest < before;
    after = kept ? nearest : (up ? Math.ceil(exact / to) : Math.floor(exact / to)) * to;
  }
  if (after === null || after < 1 || after > AI_DRAFT_MAX_RP) {
    throw new ToolRefusal(`${name} would cost nothing, or more than allowed.`);
  }
  return after;
}

/**
 * What a change counts from: the price now, but a correction of a change already saved ("eh, 15%
 * saja") counts from the price before that one, never on top of it.
 */
function countedFrom(
  now: number,
  corrects: boolean,
  earlier: readonly { readonly beforeRp: number | null; readonly afterRp: number }[],
): number {
  const saved = corrects ? earlier.find((row) => row.afterRp === now) : undefined;
  return saved?.beforeRp ?? now;
}

/** The rows a change leaves different, refused where there are none or too many to read through. */
function changedRows<R extends { readonly beforeRp: number | null; readonly afterRp: number }>(
  rows: ReadonlyMap<string, R>,
  screen: string,
): R[] {
  const changed = [...rows.values()].filter((row) => row.beforeRp !== row.afterRp);
  if (changed.length === 0) throw new ToolRefusal('Those prices are that already.');
  if (changed.length > AI_PRICES_DRAFT_MAX_ROWS) {
    throw new ToolRefusal(
      `That changes ${String(changed.length)} prices, more than the ${String(AI_PRICES_DRAFT_MAX_ROWS)} one card holds. Tell them to use ${screen}, or to name fewer.`,
    );
  }
  return changed;
}

async function storesNamed(db: TenantDb, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const stores = await db
    .selectFrom('stores')
    .select('name')
    .where('id', 'in', [...new Set(ids)])
    .orderBy('name')
    .execute();
  return stores.map((store) => store.name);
}

/** "Oppo A57" of the brand Oppo is the A57: the list names the brand before it. */
function phoneOf({ brand, model }: PriceModel): PriceModel {
  const maker = brand.trim().replace(/\s+/g, ' ');
  const name = model.trim().replace(/\s+/g, ' ');
  const branded = maker !== '' && name.toLowerCase().startsWith(`${maker.toLowerCase()} `);
  return { brand: maker, model: branded ? name.slice(maker.length + 1) : name };
}

/** Prices of the servisan price list, changed as asked. */
export async function draftedRepairPrices(
  on: PricesRun,
  asked: PricesAsked<AskedRepairPrice>,
): Promise<RepairPricesDraft> {
  const { db, person } = on;
  const of = pricesOf(
    on,
    { business: REPAIR_PERMISSION.managePrices, store: REPAIR_PERMISSION.setStorePrices },
    asked.thisStoreOnly === true,
  );
  // A store prices the repairs it offers; the business's list holds those a store hides too.
  const repairs =
    of === 'store' ? (person.repairs ?? []) : await offeredRepairs(db, person.tenantId, null);
  const before = on.earlier.flatMap((draft) => (draft.kind === 'repair.prices' ? draft.rows : []));
  const scope = { db: db as never, tenantId: person.tenantId, storeId: person.storeId };
  const rows = new Map<string, RepairPricesDraft['rows'][number]>();
  for (const one of asked.changes) {
    const step = stepOf(one);
    const type = repairs.find((repair) => repair.id === one.repairId);
    if (one.repairId !== undefined && type === undefined) {
      throw new ToolRefusal('repairId must be one of the repairs listed.');
    }
    const grade = type?.grades.find((each) => each.id === one.gradeId);
    if (one.gradeId !== undefined && grade === undefined) {
      throw new ToolRefusal('gradeId must be one of the grades that repair is listed with.');
    }
    const phones = (one.phones ?? []).map(phoneOf).filter((phone) => phone.model !== '');
    const all =
      phones.length > 0
        ? await pricesForModels(scope, phones, type?.id ?? null)
        : await everyPrice(db, person, type?.id ?? null);
    const found = all.filter(
      (row) =>
        (grade === undefined || row.grade === grade.id) &&
        (of === 'business' || repairs.some((repair) => repair.id === row.repairType)),
    );
    const nameOf = (typeId: string, gradeId: string | null): string => {
      const repair = repairs.find((each) => each.id === typeId);
      const graded = repair?.grades.find((each) => each.id === gradeId);
      const name = repair?.name ?? typeId;
      return gradeId === null ? name : `${name} (${graded?.name ?? gradeId})`;
    };
    // One new price for a phone whose repair is priced by grade: which grade is the person's to say.
    if (one.how === 'set' && phones.length > 0 && one.gradeId === undefined) {
      const graded = found.some((row) => row.grade !== null) ? (type?.grades ?? []) : [];
      const readings = new Set([
        ...found.map((row) => nameOf(row.repairType, row.grade)),
        ...graded.map((each) => nameOf(type!.id, each.id)),
      ]);
      if (readings.size > 1) throw whichOf([...readings]);
    }
    const missing = phones.filter(
      (phone) =>
        !found.some((row) => row.models.some((model) => sameModelAnySpelling(model, phone))),
    );
    if (found.length === 0 && missing.length === 0) {
      throw new ToolRefusal('The price list has no such price to change.');
    }
    if (missing.length > 0) {
      const unpriced = priceModelsText(missing);
      if (one.how !== 'set') {
        throw new ToolRefusal(`The price list has no such price for ${unpriced} to change.`);
      }
      if (type === undefined) throw new ToolRefusal('Name the repair this price is for.');
      if (of === 'store') {
        throw new ToolRefusal(
          `The price list has no such price for ${unpriced} yet, and only the main owner may add one.`,
        );
      }
      rows.set(`${type.id}:${grade?.id ?? ''}:${unpriced}`, {
        priceId: null,
        typeId: type.id,
        gradeId: grade?.id ?? null,
        name: nameOf(type.id, grade?.id ?? null),
        models: missing,
        beforeRp: null,
        afterRp: moved(1, step, type.name, repairStep),
      });
    }
    for (const row of found) {
      const name = nameOf(row.repairType, row.grade);
      const beforeRp = of === 'business' ? row.listAmount : row.amount;
      rows.set(row.id, {
        priceId: row.id,
        typeId: row.repairType,
        gradeId: row.grade,
        name,
        models: row.models.map(({ brand, model }) => ({ brand, model })),
        beforeRp,
        afterRp: moved(
          countedFrom(
            beforeRp,
            asked.corrects,
            before.filter((earlier) => earlier.priceId === row.id),
          ),
          step,
          name,
          repairStep,
        ),
      });
    }
  }
  const changed = changedRows(rows, 'Servisan, Daftar harga, "Ubah harga"');
  const ids = changed.flatMap((row) => row.priceId ?? []);
  const apart =
    of === 'store' || ids.length === 0
      ? []
      : await db
          .selectFrom('repairStorePrices')
          .select('storeId')
          .where('priceId', 'in', ids)
          .execute();
  return {
    kind: 'repair.prices',
    of,
    rows: changed,
    apart: await storesNamed(
      db,
      apart.map((row) => row.storeId),
    ),
  };
}

/** Every price of the list, or of one repair, with what this store charges. */
async function everyPrice(db: TenantDb, person: AskPerson, typeId: string | null) {
  let query = db
    .selectFrom('repairPrices as p')
    .leftJoin('repairStorePrices as s', (join) =>
      join.onRef('s.priceId', '=', 'p.id').on('s.storeId', '=', person.storeId),
    )
    .select(['p.id', 'p.repairType', 'p.grade', 'p.modelsJson', 'p.amount', 's.amount as own'])
    .where('p.removed', '=', 0);
  if (typeId !== null) query = query.where('p.repairType', '=', typeId);
  return (await query.orderBy('p.repairType').orderBy('p.modelsJson').execute()).map((row) => ({
    id: row.id,
    repairType: row.repairType,
    grade: row.grade,
    models: parseModels(row.modelsJson),
    listAmount: Number(row.amount),
    amount: Number(row.own ?? row.amount),
  }));
}

/** Umum's name until the business names it. */
const UMUM_NAME = 'Umum';
/** How many items a name may stand for before it is asked which. */
const READINGS = 5;

/** Sell prices of goods, changed as asked. An option is priced with the rest of its product. */
export async function draftedGoodsPrices(
  on: PricesRun,
  asked: PricesAsked<AskedGoodsPrice>,
): Promise<SalesPricesDraft> {
  const { db, person } = on;
  const of = pricesOf(
    on,
    { business: SALES_PERMISSION.setPrices, store: SALES_PERMISSION.setStorePrices },
    asked.thisStoreOnly === true,
  );
  const before = on.earlier.flatMap((draft) => (draft.kind === 'sales.prices' ? draft.rows : []));
  const saved = await db
    .selectFrom('salesPriceCategories')
    .select(['id', 'name'])
    .where('archived', '=', 0)
    .orderBy('position')
    .execute();
  // Umum is there before its list is ever saved.
  const umum = saved.find((each) => each.id === person.tenantId) ?? {
    id: person.tenantId,
    name: UMUM_NAME,
  };
  const categories = [umum, ...saved.filter((each) => each !== umum)];
  const rows = new Map<string, SalesPricesDraft['rows'][number]>();
  for (const one of asked.changes) {
    const step = stepOf(one);
    const wanted = one.category?.trim().toLowerCase() ?? '';
    const category =
      wanted === '' ? umum : categories.find((each) => each.name.toLowerCase() === wanted);
    if (category === undefined) {
      throw new ToolRefusal(
        `No such price category. They are: ${categories.map((each) => each.name).join(', ')}.`,
      );
    }
    const words = one.item.trim();
    const items =
      words === ''
        ? []
        : await db
            .selectFrom('inventoryItems')
            .select(['id', 'name', 'productId'])
            .where('archived', '=', 0)
            .where(wordsIn(sql.ref('name'), words))
            .orderBy(sql`lower(name) = lower(${words})`, 'desc')
            .orderBy(sql`length(name)`)
            .orderBy('name')
            .execute();
    const exact = items.filter((item) => item.name.toLowerCase() === words.toLowerCase());
    const meant = one.every === true || exact.length === 0 ? items : exact;
    if (meant.length === 0) throw new ToolRefusal(`No item is called "${words}".`);
    const prices = await loadPrices(
      db as never,
      { tenantId: person.tenantId, storeId: of === 'store' ? person.storeId : null },
      meant.map((item) => item.id),
    );
    // The options of one product share its price, but for one the business prices apart.
    const pricedAs = new Map<string, { itemId: string; productId: string | null; name: string }>();
    for (const { id, name, productId } of meant) {
      const apart =
        productId !== null &&
        [prices.list, prices.store].some((own) => own.has(priceKey(id, category.id)));
      if (apart && of === 'store') {
        // A store's price of the product would stand over this option's own.
        if (one.every === true) continue;
        throw new ToolRefusal(
          `${name} is priced apart from its other options: its price is changed in Barang.`,
        );
      }
      const shared = productId === null || apart ? null : productId;
      const key = shared ?? id;
      if (!pricedAs.has(key)) pricedAs.set(key, { itemId: id, productId: shared, name });
    }
    if (one.every !== true && pricedAs.size > 1) {
      throw whichOf(items.slice(0, READINGS).map((item) => item.name));
    }
    for (const [key, item] of pricedAs) {
      const listed = priceKey(key, category.id);
      const beforeRp = prices.store.get(listed) ?? prices.list.get(listed) ?? null;
      if (beforeRp === null && one.how !== 'set') {
        if (one.every === true) continue;
        throw new ToolRefusal(
          `${item.name} has no price of its own for ${category.name}: ask for the new price itself.`,
        );
      }
      rows.set(`${key}:${category.id}`, {
        ...item,
        categoryId: category.id,
        categoryName: category.name,
        beforeRp,
        afterRp: moved(
          countedFrom(
            beforeRp ?? 1,
            asked.corrects,
            before.filter(
              (earlier) =>
                (earlier.productId ?? earlier.itemId) === key && earlier.categoryId === category.id,
            ),
          ),
          step,
          item.name,
          goodsStep,
        ),
      });
    }
  }
  const changed = changedRows(rows, 'Barang');
  const apart =
    of === 'store'
      ? []
      : await db
          .selectFrom('salesStorePrices')
          .select(['storeId', 'itemId', 'categoryId'])
          .where(
            'itemId',
            'in',
            changed.map((row) => row.productId ?? row.itemId),
          )
          .execute();
  return {
    kind: 'sales.prices',
    of,
    rows: changed,
    apart: await storesNamed(
      db,
      apart
        .filter((one) =>
          changed.some(
            (row) =>
              (row.productId ?? row.itemId) === one.itemId && row.categoryId === one.categoryId,
          ),
        )
        .map((one) => one.storeId),
    ),
  };
}
