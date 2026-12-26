// "Paket": a few items sold together at one price, set by the main owner for the whole business.
// Every setting is kept, keyed by its op, so a sale is judged by the paket as it stood when it was
// made. In the cart its items are ordinary lines at their list prices and the sale names the pakets
// it applied: each one's saving (what its items come to less its price) comes off the total like a
// discount. Stock, returns and reports see only the items. Owner decision 2026-12-11.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import type {
  CommandContext,
  CommandHandlerResult,
  OperationDeclaration,
  OpRule,
  ProjectionApplier,
} from '@bolusi/core';
import { zUuid, zUuidV7 } from '@bolusi/schemas';

import {
  MAX_SALE_LINES,
  MAX_SALE_QTY,
  MAX_SELL_PRICE,
  SALES_OP,
  SALES_PAKET_ENTITY,
  SALES_PERMISSION as P,
} from './constants.js';
import type { SalesDatabase } from './schema.js';
import type { InventoryDatabase } from '../inventory/schema.js';
import { canonicalJson } from '../shared/canonical-json.js';

export const MAX_PAKET_NAME = 100;
/** Different items in one paket. */
export const MAX_PAKET_ITEMS = 20;

export const zPaketItem = z
  .object({ itemId: zUuidV7, qty: z.number().int().min(1).max(MAX_SALE_QTY) })
  .strict();

/** One paket as set: its name, its items (each once, two pieces at least) and its price. */
export const paketSetPayload = z
  .object({
    name: z.string().trim().min(1).max(MAX_PAKET_NAME),
    items: z
      .array(zPaketItem)
      .min(1)
      .max(MAX_PAKET_ITEMS)
      .refine((items) => new Set(items.map((item) => item.itemId)).size === items.length, {
        message: 'an item twice',
      })
      .refine((items) => items.reduce((sum, item) => sum + item.qty, 0) >= 2, {
        message: 'a paket holds two pieces at least',
      }),
    price: z.number().int().min(1).max(MAX_SELL_PRICE),
    /** Taken off the list: no sale from then on applies it. */
    archived: z.boolean(),
  })
  .strict();
export type PaketSetPayload = z.infer<typeof paketSetPayload>;
export type PaketItem = z.infer<typeof zPaketItem>;

/** A paket a sale applied: how many times, under its name then, and what each saved. */
export const zSalePaket = z
  .object({
    paketId: zUuid,
    name: z.string().trim().min(1).max(MAX_PAKET_NAME),
    count: z.number().int().min(1).max(MAX_SALE_QTY),
    /** Whole rupiah one paket saves: its items at the sale's prices, less its price. */
    saving: z.number().int().min(0).max(MAX_SELL_PRICE),
  })
  .strict();
export type SalePaket = z.infer<typeof zSalePaket>;

export const zSalePakets = z
  .array(zSalePaket)
  .max(MAX_SALE_LINES)
  .refine((pakets) => new Set(pakets.map((one) => one.paketId)).size === pakets.length, {
    message: 'a paket twice',
  })
  .default([]);

/** The pakets a cart makes up, as the counter sends them: the saving is worked out again. */
export const zCartPakets = z
  .array(z.object({ paketId: zUuid, count: z.number().int().min(1).max(MAX_SALE_QTY) }).strict())
  .max(MAX_SALE_LINES)
  .refine((pakets) => new Set(pakets.map((one) => one.paketId)).size === pakets.length, {
    message: 'a paket twice',
  })
  .default([]);

// ── pure: what a paket saves on a cart ─────────────────────────────────────────────────────────

export interface Paket {
  readonly id: string;
  readonly name: string;
  readonly items: readonly PaketItem[];
  readonly price: number;
  /** The most times a sale may apply it, for one a quote holds; absent: no limit. */
  readonly max?: number;
}

/**
 * What one paket saves at these prices (by item), or null when an item has no price or the paket
 * would cost more than its items: then it is not offered.
 */
export function paketSaving(
  paket: Pick<Paket, 'items' | 'price'>,
  priceOf: (itemId: string) => number | null,
): number | null {
  let sum = 0;
  for (const item of paket.items) {
    const price = priceOf(item.itemId);
    if (price === null) return null;
    sum += price * item.qty;
  }
  return sum >= paket.price ? sum - paket.price : null;
}

/**
 * What a quote lends a cart: its price for its items and its pakets as they stood when it was
 * written, for as many as it quoted. Of an item the cart has more of, every piece is at the list and
 * the quoted ones take the difference off as a paket of one piece, under the item's own id: a quote
 * for one does not sell forty at an old price, and buying more never takes back what was promised.
 */
export function lentByQuote(
  quote: {
    readonly pakets: readonly SalePaketWithItems[];
    readonly lines: readonly {
      readonly itemId: string;
      readonly name: string;
      readonly qty: number;
      readonly unitPrice: number;
    }[];
  },
  cart: readonly { readonly itemId: string; readonly qty: number }[],
): { readonly prices: ReadonlyMap<string, number>; readonly pakets: readonly Paket[] } {
  const over = quote.lines.filter(
    ({ itemId, qty }) =>
      cart.reduce((sum, line) => sum + (line.itemId === itemId ? line.qty : 0), 0) > qty,
  );
  const isOver = (itemId: string): boolean => over.some((line) => line.itemId === itemId);
  const pakets = quotedPakets(quote);
  // Those its pakets hold are paid for there.
  const loose = ({ itemId, qty }: PaketItem): number =>
    pakets.reduce((left, paket) => {
      const held = paket.items.find((item) => item.itemId === itemId)?.qty ?? 0;
      return left - held * paket.max;
    }, qty);
  return {
    prices: new Map(
      quote.lines
        .filter((line) => !isOver(line.itemId))
        .map((line) => [line.itemId, line.unitPrice]),
    ),
    pakets: [
      ...pakets.map(({ max, ...paket }) =>
        paket.items.some((item) => isOver(item.itemId)) ? { ...paket, max } : paket,
      ),
      ...over
        .map((line) => ({
          id: line.itemId,
          name: line.name.slice(0, MAX_PAKET_NAME).trim(),
          items: [{ itemId: line.itemId, qty: 1 }],
          price: line.unitPrice,
          max: loose(line),
        }))
        .filter((paket) => paket.max > 0),
    ],
  };
}

function quotedPakets(quote: {
  readonly pakets: readonly SalePaketWithItems[];
  readonly lines: readonly { readonly itemId: string; readonly unitPrice: number }[];
}): (Paket & { readonly max: number })[] {
  const priceOf = (itemId: string): number =>
    quote.lines.find((line) => line.itemId === itemId)?.unitPrice ?? 0;
  return quote.pakets
    .filter((paket) => paket.items.length > 0)
    .map(({ paketId, name, count, saving, items }) => ({
      id: paketId,
      name,
      items,
      price: items.reduce((sum, item) => sum + item.qty * priceOf(item.itemId), 0) - saving,
      max: count,
    }));
}

/**
 * The list's pakets with those a quote holds, in place of their own; beside their own when the
 * quote holds fewer than the cart may make up, and `applyPakets` takes the better of the two.
 */
export function withQuoted<T extends Paket>(
  list: readonly T[],
  quoted: readonly Paket[],
): readonly Paket[] {
  if (quoted.length === 0) return list;
  const held = new Set(quoted.filter((paket) => paket.max === undefined).map((paket) => paket.id));
  return [...quoted, ...list.filter((paket) => !held.has(paket.id))];
}

/** Of the pakets with this id, the one a cart applied `count` times: the one saving most. */
export function paketApplied<T extends Paket>(
  pakets: readonly T[],
  { paketId, count }: { readonly paketId: string; readonly count: number },
  priceOf: (itemId: string) => number | null,
): T | undefined {
  return pakets
    .filter((paket) => paket.id === paketId && count <= (paket.max ?? count))
    .sort((a, b) => (paketSaving(b, priceOf) ?? -1) - (paketSaving(a, priceOf) ?? -1))[0];
}

/** Whether the lines hold every paket's items, as many times as each is applied. */
export function linesHoldPakets(
  lines: readonly { readonly itemId: string; readonly qty: number }[],
  pakets: readonly { readonly items: readonly PaketItem[]; readonly count: number }[],
): boolean {
  const need = new Map<string, number>();
  for (const paket of pakets) {
    for (const item of paket.items) {
      need.set(item.itemId, (need.get(item.itemId) ?? 0) + item.qty * paket.count);
    }
  }
  return [...need].every(
    ([itemId, qty]) => (lines.find((line) => line.itemId === itemId)?.qty ?? 0) >= qty,
  );
}

/** The lines without the pieces these pakets hold. */
export function outsidePakets<T extends { readonly itemId: string; readonly qty: number }>(
  lines: readonly T[],
  pakets: readonly { readonly items: readonly PaketItem[]; readonly count: number }[],
): T[] {
  return lines.map((line) => ({
    ...line,
    qty: pakets.reduce(
      (left, { items, count }) =>
        left - count * (items.find((item) => item.itemId === line.itemId)?.qty ?? 0),
      line.qty,
    ),
  }));
}

/** What the pakets take off a sale in all. */
export function paketsSaving(pakets: readonly Pick<SalePaket, 'count' | 'saving'>[]): number {
  return pakets.reduce((sum, paket) => sum + paket.count * paket.saving, 0);
}

/**
 * The pakets a cart's lines make up, each as many times as its items allow: the one saving most a
 * time first, so the buyer gets the best price the list offers. Lines with no price yet make none.
 */
export function applyPakets(
  lines: readonly {
    readonly itemId: string;
    readonly qty: number;
    readonly unitPrice: number | null;
  }[],
  pakets: readonly Paket[],
): SalePaket[] {
  const left = new Map(lines.map((line) => [line.itemId, line.qty]));
  const priceOf = (itemId: string): number | null =>
    lines.find((line) => line.itemId === itemId)?.unitPrice ?? null;
  const offered = pakets
    .map((paket) => ({ paket, saving: paketSaving(paket, priceOf) }))
    .filter((one): one is { paket: Paket; saving: number } => one.saving !== null && one.saving > 0)
    .sort((a, b) => b.saving - a.saving || a.paket.id.localeCompare(b.paket.id));
  const timesOf = (paket: Paket): number =>
    Math.min(
      paket.max ?? Infinity,
      ...paket.items.map((item) => Math.floor((left.get(item.itemId) ?? 0) / item.qty)),
    );
  const applied: SalePaket[] = [];
  for (const { paket, saving } of offered) {
    const count = timesOf(paket);
    if (count < 1 || applied.some((one) => one.paketId === paket.id)) continue;
    // Quoted for fewer than the cart holds, and the list's own saves more on all of them.
    const better = offered.some(
      (one) => one.paket.id === paket.id && timesOf(one.paket) * one.saving > count * saving,
    );
    if (better) continue;
    for (const item of paket.items) {
      left.set(item.itemId, (left.get(item.itemId) ?? 0) - item.qty * count);
    }
    applied.push({ paketId: paket.id, name: paket.name, count, saving });
  }
  return applied;
}

// ── stored ─────────────────────────────────────────────────────────────────────────────────────

export const paketSetApplier: ProjectionApplier<SalesDatabase> = async (db, op) => {
  const payload = op.payload as unknown as PaketSetPayload;
  await db
    .insertInto('salesPaketVersions')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      paketId: op.entityId,
      name: payload.name,
      items: canonicalJson(payload.items),
      price: payload.price,
      archived: payload.archived ? 1 : 0,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

const zStoredItems = z.array(zPaketItem);

export function paketOf(row: {
  readonly paketId: string;
  readonly name: string;
  readonly items: string;
  readonly price: number | string;
}): Paket {
  const items = zStoredItems.safeParse(JSON.parse(row.items));
  return {
    id: row.paketId,
    name: row.name,
    items: items.success ? items.data : [],
    price: Number(row.price),
  };
}

/**
 * Each paket as it stood at `at` (its latest setting at or before it), archived ones included and
 * marked; absent: not made yet.
 */
export async function paketsAt(
  db: Pick<Kysely<SalesDatabase>, 'selectFrom'>,
  tenantId: string,
  paketIds: readonly string[] | null,
  at: number,
): Promise<Map<string, Paket & { readonly archived: boolean }>> {
  let query = db
    .selectFrom('salesPaketVersions')
    .select(['paketId', 'name', 'items', 'price', 'archived'])
    .where('tenantId', '=', tenantId)
    .where('setAt', '<=', at);
  if (paketIds !== null) {
    if (paketIds.length === 0) return new Map();
    query = query.where('paketId', 'in', [...new Set(paketIds)]);
  }
  const rows = await query.orderBy('setAt').orderBy('id').execute();
  return new Map(
    rows.map((row) => [row.paketId, { ...paketOf(row), archived: Number(row.archived) === 1 }]),
  );
}

/**
 * Every version of each paket in force from `from` to `at`: the one standing at `from` and each set
 * since, archived ones marked. A phone offline since it last synced sells a paket as it knew it.
 */
export async function paketVersionsSince(
  db: Pick<Kysely<SalesDatabase>, 'selectFrom'>,
  tenantId: string,
  paketIds: readonly string[],
  from: number,
  at: number,
): Promise<Map<string, (Paket & { readonly archived: boolean })[]>> {
  const versions = new Map<string, (Paket & { readonly archived: boolean })[]>();
  for (const [id, paket] of await paketsAt(db, tenantId, paketIds, from)) versions.set(id, [paket]);
  if (from < at && paketIds.length > 0) {
    const rows = await db
      .selectFrom('salesPaketVersions')
      .select(['paketId', 'name', 'items', 'price', 'archived'])
      .where('tenantId', '=', tenantId)
      .where('paketId', 'in', [...new Set(paketIds)])
      .where('setAt', '>', from)
      .where('setAt', '<=', at)
      .orderBy('setAt')
      .orderBy('id')
      .execute();
    for (const row of rows) {
      const list = versions.get(row.paketId) ?? [];
      list.push({ ...paketOf(row), archived: Number(row.archived) === 1 });
      versions.set(row.paketId, list);
    }
  }
  return versions;
}

/** Its items are on the business's list and none is taken off it. */
export async function paketItemsProblem(
  db: object,
  tenantId: string,
  items: readonly PaketItem[],
): Promise<string | null> {
  const rows = await (db as Kysely<InventoryDatabase>)
    .selectFrom('inventoryItems')
    .select(['id', 'archived'])
    .where('tenantId', '=', tenantId)
    .where(
      'id',
      'in',
      items.map((item) => item.itemId),
    )
    .execute();
  const known = new Map(rows.map((row) => [row.id, Number(row.archived) === 1]));
  for (const item of items) {
    if (!known.has(item.itemId)) return `${item.itemId} not on the list`;
    if (known.get(item.itemId) === true) return `${item.itemId} taken off the list`;
  }
  return null;
}

// ── change ─────────────────────────────────────────────────────────────────────────────────────

export const setPaketInput = z
  .object({
    /** Null for a new paket. */
    paketId: zUuid.nullable(),
    name: paketSetPayload.shape.name,
    items: paketSetPayload.shape.items,
    price: paketSetPayload.shape.price,
    archived: z.boolean().default(false),
  })
  .strict();

export function setPaketHandler(
  input: z.output<typeof setPaketInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ paketId: string }>> {
  const paketId = input.paketId ?? ctx.newId();
  return Promise.resolve({
    ops: [
      ctx.op({
        type: SALES_OP.paketSet,
        entityType: SALES_PAKET_ENTITY,
        entityId: paketId,
        payload: {
          name: input.name,
          items: input.items,
          price: input.price,
          archived: input.archived,
        },
      }),
    ],
    result: { paketId },
  });
}

export function paketDeclaration(
  rule: OpRule<SalesDatabase>,
): Readonly<Record<string, OperationDeclaration<SalesDatabase>>> {
  return {
    [SALES_OP.paketSet]: {
      schemaVersion: 1,
      payload: paketSetPayload,
      scope: 'tenant',
      reversal: 'Reversed by setting the paket as it was, or taking it off the list.',
      apply: paketSetApplier,
      rule,
      // Part of the business's price list: the main owner's.
      permission: P.setPrices,
      read: P.read,
      entityType: SALES_PAKET_ENTITY,
    },
  };
}

/** An applied paket with its items; none when they are not known any more. */
export type SalePaketWithItems = SalePaket & { readonly items: readonly PaketItem[] };

/** The pakets a sale applied, each with its items as they stood when it sold (`paketsWithItems`). */
export async function salePaketsWithItems(
  db: Pick<Kysely<SalesDatabase>, 'selectFrom'>,
  tenantId: string,
  saleId: string,
  soldAt: number,
  lines: readonly { readonly itemId: string; readonly unitPrice: number }[],
): Promise<SalePaketWithItems[]> {
  const applied = await db
    .selectFrom('salesSalePakets')
    .select(['paketId', 'name', 'count', 'saving'])
    .where('saleId', '=', saleId)
    .where('tenantId', '=', tenantId)
    .orderBy('position')
    .execute();
  return paketsWithItems(
    db,
    tenantId,
    applied.map((one) => ({ ...one, count: Number(one.count), saving: Number(one.saving) })),
    soldAt,
    lines,
  );
}

/**
 * Pakets as a sale or a quote recorded them, each with its items as they stood at `at`: of the
 * paket's settings up to then, the newest that has the name and saving recorded at these line prices,
 * else the newest then. One under an item's own id is that item at a quoted price (`lentByQuote`),
 * and one no paket was ever set for holds nothing (`swapSaving`). Read the same on the phone and the
 * server, so both judge alike.
 */
export async function paketsWithItems(
  db: Pick<Kysely<SalesDatabase>, 'selectFrom'>,
  tenantId: string,
  applied: readonly SalePaket[],
  at: number,
  lines: readonly { readonly itemId: string; readonly unitPrice: number }[],
): Promise<SalePaketWithItems[]> {
  if (applied.length === 0) return [];
  const rows = await db
    .selectFrom('salesPaketVersions')
    .select(['paketId', 'name', 'items', 'price'])
    .where('tenantId', '=', tenantId)
    .where(
      'paketId',
      'in',
      applied.map((one) => one.paketId),
    )
    .where('setAt', '<=', at)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const priceOf = (itemId: string): number | null =>
    lines.find((line) => line.itemId === itemId)?.unitPrice ?? null;
  return applied.map((one) => {
    const { saving } = one;
    const versions = rows.filter((row) => row.paketId === one.paketId).map(paketOf);
    const match =
      versions.find(
        (version) => version.name === one.name && paketSaving(version, priceOf) === saving,
      ) ?? versions[0];
    return {
      paketId: one.paketId,
      name: one.name,
      count: one.count,
      saving,
      items:
        match?.items ??
        (lines.some((line) => line.itemId === one.paketId)
          ? [{ itemId: one.paketId, qty: 1 }]
          : []),
    };
  });
}
