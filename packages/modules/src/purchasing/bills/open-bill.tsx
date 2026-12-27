// The bill form opened on an order, on the phone and the PC alike.
import { storeTime, type ReadNotaRes } from '@bolusi/schemas';

import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import type { ItemPack } from '../../inventory/item-pack.js';
import { repeatedPages } from '../nota-match.js';
import { orderGoods, type OrderDetailRow } from '../queries.js';
import type { PurchasingRuntime } from '../runtime.js';
import { groupedRupiah } from '../../shared/rupiah.js';
import { billDraftAgain, billDraftFromOrder, startOfDay, type BillDraft } from './bill-form.js';
import { MAX_SUPPLIER_REF } from '../constants.js';
import { linePieces } from './landed.js';
import type { BillDetailRow } from './queries.js';

/** How long opening a bill waits for the nota's reading before it opens without it. */
const NOTA_HEAD_WAIT_MS = 3_000;

/**
 * The first bill of an order starts at the prices typed when its parts arrived, for whoever reads
 * costs, with the number, date, ongkir and discount AI read off the order's nota photos (docs/ai.md). A price
 * a bill set since carries that bill's ongkir, so it is never one to start from: a later bill starts
 * with no prices, at the pieces no bill counts yet, and one after a voided bill starts as that bill
 * was typed, with the goods as they are now.
 */
export async function billDraftForOrder(
  rt: PurchasingRuntime,
  order: OrderDetailRow,
): Promise<BillDraft> {
  const packs = await orderPacks(rt, order);
  try {
    const bills = (await rt.query('orderBills', { orderId: order.id, except: null })).rows;
    if (bills.length > 0) {
      const billed = new Map<string, number>();
      for (const line of bills.flatMap((bill) => bill.lines)) {
        billed.set(line.itemId, (billed.get(line.itemId) ?? 0) + linePieces(line));
      }
      const draft = billDraftFromOrder(order, [], packs, billed);
      return {
        ...draft,
        billedBefore: { rest: draft.lines.length > 0, billId: bills.at(-1)?.billId },
      };
    }
    const voided = await lastVoidedBill(rt, order.id);
    if (voided !== null) return billDraftAgain(voided, order, packs, Date.now());
    if (!rt.hasPermission(INVENTORY_PERMISSION.readCost))
      return billDraftFromOrder(order, [], packs);
    const costs = (await rt.query('orderCosts', { orderId: order.id })).rows;
    const set = await billTimes(rt, order.supplierId);
    const draft = billDraftFromOrder(
      order,
      costs.map((cost) =>
        cost.pricedAt !== null && set.has(cost.pricedAt) ? { ...cost, unitCost: null } : cost,
      ),
      packs,
    );
    const adds = await notaHead(rt, order);
    const filled = (rp: number): string => (rp > 0 ? groupedRupiah(String(rp)) : '');
    return adds === null
      ? draft
      : {
          ...draft,
          charges: filled(adds.shippingRp),
          discount: filled(adds.discountRp),
          ...numberAndDay(adds.number, adds.date, Date.now()),
        };
  } catch {
    return billDraftFromOrder(order, [], packs);
  }
}

/**
 * When the supplier's bills were recorded or last corrected. A command stamps all it records with
 * one time, so a price of the same time is a bill's: one that was on this order and moved away.
 */
async function billTimes(rt: PurchasingRuntime, supplierId: string): Promise<ReadonlySet<number>> {
  const { rows } = await rt.query('listBills', {
    filter: 'all',
    supplierIds: [supplierId],
    limit: 500,
  });
  return new Set(rows.flatMap((bill) => [bill.createdAt, bill.updatedAt]));
}

/** The order's bill voided last, or null when none was. */
async function lastVoidedBill(
  rt: PurchasingRuntime,
  orderId: string,
): Promise<BillDetailRow | null> {
  const { rows } = await rt.query('listBills', { filter: 'all', orderId });
  const voided = await Promise.all(
    rows
      .filter((bill) => bill.status === 'void')
      .map(async (bill) => (await rt.query('getBill', { billId: bill.id })).rows[0]),
  );
  const [last] = voided
    .filter((bill) => bill !== undefined)
    .sort((a, b) => (b.voidedAt ?? 0) - (a.voidedAt ?? 0));
  return last ?? null;
}

/** Each of the order's parts that the supplier sells in packs, by part. */
async function orderPacks(
  rt: PurchasingRuntime,
  order: OrderDetailRow,
): Promise<ReadonlyMap<string, ItemPack>> {
  const items = await rt.query('billItems', {
    itemIds: orderGoods(order).map((line) => line.itemId),
  });
  return new Map(
    items.rows.flatMap((item) => (item.pack === null ? [] : [[item.id, item.pack] as const])),
  );
}

/**
 * What the pages print beside their lines, added up. A page photographed twice, or two photos that
 * overlap, print it once: whichever of them shows it.
 */
function addsOnce(pages: readonly ReadNotaRes[]): {
  readonly shippingRp: number;
  readonly discountRp: number;
} {
  const repeatOf = new Map(repeatedPages(pages).map(({ page, of }) => [page, of]));
  const first = (page: number): number => {
    const of = repeatOf.get(page);
    return of === undefined ? page : first(of);
  };
  const sum = (key: 'shippingRp' | 'discountRp'): number => {
    const shown = new Map<number, number>();
    pages.forEach(({ reading }, at) => {
      shown.set(first(at), Math.max(shown.get(first(at)) ?? 0, reading[key] ?? 0));
    });
    return [...shown.values()].reduce((total, one) => total + one, 0);
  };
  return { shippingRp: sum('shippingRp'), discountRp: sum('discountRp') };
}

/** What the pages print once for the whole nota; null where none does, or two pages differ. */
function printedOnce(pages: readonly ReadNotaRes[], key: 'number' | 'date'): string | null {
  const said = new Set(
    pages.flatMap(({ reading }) => {
      const text = reading[key]?.trim() ?? '';
      return text === '' ? [] : [text];
    }),
  );
  return said.size === 1 ? [...said][0]! : null;
}

/** A nota dated longer ago than this was misread, or is no nota of goods that just came. */
const OLDEST_NOTA_DAYS = 180;

/** The nota's number and date as the form holds them; a date to come or long past is left to type. */
export function numberAndDay(
  number: string | null,
  date: string | null,
  now: number,
): Pick<BillDraft, 'supplierRef' | 'billedDay' | 'billedOther' | 'fromPhoto'> {
  const supplierRef = number === null || number.length > MAX_SUPPLIER_REF ? '' : number;
  const [year, month, day] = (date ?? '').split('-').map(Number);
  const at = date === null ? null : storeTime(year!, month!, day!);
  const back = at === null ? null : Math.round((startOfDay(now) - at) / 86_400_000);
  const read = back !== null && back >= 0 && back <= OLDEST_NOTA_DAYS;
  const billedDay = !read ? 'today' : back === 0 ? 'today' : back === 1 ? 'yesterday' : 'other';
  return {
    supplierRef,
    billedDay,
    billedOther: billedDay === 'other' ? at : null,
    fromPhoto: { number: supplierRef !== '', day: read },
  };
}

/** What the order's nota says of itself as a whole. */
interface NotaHead {
  readonly shippingRp: number;
  readonly discountRp: number;
  readonly number: string | null;
  /** YYYY-MM-DD. */
  readonly date: string | null;
}

/**
 * The number, the date, the ongkir and the discount printed on the order's nota, when every page of it has been read and
 * the answer comes in time; null otherwise, and the person types them from the paper.
 */
async function notaHead(rt: PurchasingRuntime, order: OrderDetailRow): Promise<NotaHead | null> {
  const { readNota } = rt;
  if (readNota === undefined || order.notaPhotos.length === 0) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), NOTA_HEAD_WAIT_MS);
  });
  const read = Promise.all(order.notaPhotos.map((photo) => readNota(photo.mediaId)))
    .then((pages) => {
      const read = pages.flatMap((page) => (page.kind === 'read' ? [page.result] : []));
      if (read.length < pages.length) return null;
      return {
        ...addsOnce(read),
        number: printedOnce(read, 'number'),
        date: printedOnce(read, 'date'),
      };
    })
    .catch(() => null);
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}
