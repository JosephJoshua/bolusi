// The price list over the demo's memory, for the browser previews and the PC demo: the same rows,
// fuzzy search, exact phone match and store prices the device's queries give, over seeded rows of
// a real store's volume. Dev tooling only: no shipping screen imports it. Names here are seeded
// data, not interface copy.
import { marginOf, priceForMargin, type PricePartChoice } from './price-margins.queries.js';
import { FuzzyIndex } from '@bolusi/core';
import { demoSynonyms } from '../shared/demo-search-words.js';

import { catalogKeys } from './device-models.js';
import type { RecordedRepairType } from './intake-options.js';
import { listedRow } from './listed-quote.js';
import { modelNumbersMatch } from './price-rows.js';
import { priceDocument, type PriceModel, type PriceRow } from './prices.queries.js';
import { REPAIR_REFUSALS } from './rules.js';

type Input = Record<string, unknown>;
type Page<T> = Promise<{ rows: readonly T[]; nextCursor: string | null }>;

interface StoredPrice {
  readonly id: string;
  readonly repairType: string;
  readonly grade: string | null;
  readonly models: readonly PriceModel[];
  readonly amount: number;
  readonly updatedAt: number;
}

const m = (brand: string, ...models: string[]): PriceModel[] =>
  models.map((model) => ({ brand, model }));

/** A franchise's list: the phones that come in most, in each repair, at each part grade. */
function seedPrices(now: number): StoredPrice[] {
  const rows: [string, PriceModel[], string | null, number][] = [
    ['screen', m('Samsung', 'Galaxy A12', 'Galaxy A12s', 'Galaxy M12'), 'original', 450_000],
    ['screen', m('Samsung', 'Galaxy A12', 'Galaxy A12s', 'Galaxy M12'), 'kw', 275_000],
    ['screen', m('Samsung', 'Galaxy A14', 'Galaxy A14 5G'), 'original', 520_000],
    ['screen', m('Samsung', 'Galaxy A04', 'Galaxy A04s', 'Galaxy A04e'), 'original', 380_000],
    ['screen', m('Xiaomi', 'Redmi Note 10', 'Redmi Note 10S'), 'original', 650_000],
    ['screen', m('Xiaomi', 'Redmi Note 10', 'Redmi Note 10S'), 'kw', 350_000],
    ['screen', m('Xiaomi', 'Redmi 9A', 'Redmi 9C', 'Redmi 10A'), null, 250_000],
    ['screen', m('Oppo', 'A16', 'A16s', 'A16k', 'A54s'), 'original', 400_000],
    ['screen', m('Vivo', 'Y12', 'Y15', 'Y17', 'Y11'), null, 300_000],
    ['screen', m('Apple', 'iPhone 11'), 'original', 1_250_000],
    ['screen', m('Apple', 'iPhone 11'), 'kw', 650_000],
    ['screen', m('Apple', 'iPhone XR'), null, 750_000],
    ['screen', m('Realme', 'C11', 'C12', 'C15', 'C25'), null, 320_000],
    ['battery', m('Samsung', 'Galaxy A12', 'Galaxy A02s', 'Galaxy A03s'), 'original', 225_000],
    ['battery', m('Xiaomi', 'Redmi Note 10', 'Redmi Note 10 Pro'), null, 175_000],
    ['battery', m('Xiaomi', 'Redmi 9A', 'Redmi 9C'), null, 150_000],
    ['battery', m('Oppo', 'A5s', 'A7', 'A12'), null, 160_000],
    ['battery', m('Apple', 'iPhone 11', 'iPhone XR'), 'original', 450_000],
    ['battery', m('Apple', 'iPhone 11', 'iPhone XR'), 'oem', 375_000],
    ['chargingPort', m('Samsung', 'Galaxy A12', 'Galaxy A13', 'Galaxy A14'), null, 125_000],
    ['chargingPort', m('Xiaomi', 'Redmi 9A', 'Redmi 9C', 'Redmi 10A', 'Redmi 10C'), null, 100_000],
    ['chargingPort', m('Vivo', 'Y12', 'Y15', 'Y17'), null, 100_000],
    ['camera', m('Samsung', 'Galaxy A12'), null, 200_000],
    ['camera', m('Apple', 'iPhone 11'), null, 850_000],
    ['audio', m('Xiaomi', 'Redmi Note 10', 'Redmi 9A'), null, 90_000],
    ['buttons', m('Oppo', 'A16', 'A54s'), null, 85_000],
    ['software', m('Samsung', 'Galaxy A12', 'Galaxy A14', 'Galaxy A04'), null, 75_000],
    ['software', m('Xiaomi', 'Redmi Note 10', 'Redmi 9A', 'Redmi 10A'), null, 75_000],
    ['unlock', m('Apple', 'iPhone 11', 'iPhone XR', 'iPhone 12'), null, 350_000],
  ];
  return rows.map(([repairType, models, grade, amount], i) => ({
    id: `p-${String(i + 1)}`,
    repairType,
    grade,
    models,
    amount,
    updatedAt: now - (rows.length - i) * 3_600_000,
  }));
}

interface DemoPart {
  readonly id: string;
  readonly name: string;
  readonly code: null;
  readonly categoryId: null;
  readonly fits: string | null;
  readonly archived: false;
  readonly onHand: number;
  readonly rusak: 0;
  readonly cost: number;
}

function demoPart(
  id: string,
  name: string,
  fits: string | null,
  cost: number,
  onHand: number,
): DemoPart {
  return { id, name, code: null, categoryId: null, fits, archived: false, onHand, rusak: 0, cost };
}

/** A repair as a servisan records it, as far as the list prices it. */
type ListedType = Pick<RecordedRepairType, 'item' | 'grade'>;

/** The demo's price list: its queries and commands, merged into the repair demo's. */
export function demoPrices({
  now,
  notify,
  typeOrder,
  gradeOrder,
  everListed,
  partInBarang,
  addedParts,
}: {
  readonly now: number;
  readonly notify: () => void;
  /** The business's repair types in its list's order, which the device's query sorts by. */
  readonly typeOrder: () => readonly string[];
  /** The business's part grades in its list's order; a row with no grade comes after them. */
  readonly gradeOrder: () => readonly string[];
  /** Whether a version of the business's list ever had this repair type or grade. */
  readonly everListed: (list: 'repairTypes' | 'grades', id: string) => boolean;
  /** A part of Barang; its cost is null while none was bought. */
  readonly partInBarang: (itemId: string) => {
    readonly name: string;
    readonly archived: boolean;
    readonly cost: number | null;
  } | null;
  /** The parts added to Barang since the preview started, to pick beside the list's own. */
  readonly addedParts: () => readonly PricePartChoice[];
}): {
  readonly listPrice: (
    device: { readonly brand: string; readonly model: string },
    types: readonly ListedType[],
  ) => number;
  readonly queries: Record<string, (input: Input) => Page<unknown>>;
  readonly commands: Record<string, (input: Input) => unknown>;
} {
  let prices = seedPrices(now);
  // This store charges more for the iPhone screen than the list.
  const store = new Map<string, number>([['p-10', 1_350_000]]);
  const storeChangedAt = new Map<string, number>();
  let minted = 0;
  // The owner's minimum margin, the demo's spareparts at their cost now, and the part the demo's
  // servisan took for three rows: the A14 screen's LCD went up, so that row is under the margin.
  let marginPercent: number | null = 30;
  const items: readonly DemoPart[] = [
    demoPart(
      'd-1',
      'LCD Samsung A14 Original',
      'Samsung Galaxy A14, Samsung Galaxy A14 5G',
      430_000,
      3,
    ),
    demoPart('d-2', 'LCD Samsung A14 OLED', 'Samsung Galaxy A14', 520_000, 1),
    demoPart('d-3', 'Baterai Samsung A12 Original', 'Samsung Galaxy A12', 175_000, 5),
    demoPart(
      'd-4',
      'LCD Redmi Note 10 OEM',
      'Xiaomi Redmi Note 10, Xiaomi Redmi Note 10S',
      300_000,
      2,
    ),
    demoPart('d-5', 'LCD Redmi Note 10 Original', 'Xiaomi Redmi Note 10', 480_000, 0),
    demoPart('d-6', 'Lem B7000 15 ml', null, 20_000, 12),
  ];
  const learned = new Map<string, { itemId: string; uses: number }>([
    ['p-3', { itemId: 'd-1', uses: 4 }],
    ['p-14', { itemId: 'd-3', uses: 6 }],
    ['p-5', { itemId: 'd-4', uses: 3 }],
  ]);
  // The part someone named for a row, which wins over the learned one.
  const named = new Map<string, string>();
  const partOf = (priceId: string) => {
    const itemId = named.get(priceId) ?? learned.get(priceId)?.itemId;
    const item =
      itemId === undefined ? null : (items.find((i) => i.id === itemId) ?? partInBarang(itemId));
    if (itemId === undefined || item === null) return undefined;
    return {
      itemId,
      name: item.name,
      cost: item.cost,
      uses: named.has(priceId) ? null : (learned.get(priceId)?.uses ?? null),
    };
  };
  const kept = new Map<string, number>();
  let index: { readonly of: readonly StoredPrice[]; readonly index: FuzzyIndex } | null = null;
  const search = (): FuzzyIndex => {
    if (index?.of !== prices)
      index = { of: prices, index: new FuzzyIndex(prices.map(priceDocument)) };
    return index.index;
  };
  const row = (p: StoredPrice): PriceRow => {
    const storeAmount = store.get(p.id) ?? null;
    return {
      id: p.id,
      repairType: p.repairType,
      grade: p.grade,
      models: p.models,
      listAmount: p.amount,
      storeAmount,
      amount: storeAmount ?? p.amount,
      updatedAt: p.updatedAt,
    };
  };
  /** Rows taken off the list: a store may still have priced one before it heard. */
  const removed = new Set<string>();
  const priceNotFound = () => REPAIR_REFUSALS.refuse('priceNotFound', { code: 'ENTITY_NOT_FOUND' });
  const exists = (id: string): StoredPrice => {
    const found = prices.find((p) => p.id === id);
    if (found === undefined) throw priceNotFound();
    return found;
  };
  const sorted = (rows: readonly StoredPrice[]): StoredPrice[] => {
    const order = typeOrder();
    const grades = gradeOrder();
    const at = (type: string): number => {
      const i = order.indexOf(type);
      return i === -1 ? order.length : i;
    };
    const gradeAt = (grade: string | null): number => {
      const i = grade === null ? -1 : grades.indexOf(grade);
      return i === -1 ? grades.length : i;
    };
    return [...rows].sort(
      (a, b) =>
        at(a.repairType) - at(b.repairType) ||
        a.repairType.localeCompare(b.repairType) ||
        JSON.stringify(a.models)
          .toLowerCase()
          .localeCompare(JSON.stringify(b.models).toLowerCase()) ||
        gradeAt(a.grade) - gradeAt(b.grade),
    );
  };

  return {
    /** What the list asks for these repairs on this phone now, as the rules' floor reads it. */
    listPrice: (
      device: { readonly brand: string; readonly model: string },
      types: readonly ListedType[],
    ): number => {
      const keys = new Set(catalogKeys(device.brand, device.model).filter((k) => k !== ''));
      const fitting = prices
        .filter((p) =>
          p.models.some((model) =>
            catalogKeys(model.brand, model.model).some((key) => keys.has(key)),
          ),
        )
        .map(row);
      return types.reduce((sum, type) => {
        const grade = type.grade?.item ?? null;
        const own = listedRow(fitting, type.item, grade);
        const cheapest = fitting
          .filter((r) => r.repairType === type.item)
          .reduce<number | null>(
            (low, r) => (low === null || r.amount < low ? r.amount : low),
            null,
          );
        return sum + (own?.amount ?? (grade === null ? (cheapest ?? 0) : 0));
      }, 0);
    },
    queries: {
      priceList: (input) => {
        const text = String(input['text'] ?? '').trim();
        const type = (input['repairType'] as string | null | undefined) ?? null;
        const offset = Number(input['offset'] ?? 0);
        const limit = Number(input['limit'] ?? 50);
        const byId = new Map(prices.map((p) => [p.id, p]));
        const ordered =
          text === ''
            ? sorted(prices)
            : search()
                .search(text, prices.length, demoSynonyms())
                .flatMap((hit) => {
                  const p = byId.get(hit.id);
                  return p !== undefined && modelNumbersMatch(p.models, text) ? [p] : [];
                });
        const rows = ordered.filter((p) => type === null || p.repairType === type);
        return Promise.resolve({
          rows: rows.slice(offset, offset + limit).map(row),
          nextCursor: offset + limit < rows.length ? String(offset + limit) : null,
        });
      },
      priceMargin: () => Promise.resolve({ rows: [{ percent: marginPercent }], nextCursor: null }),
      // The same check the device runs, over the demo's own parts.
      priceMargins: () => {
        const percent = marginPercent;
        if (percent === null) return Promise.resolve({ rows: [], nextCursor: null });
        const rows = prices.flatMap((p) => {
          const part = partOf(p.id);
          if (part === undefined || part.cost === null) return [];
          if (part.cost <= (kept.get(p.id) ?? 0)) return [];
          const priced = row(p);
          const margin = marginOf(priced.amount, part.cost);
          if (margin >= percent) return [];
          return [
            {
              id: p.id,
              row: priced,
              itemId: part.itemId,
              partName: part.name,
              cost: part.cost,
              uses: part.uses,
              margin,
              suggested: priceForMargin(part.cost, percent),
              minimum: percent,
            },
          ];
        });
        return Promise.resolve({
          rows: rows.sort((a, b) => a.margin - b.margin),
          nextCursor: null,
        });
      },
      priceParts: () =>
        Promise.resolve({
          rows: prices.map((p) => {
            const part = partOf(p.id);
            return {
              id: p.id,
              row: row(p),
              part:
                part === undefined
                  ? null
                  : {
                      priceId: p.id,
                      itemId: part.itemId,
                      partName: part.name,
                      cost: part.cost,
                      uses: part.uses,
                    },
            };
          }),
          nextCursor: null,
        }),
      pricePart: (input) => {
        const priceId = String(input['priceId']);
        const part = prices.some((p) => p.id === priceId) ? partOf(priceId) : undefined;
        return Promise.resolve({
          rows:
            part === undefined
              ? []
              : [
                  {
                    priceId,
                    itemId: part.itemId,
                    partName: part.name,
                    cost: part.cost,
                    uses: part.uses,
                  },
                ],
          nextCursor: null,
        });
      },
      // The parts that fit the row's phones, or those whose name holds what was typed.
      pricePartChoices: (input) => {
        const p = exists(String(input['priceId']));
        const text = String(input['text'] ?? '')
          .trim()
          .toLowerCase();
        const rows = [...items, ...addedParts()].filter((item) =>
          text === ''
            ? p.models.some((model) => (item.fits ?? '').includes(model.model))
            : item.name.toLowerCase().includes(text),
        );
        return Promise.resolve({ rows, nextCursor: null });
      },
      pricesForModels: (input) => {
        const keysOf = (model: PriceModel) =>
          catalogKeys(model.brand, model.model).filter((k) => k !== '');
        const wanted = new Set((input['models'] as PriceModel[]).flatMap(keysOf));
        const type = (input['repairType'] as string | null | undefined) ?? null;
        return Promise.resolve({
          rows: prices
            .filter(
              (p) =>
                (type === null || p.repairType === type) &&
                p.models.some((model) => keysOf(model).some((k) => wanted.has(k))),
            )
            .map((p) => ({
              ...row(p),
              changedAt: Math.max(p.updatedAt, storeChangedAt.get(p.id) ?? 0),
            })),
          nextCursor: null,
        });
      },
    },
    commands: {
      savePrices: (input) => {
        const saved = (
          input['rows'] as (Omit<StoredPrice, 'id' | 'updatedAt'> & {
            priceId?: string;
          })[]
        ).map((r) => {
          if (!everListed('repairTypes', r.repairType)) {
            throw REPAIR_REFUSALS.refuse('priceRepairType', { code: 'VALIDATION_FAILED' });
          }
          if (r.grade !== null && !everListed('grades', r.grade)) {
            throw REPAIR_REFUSALS.refuse('priceGrade', { code: 'VALIDATION_FAILED' });
          }
          minted += 1;
          const id = r.priceId ?? `p-new-${String(minted)}`;
          return {
            id,
            repairType: r.repairType,
            grade: r.grade,
            models: r.models,
            amount: r.amount,
            updatedAt: now + minted,
          };
        });
        const ids = new Set(saved.map((p) => p.id));
        prices = [...prices.filter((p) => !ids.has(p.id)), ...saved];
        notify();
        return { priceIds: saved.map((p) => p.id) };
      },
      removePrices: (input) => {
        const ids = new Set(input['priceIds'] as string[]);
        for (const id of ids) exists(id);
        for (const id of ids) removed.add(id);
        prices = prices.filter((p) => !ids.has(p.id));
        notify();
        return null;
      },
      setPriceMargin: (input) => {
        marginPercent = (input['percent'] as number | null) ?? null;
        notify();
        return null;
      },
      setPricePart: (input) => {
        const priceId = String(input['priceId']);
        exists(priceId);
        const itemId = (input['itemId'] as string | null) ?? null;
        if (
          itemId !== null &&
          partInBarang(itemId)?.archived !== false &&
          !items.some((item) => item.id === itemId)
        ) {
          throw REPAIR_REFUSALS.refuse('pricePartNotFound', { code: 'ENTITY_NOT_FOUND' });
        }
        if (itemId === null) named.delete(priceId);
        else named.set(priceId, itemId);
        kept.delete(priceId);
        notify();
        return null;
      },
      keepPriceCost: (input) => {
        const priceId = String(input['priceId']);
        exists(priceId);
        kept.set(priceId, Number(input['cost']));
        notify();
        return null;
      },
      setStorePrices: (input) => {
        const set = input['prices'] as { priceId: string; amount: number | null }[];
        for (const { priceId } of set) if (!removed.has(priceId)) exists(priceId);
        minted += 1;
        for (const { priceId, amount } of set) {
          storeChangedAt.set(priceId, now + minted);
          if (amount === null) store.delete(priceId);
          else store.set(priceId, amount);
        }
        notify();
        return null;
      },
    },
  };
}
