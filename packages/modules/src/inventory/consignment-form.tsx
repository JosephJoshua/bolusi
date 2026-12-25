// Titip jual on an item's page, the same on the phone and the PC: whose goods the item is, as it
// reads, and the form an owner sets it with (the supplier and the "harga setor" a piece). The
// screens only draw them; the rules (consignment.ts) decide again on the device and the server.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';
import { acceptsRupiahText, groupedRupiah, parseRupiah, rupiahDigits } from '../shared/rupiah.js';

import type { ConsignorRow } from './consignment.js';
import { INVENTORY_PERMISSION, MAX_UNIT_COST } from './constants.js';
import { ti } from './i18n.js';
import type { ItemRow } from './queries.js';
import { useInventoryQuery, useInventoryRuntime } from './runtime.js';

type ConsignedItem = Pick<ItemRow, 'id' | 'consignedBy' | 'onHand' | 'rusak' | 'service'>;

export interface ItemConsignment {
  /** The supplier's name, or null where this person is not told supplier names. */
  readonly supplierName: string | null;
  /** What a piece pays the supplier now, for whoever reads costs; else null. */
  readonly payout: number | null;
  /** "Titip jual dari Cahaya Cell", "Titip jual", or "Barang milik toko". */
  readonly title: string;
  /** "Harga setor Rp 15.000" for whoever reads costs of a Titip jual item; else null. */
  readonly detail: string | null;
  /** Whether this person may set it (and the item keeps stock at all). */
  readonly canSet: boolean;
  /** The suppliers to pick from, by name; the item's own stays listed when archived. */
  readonly suppliers: readonly ConsignorRow[];
}

/** Whose goods an item is, as its page says it. */
export function useItemConsignment(item: ConsignedItem, reloadNonce = 0): ItemConsignment {
  const runtime = useInventoryRuntime();
  const seesCosts = runtime.hasPermission(INVENTORY_PERMISSION.readCost);
  const consigned = item.consignedBy !== null;
  const query = useInventoryQuery(
    async (rt) => ({
      suppliers: (await rt.query('consignors', {})).rows,
      payout:
        seesCosts && consigned
          ? ((await rt.query('itemCost', { itemId: item.id })).rows[0]?.consignment?.payout ?? null)
          : null,
    }),
    `consignment:${item.id}:${item.consignedBy ?? ''}:${String(seesCosts)}:${String(reloadNonce)}`,
  );
  const loaded = query.status === 'ready' ? query.data : { suppliers: [], payout: null };
  const supplierName = loaded.suppliers.find((row) => row.id === item.consignedBy)?.name ?? null;
  return {
    supplierName,
    payout: loaded.payout,
    title: !consigned
      ? ti('inventory.consignment.own')
      : supplierName === null
        ? ti('inventory.consignment.label')
        : ti('inventory.consignment.of', { supplier: supplierName }),
    detail:
      loaded.payout === null
        ? null
        : ti('inventory.consignment.payoutLine', { amount: formatMoney(loaded.payout) }),
    canSet: runtime.hasPermission(INVENTORY_PERMISSION.setConsignment) && !item.service,
    suppliers: loaded.suppliers
      .filter((row) => !row.archived || row.id === item.consignedBy)
      .sort((x, y) => x.name.localeCompare(y.name, 'id')),
  };
}

export interface ConsignmentForm {
  readonly runner: ActionRunner;
  readonly supplierId: string | null;
  readonly setSupplierId: (supplierId: string) => void;
  /** The payout as typed, with thousands dots. */
  readonly payout: string;
  readonly setPayout: (typed: string) => void;
  readonly supplierError: string | undefined;
  readonly payoutError: string | undefined;
  /**
   * Why whose goods it is cannot change now (this store still holds pieces), or null. The payout
   * of an item that is already Titip jual can still change.
   */
  readonly held: string | null;
  /** The item is Titip jual and pieces are here: only the payout can change. */
  readonly supplierFixed: boolean;
  /** Whether anything can be saved: not while the store's own item still has stock. */
  readonly canSave: boolean;
  /** Offered for a Titip jual item this store holds none of. */
  readonly canRemove: boolean;
  readonly dirty: boolean;
  readonly save: () => void;
  readonly remove: () => void;
}

/** Setting an item's Titip jual; `onDone` runs after a save or once it is the store's own again. */
export function useConsignmentForm(
  item: ConsignedItem,
  payoutNow: number | null,
  onDone: (removed: boolean) => void,
): ConsignmentForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [supplierId, setSupplierId] = useState(item.consignedBy);
  const [digits, setDigits] = useState(payoutNow === null ? '' : String(payoutNow));
  const [attempted, setAttempted] = useState(false);
  const payout = parseRupiah(digits, MAX_UNIT_COST);
  const payoutOk = payout !== null && payout >= 1;
  const holds = item.onHand !== 0 || item.rusak !== 0;
  const consigned = item.consignedBy !== null;

  const send = (terms: { supplierId: string; payout: number } | null): void => {
    void runner
      .run(() => runtime.run('setConsignment', { itemId: item.id, terms }))
      .then((result) => {
        if (result !== undefined) onDone(terms === null);
      });
  };

  return {
    runner,
    supplierId,
    setSupplierId: (next) => {
      // While pieces are here they stay that supplier's.
      if (!(holds && consigned)) setSupplierId(next);
    },
    payout: groupedRupiah(digits),
    setPayout: (typed) => {
      if (acceptsRupiahText(typed, MAX_UNIT_COST)) setDigits(rupiahDigits(typed));
    },
    supplierError:
      attempted && supplierId === null ? ti('inventory.consignment.supplierMissing') : undefined,
    payoutError: attempted && !payoutOk ? ti('inventory.consignment.payoutMissing') : undefined,
    held: !holds
      ? null
      : consigned
        ? ti('inventory.consignment.held')
        : ti('inventory.consignment.heldOwn'),
    supplierFixed: holds && consigned,
    canSave: !holds || consigned,
    canRemove: consigned && !holds,
    dirty:
      supplierId !== item.consignedBy || digits !== (payoutNow === null ? '' : String(payoutNow)),
    save: () => {
      if (runner.busy) return;
      if (supplierId === null || !payoutOk) {
        setAttempted(true);
        return;
      }
      if (supplierId === item.consignedBy && payout === payoutNow) {
        onDone(false);
        return;
      }
      send({ supplierId, payout });
    },
    remove: () => {
      if (!runner.busy) send(null);
    },
  };
}
