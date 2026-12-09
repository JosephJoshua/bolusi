/**
 * Bind an `InventoryRuntime` (the parts screens' port) over a composed `ModuleRuntime`, the twin of
 * the repair adapter. The registered inventory instance comes from `@bolusi/modules`, where its stock
 * rules are wired to each use's check.
 */
import {
  bindModulePort,
  readStoreKind,
  readStores,
  type CommandIdentity,
  type InvalidationBus,
  type ModuleRuntime,
} from '@bolusi/core';
import type { ClientDatabase } from '@bolusi/db-client';
import type { Kysely } from 'kysely';
import { inventoryModule } from '@bolusi/modules';
import { INVENTORY_TABLE } from '@bolusi/modules/inventory';
import type { InventoryRuntime } from '@bolusi/modules/inventory/screens';

export interface InventoryRuntimeDeps {
  readonly runtime: ModuleRuntime<ClientDatabase>;
  readonly invalidation: InvalidationBus;
  readonly identity: CommandIdentity;
  /** Where the business's store names are kept (the identity bundle's copy). */
  readonly db: Kysely<ClientDatabase>;
  /** The phone catalog search for the "fits" picker. */
  readonly searchModels?: InventoryRuntime['searchModels'];
  /** The camera's code scanner; absent where there is none. */
  readonly scanCode?: InventoryRuntime['scanCode'];
  /** The camera, for a photo of a filled count sheet. */
  readonly capturePhoto?: InventoryRuntime['capturePhoto'];
  /** The server's count-sheet reader for this person (`ai-transport.ts`); absent ⇒ no reading. */
  readonly readCountSheet?: InventoryRuntime['readCountSheet'];
  /** Shows a photo taken here, checked against its signed hash. */
  readonly loadPhoto?: InventoryRuntime['loadPhoto'];
  /** The system file picker for an Excel workbook; absent where there is none. */
  readonly pickSpreadsheet?: InventoryRuntime['pickSpreadsheet'];
}

export function createInventoryRuntime(deps: InventoryRuntimeDeps): InventoryRuntime {
  return {
    ...bindModulePort(inventoryModule, deps.runtime, deps.identity),
    subscribe: (listener) =>
      deps.invalidation.subscribeTables(Object.values(INVENTORY_TABLE), listener),
    searchModels: deps.searchModels,
    scanCode: deps.scanCode,
    capturePhoto: deps.capturePhoto,
    readCountSheet: deps.readCountSheet,
    loadPhoto: deps.loadPhoto,
    pickSpreadsheet: deps.pickSpreadsheet,
    storeKind: () => readStoreKind(deps.db),
    otherStores: async () =>
      (await readStores(deps.db)).filter((store) => store.id !== deps.identity.storeId),
  };
}
