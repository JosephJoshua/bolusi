/**
 * Bind a `PurchasingRuntime` (the "Belanja" screens' port) over a composed `ModuleRuntime`, the
 * twin of the inventory adapter. Orders re-read when stock moves too, since a receipt adds both.
 */
import {
  bindModulePort,
  readStores,
  type CommandIdentity,
  type InvalidationBus,
  type ModuleRuntime,
} from '@bolusi/core';
import type { ClientDatabase } from '@bolusi/db-client';
import type { Kysely } from 'kysely';
import { purchasingModule } from '@bolusi/modules';
import { INVENTORY_TABLE } from '@bolusi/modules/inventory';
import { PURCHASING_TABLE } from '@bolusi/modules/purchasing';
import type { PurchasingRuntime } from '@bolusi/modules/purchasing/screens';

export interface PurchasingRuntimeDeps {
  readonly runtime: ModuleRuntime<ClientDatabase>;
  readonly invalidation: InvalidationBus;
  readonly identity: CommandIdentity;
  /** The device's database, for the business's stores as the last bundle listed them. */
  readonly db: Kysely<ClientDatabase>;
  /** How the store signs its orders (the slips' name). */
  readonly storeName?: PurchasingRuntime['storeName'];
  /** The camera, for the supplier's nota. */
  readonly capturePhoto?: PurchasingRuntime['capturePhoto'];
  /** The server's nota reader for this person (`ai-transport.ts`); absent ⇒ no reading. */
  readonly readNota?: PurchasingRuntime['readNota'];
  /** Parts and suppliers that keep coming back faulty, for this person (`ai-transport.ts`). */
  readonly oftenFaulty?: PurchasingRuntime['oftenFaulty'];
  /** What an order would do to the forecast, as this person; absent ⇒ not said. */
  readonly checkSpend?: PurchasingRuntime['checkSpend'];
  /** Shows a photo kept on an order, checked against its signed hash. */
  readonly loadPhoto?: PurchasingRuntime['loadPhoto'];
}

export function createPurchasingRuntime(deps: PurchasingRuntimeDeps): PurchasingRuntime {
  return {
    ...bindModulePort(purchasingModule, deps.runtime, deps.identity),
    subscribe: (listener) =>
      deps.invalidation.subscribeTables(
        // Orders show part names, which a rename changes; receiving is in the purchasing tables, and
        // what a delivery cost in inventory's.
        // What is owed a Gudang moves with its Kiriman arriving here.
        [
          ...Object.values(PURCHASING_TABLE),
          INVENTORY_TABLE.items,
          INVENTORY_TABLE.costs,
          INVENTORY_TABLE.transferArrivals,
        ],
        listener,
      ),
    storeName: deps.storeName,
    capturePhoto: deps.capturePhoto,
    readNota: deps.readNota,
    oftenFaulty: deps.oftenFaulty,
    checkSpend: deps.checkSpend,
    loadPhoto: deps.loadPhoto,
    gudangs: async () =>
      (await readStores(deps.db))
        .filter(
          (store) =>
            store.id !== deps.identity.storeId &&
            store.kind !== undefined &&
            store.kind !== 'store',
        )
        .map((store) => ({ id: store.id, name: store.name })),
  };
}
