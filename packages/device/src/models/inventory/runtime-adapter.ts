/**
 * Bind an `InventoryRuntime` (the parts screens' port) over a composed `ModuleRuntime`, the twin of
 * the repair adapter. The registered inventory instance comes from `@bolusi/modules`, where its stock
 * rules are wired to each use's check.
 */
import {
  bindModulePort,
  OP_SYNC_STATUS_TABLE,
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

import { readOpnameApprovals } from '../../bootstrap/opname-approvals.js';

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
  /** Every store's stock of some parts, read live as this person (`ai-transport.ts`). */
  readonly stockElsewhere?: InventoryRuntime['stockElsewhere'];
  /** Shows a photo taken here, checked against its signed hash. */
  readonly loadPhoto?: InventoryRuntime['loadPhoto'];
  /** The system file picker for an Excel workbook; absent where there is none. */
  readonly pickSpreadsheet?: InventoryRuntime['pickSpreadsheet'];
  /** Where barcode labels print; absent where this device prints none. */
  readonly labelPrinter?: InventoryRuntime['labelPrinter'];
}

export function createInventoryRuntime(deps: InventoryRuntimeDeps): InventoryRuntime {
  return {
    ...bindModulePort(inventoryModule, deps.runtime, deps.identity),
    subscribe: (listener) =>
      deps.invalidation.subscribeTables(
        [...Object.values(INVENTORY_TABLE), OP_SYNC_STATUS_TABLE],
        listener,
      ),
    opnameApprovals: (ids) => readOpnameApprovals(deps.db, ids, deps.identity.userId),
    searchModels: deps.searchModels,
    scanCode: deps.scanCode,
    capturePhoto: deps.capturePhoto,
    readCountSheet: deps.readCountSheet,
    stockElsewhere: elsewhereOf(deps.stockElsewhere, deps.identity.storeId),
    loadPhoto: deps.loadPhoto,
    pickSpreadsheet: deps.pickSpreadsheet,
    labelPrinter: deps.labelPrinter,
    storeKind: () => readStoreKind(deps.db, deps.identity.storeId),
    otherStores: async () =>
      (await readStores(deps.db)).filter((store) => store.id !== deps.identity.storeId),
  };
}

/** The read with this device's own store left out: "elsewhere" is every store but this one. */
function elsewhereOf(
  read: InventoryRuntime['stockElsewhere'],
  homeStoreId: string | null,
): InventoryRuntime['stockElsewhere'] {
  if (read === undefined) return undefined;
  return async (itemIds) => {
    const outcome = await read(itemIds);
    if (outcome.kind !== 'listed') return outcome;
    const stores = outcome.res.stores.filter((store) => store.id !== homeStoreId);
    return { kind: 'listed', res: { stores } };
  };
}
