// The bill form opened on an order, on the phone and the PC alike.
import type { ReadNotaRes } from '@bolusi/schemas';

import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import type { ItemPack } from '../../inventory/item-pack.js';
import { repeatedPages } from '../nota-match.js';
import { orderGoods, type OrderDetailRow } from '../queries.js';
import type { PurchasingRuntime } from '../runtime.js';
import { groupedRupiah } from '../../shared/rupiah.js';
import { billDraftFromOrder, type BillDraft } from './bill-form.js';
import { linePieces } from './landed.js';

/** How long opening a bill waits for the nota's reading before it opens without it. */
const NOTA_ADDS_WAIT_MS = 3_000;

/**
 * The first bill of an order starts at the prices typed when its parts arrived, for whoever reads
 * costs, with the ongkir and the discount AI read off the order's nota photos (docs/ai.md). Once it
 * has a bill, those costs carry its charges, so a later bill starts with no prices, at the pieces no
 * bill counts yet.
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
    if (!rt.hasPermission(INVENTORY_PERMISSION.readCost))
      return billDraftFromOrder(order, [], packs);
    const costs = (await rt.query('orderCosts', { orderId: order.id })).rows;
    const draft = billDraftFromOrder(order, costs, packs);
    const adds = await notaAdds(rt, order);
    const filled = (rp: number): string => (rp > 0 ? groupedRupiah(String(rp)) : '');
    return adds === null
      ? draft
      : { ...draft, charges: filled(adds.shippingRp), discount: filled(adds.discountRp) };
  } catch {
    return billDraftFromOrder(order, [], packs);
  }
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

/**
 * The ongkir and the discount printed on the order's nota, when every page of it has been read and
 * the answer comes in time; null otherwise, and the person types them from the paper.
 */
async function notaAdds(
  rt: PurchasingRuntime,
  order: OrderDetailRow,
): Promise<{ readonly shippingRp: number; readonly discountRp: number } | null> {
  const { readNota } = rt;
  if (readNota === undefined || order.notaPhotos.length === 0) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), NOTA_ADDS_WAIT_MS);
  });
  const read = Promise.all(order.notaPhotos.map((photo) => readNota(photo.mediaId)))
    .then((pages) => {
      const read = pages.flatMap((page) => (page.kind === 'read' ? [page.result] : []));
      return read.length < pages.length ? null : addsOnce(read);
    })
    .catch(() => null);
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}
