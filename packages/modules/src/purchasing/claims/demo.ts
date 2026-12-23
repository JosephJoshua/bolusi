// Supplier claims in the preview app: the same reads and commands as the real module, held in
// memory, so "Siap diklaim" and a return's shipping can be walked through without a database. The
// lots are worked out from the made-up shelf by the module's own `claimLotRows`.
import type { MediaRef } from '@bolusi/schemas';

import { PURCHASING_REFUSALS } from '../rules.js';
import type { SupplierFaultStock } from '../../inventory/queries.js';
import { claimDeadline } from './claimable.js';
import {
  byDeadline,
  claimLotRows,
  type ClaimFacts,
  type ReturnShippingRow,
  type ShippingDrawerRow,
} from './queries.js';

type Input = Record<string, unknown>;

interface SeededLot {
  readonly itemId: string;
  readonly qty: number;
  readonly at: number;
  readonly supplierId: string | null;
  readonly deliveredAt: number | null;
  readonly ticket: { readonly id: string; readonly label: string } | null;
  readonly note: string | null;
}

interface DemoSupplier {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  warrantyDays: number | null;
}

interface DemoShipping {
  courier: string | null;
  resi: string | null;
  photo: MediaRef | null;
  paid: { entryId: string; amount: number } | null;
}

export interface DemoClaimsOptions {
  readonly suppliers: () => readonly DemoSupplier[];
  readonly isItem: (itemId: string) => boolean;
  /** The parts in Rusak as a supplier's fault, off the made-up shelf. */
  readonly stock: () => readonly SupplierFaultStock[];
  readonly supplierOfReceipt: () => ClaimFacts['supplierOfReceipt'];
  readonly salesOfClaims: () => ClaimFacts['sales'];
  readonly seedRusak: (lot: {
    readonly itemId: string;
    readonly qty: number;
    readonly at: number;
    readonly note: string | null;
    readonly ticket: { readonly id: string; readonly label: string } | null;
  }) => string;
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
  /** The delivery each seeded lot came on, from before the made-up shelf began. */
  const seededFrom = new Map<string, Pick<SeededLot, 'supplierId' | 'deliveredAt'>>();
  const supplierOf = (id: string | null): DemoSupplier | null =>
    options.suppliers().find((one) => one.id === id) ?? null;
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

  return {
    queries: {
      claimable: () => {
        const rows = claimLotRows(options.stock(), {
          supplierOfReceipt: options.supplierOfReceipt(),
          suppliers: new Map(options.suppliers().map((one) => [one.id, one])),
          daysOfItem: itemDays,
          sales: options.salesOfClaims(),
        }).map((row) => {
          const from = seededFrom.get(row.movementId);
          if (from === undefined) return row;
          const supplier = supplierOf(from.supplierId);
          const days = itemDays.get(row.itemId) ?? supplier?.warrantyDays ?? null;
          return {
            ...row,
            ...from,
            supplierName: supplier?.name ?? null,
            supplierPhone: supplier?.phone ?? null,
            deadline:
              from.deliveredAt === null || days === null
                ? null
                : claimDeadline(from.deliveredAt, days),
          };
        });
        return Promise.resolve({ rows: rows.sort(byDeadline), nextCursor: null });
      },
      itemWarranty: (input: Input) =>
        Promise.resolve({
          rows: [{ days: itemDays.get(String(input['itemId'])) ?? null }],
          nextCursor: null,
        }),
      returnShipping: (input: Input) => {
        const returnId = String(input['returnId']);
        const supplier = supplierOf(options.returnSupplier(returnId));
        const row: ReturnShippingRow = {
          ...shippingOf(returnId),
          supplierPhone: supplier?.phone ?? null,
        };
        return Promise.resolve({ rows: [row], nextCursor: null });
      },
      shippingDrawers: async () => ({ rows: await options.drawers(), nextCursor: null }),
    },
    commands: {
      setSupplierWarranty: (input: Input) => {
        const supplierId = String(input['supplierId']);
        const supplier = supplierOf(supplierId);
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
    /** Lots for the preview, and how one return travelled. */
    seed: (
      seeded: readonly SeededLot[],
      travelled: { readonly returnId: string } & DemoShipping,
    ): void => {
      for (const lot of seeded) {
        const { supplierId, deliveredAt } = lot;
        seededFrom.set(options.seedRusak(lot), { supplierId, deliveredAt });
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
