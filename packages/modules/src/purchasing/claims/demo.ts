// Supplier claims in the preview app: the same reads and commands as the real module, held in
// memory, so "Siap diklaim" and a return's shipping can be walked through without a database. The
// lots are seeded, not worked out from the inventory preview's stock; a return sent from Rusak uses
// up a supplier's oldest lots of the part, as claimable.ts does.
import { DomainError } from '@bolusi/core';
import type { MediaRef } from '@bolusi/schemas';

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
  /** The supplier a return went to; null when the return is not known. */
  readonly returnSupplier: (returnId: string) => string | null;
}

export function demoClaims(options: DemoClaimsOptions) {
  const lots: DemoLot[] = [];
  const itemDays = new Map<string, number>();
  const shipping = new Map<string, DemoShipping>();

  const shippingOf = (returnId: string): DemoShipping => {
    const known = shipping.get(returnId);
    if (known !== undefined) return known;
    const fresh: DemoShipping = { courier: null, resi: null, photo: null, paid: null };
    shipping.set(returnId, fresh);
    return fresh;
  };

  const rowOf = (lot: DemoLot): ClaimLotRow => {
    const supplier = lot.supplierId === null ? null : options.supplier(lot.supplierId);
    const days = itemDays.get(lot.itemId) ?? supplier?.warrantyDays ?? null;
    return {
      movementId: lot.movementId,
      itemId: lot.itemId,
      itemName: lot.itemName,
      onHand: 5,
      rusak: lots
        .filter((other) => other.itemId === lot.itemId)
        .reduce((sum, other) => sum + other.qty, 0),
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
      claimable: () => {
        const last = Number.MAX_SAFE_INTEGER;
        const rows = lots
          .filter((lot) => lot.qty > 0)
          .map(rowOf)
          .sort((a, b) => (a.deadline ?? last) - (b.deadline ?? last) || a.at - b.at);
        return Promise.resolve({ rows, nextCursor: null });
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
      shippingDrawers: () => {
        // The main drawer near its day's limit and a second one, so the pick and the limit both show.
        const rows: ShippingDrawerRow[] = [
          { ref: 'cash', name: null, limit: 100_000, takenToday: 70_000 },
          { ref: 'account:demo-aksesori', name: 'Laci aksesori', limit: null, takenToday: 0 },
        ];
        return Promise.resolve({ rows, nextCursor: null });
      },
    },
    commands: {
      setSupplierWarranty: (input: Input) => {
        const supplierId = String(input['supplierId']);
        const supplier = options.supplier(supplierId);
        if (supplier === null) throw new DomainError('ENTITY_NOT_FOUND', {});
        supplier.warrantyDays = (input['days'] as number | null) ?? null;
        return Promise.resolve({ supplierId });
      },
      setItemWarranty: (input: Input) => {
        const itemId = String(input['itemId']);
        const days = (input['days'] as number | null) ?? null;
        if (days === null) itemDays.delete(itemId);
        else itemDays.set(itemId, days);
        return Promise.resolve({ itemId });
      },
      noteReturnShipping: (input: Input) => {
        const returnId = String(input['returnId']);
        const held = shippingOf(returnId);
        held.courier = (input['courier'] as string | null) ?? null;
        held.resi = (input['resi'] as string | null) ?? null;
        held.photo = (input['photo'] as MediaRef | null) ?? null;
        const paid = input['paid'] as { amount: number } | null | undefined;
        if (paid != null) held.paid = { entryId: options.newId('cash'), amount: paid.amount };
        return Promise.resolve({ returnId, entryId: held.paid?.entryId ?? null });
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
      for (const lot of seeded) lots.push({ ...lot, movementId: options.newId('mv') });
      shipping.set(travelled.returnId, {
        courier: travelled.courier,
        resi: travelled.resi,
        photo: travelled.photo,
        paid: travelled.paid,
      });
    },
  };
}
