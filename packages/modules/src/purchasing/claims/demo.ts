// Supplier claims in the preview app: the same reads and commands as the real module, held in
// memory, so "Siap diklaim" and a return's shipping can be walked through without a database. The
// lots are seeded, not worked out from the inventory preview's stock; a return sent from Rusak uses
// up a supplier's oldest lots of the part, as claimable.ts does.
import { DomainError } from '@bolusi/core';
import type { MediaRef } from '@bolusi/schemas';

import { PURCHASING_REFUSALS } from '../rules.js';
import { claimDeadline } from './claimable.js';
import type { ClaimLotRow, ReturnShippingRow, ShippingDrawerRow } from './queries.js';

type Input = Record<string, unknown>;

interface DemoLot {
  readonly movementId: string;
  readonly itemId: string;
  readonly itemName: string;
  qty: number;
  readonly at: number;
  readonly supplierId: string | null;
  readonly deliveredAt: number | null;
  readonly source: ClaimLotRow['source'];
  readonly note: string | null;
}

interface DemoShipping {
  courier: string | null;
  resi: string | null;
  photo: MediaRef | null;
  paid: { entryId: string; amount: number } | null;
}

export interface DemoClaimsOptions {
  readonly clock: () => number;
  readonly newId: (prefix: string) => string;
  readonly userName: () => string;
  readonly supplier: (supplierId: string) => {
    readonly name: string;
    readonly phone: string | null;
    warrantyDays: number | null;
  } | null;
  readonly isItem: (itemId: string) => boolean;
  /** What the made-up shelf holds of an item. */
  readonly stockOf: (
    itemId: string,
  ) => Promise<{ readonly onHand: number; readonly rusak: number }>;
  readonly seedRusak: (lot: {
    readonly itemId: string;
    readonly qty: number;
    readonly at: number;
    readonly note: string | null;
    readonly ticket: { readonly id: string; readonly label: string } | null;
  }) => void;
  /** The supplier a return went to; null when the return is not known. */
  readonly returnSupplier: (returnId: string) => string | null;
  /** The drawers of the made-up Kas the acting person pays shipping from. */
  readonly drawers: () => Promise<readonly ShippingDrawerRow[]>;
  /** Records the shipping as a store cost in Kas, which refuses it as any other. */
  readonly payShipping: (
    returnId: string,
    paid: Readonly<Record<string, unknown>>,
  ) => Promise<string>;
  /** Whether a cost in Kas was not cancelled there. */
  readonly stands: (entryId: string) => boolean;
}

export function demoClaims(options: DemoClaimsOptions) {
  const lots: DemoLot[] = [];
  const itemDays = new Map<string, number>();
  const shipping = new Map<string, DemoShipping>();

  const shippingOf = (returnId: string): DemoShipping => {
    const known = shipping.get(returnId);
    if (known !== undefined) {
      // A cost cancelled in Kas no longer counts, so the shipping may be paid again.
      if (known.paid !== null && !options.stands(known.paid.entryId)) known.paid = null;
      return known;
    }
    const fresh: DemoShipping = { courier: null, resi: null, photo: null, paid: null };
    shipping.set(returnId, fresh);
    return fresh;
  };

  const rowOf = async (lot: DemoLot): Promise<ClaimLotRow> => {
    const supplier = lot.supplierId === null ? null : options.supplier(lot.supplierId);
    const days = itemDays.get(lot.itemId) ?? supplier?.warrantyDays ?? null;
    return {
      movementId: lot.movementId,
      itemId: lot.itemId,
      itemName: lot.itemName,
      ...(await options.stockOf(lot.itemId)),
      qty: lot.qty,
      at: lot.at,
      userName: options.userName(),
      supplierId: lot.supplierId,
      supplierName: supplier?.name ?? null,
      supplierPhone: supplier?.phone ?? null,
      deliveredAt: lot.deliveredAt,
      deadline:
        lot.deliveredAt === null || days === null ? null : claimDeadline(lot.deliveredAt, days),
      source: lot.source,
      note: lot.note,
      photo: null,
    };
  };

  return {
    queries: {
      claimable: async () => {
        const last = Number.MAX_SAFE_INTEGER;
        const rows = (
          await Promise.all(lots.filter((lot) => lot.qty > 0).map((lot) => rowOf(lot)))
        ).sort((a, b) => (a.deadline ?? last) - (b.deadline ?? last) || a.at - b.at);
        return { rows, nextCursor: null };
      },
      itemWarranty: (input: Input) =>
        Promise.resolve({
          rows: [{ days: itemDays.get(String(input['itemId'])) ?? null }],
          nextCursor: null,
        }),
      returnShipping: (input: Input) => {
        const returnId = String(input['returnId']);
        const supplierId = options.returnSupplier(returnId);
        const row: ReturnShippingRow = {
          ...shippingOf(returnId),
          supplierPhone: supplierId === null ? null : (options.supplier(supplierId)?.phone ?? null),
        };
        return Promise.resolve({ rows: [row], nextCursor: null });
      },
      shippingDrawers: async () => ({ rows: await options.drawers(), nextCursor: null }),
    },
    commands: {
      setSupplierWarranty: (input: Input) => {
        const supplierId = String(input['supplierId']);
        const supplier = options.supplier(supplierId);
        if (supplier === null) {
          throw PURCHASING_REFUSALS.refuse('supplierNotFound', { code: 'ENTITY_NOT_FOUND' });
        }
        supplier.warrantyDays = (input['days'] as number | null) ?? null;
        return Promise.resolve({ supplierId });
      },
      setItemWarranty: (input: Input) => {
        const itemId = String(input['itemId']);
        if (!options.isItem(itemId)) {
          throw PURCHASING_REFUSALS.refuse('itemNotFound', { code: 'ENTITY_NOT_FOUND' });
        }
        const days = (input['days'] as number | null) ?? null;
        if (days === null) itemDays.delete(itemId);
        else itemDays.set(itemId, days);
        return Promise.resolve({ itemId });
      },
      noteReturnShipping: async (input: Input) => {
        const returnId = String(input['returnId']);
        if (options.returnSupplier(returnId) === null) {
          throw PURCHASING_REFUSALS.refuse('returnNotFound', { code: 'ENTITY_NOT_FOUND' });
        }
        const held = shippingOf(returnId);
        const paid = input['paid'] as ({ amount: number } & Input) | null | undefined;
        if (paid != null) {
          if (held.paid !== null) {
            throw PURCHASING_REFUSALS.refuse('returnShippingPaid', { code: 'VALIDATION_FAILED' });
          }
          const entryId = await options.payShipping(returnId, {
            ...paid,
            receipt: input['photo'] ?? null,
          });
          held.paid = { entryId, amount: paid.amount };
        }
        if (input['track'] !== false) {
          held.courier = (input['courier'] as string | null) ?? null;
          held.resi = (input['resi'] as string | null) ?? null;
          held.photo = (input['photo'] as MediaRef | null) ?? null;
        }
        return { returnId, entryId: paid == null ? null : held.paid!.entryId };
      },
    },
    /** A return sent from Rusak uses up the supplier's oldest claimable lots of each part. */
    consume: (lines: readonly { itemId: string; qty: number; place?: string }[]): void => {
      for (const line of lines) {
        if ((line.place ?? 'rusak') !== 'rusak') continue;
        let left = line.qty;
        for (const lot of lots.filter((row) => row.itemId === line.itemId)) {
          const used = Math.min(left, lot.qty);
          lot.qty -= used;
          left -= used;
        }
      }
    },
    /** Lots for the preview, and how one return travelled. */
    seed: (
      seeded: readonly Omit<DemoLot, 'movementId'>[],
      travelled: { readonly returnId: string } & DemoShipping,
    ): void => {
      for (const lot of seeded) {
        lots.push({ ...lot, movementId: options.newId('mv') });
        options.seedRusak({ ...lot, ticket: lot.source });
      }
      shipping.set(travelled.returnId, {
        courier: travelled.courier,
        resi: travelled.resi,
        photo: travelled.photo,
        paid: travelled.paid,
      });
    },
  };
}
