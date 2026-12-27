// The `inventory` module's platform-free public surface. The registered instance is built in
// `@bolusi/modules` (it needs each use's check); this exports the parts it is built from.
export {
  defineInventoryModule,
  INVENTORY_PERMISSIONS,
  type InventoryModule,
  type InventoryModuleManifest,
} from './manifest.js';
export * from './constants.js';
export {
  refusedItemsSubject,
  refusedOpnameSubject,
  refusedTransferSubject,
} from './refused-subject.js';
export type * from './schema.js';
export type { PartUseCheck, PartUseTarget, PartUseTargets } from './part-use.js';
export type { CountSheetReadOutcome } from './opname/sheet-scan.js';
export type { OpnameApproval, OpnameApprovals } from './opname/approval-state.js';
export { otherStoresStock, type StockElsewhereOutcome, type StoreStock } from './elsewhere.js';
export type {
  StockSinkTargets,
  StockSourceCheck,
  StockSourceTarget,
  StockSourceTargets,
} from './stock-source.js';
export { stockCostedOp, stockReceivedOp } from './commands.js';
export {
  byTime,
  foldCost,
  heldBefore,
  stockFlow,
  OWN_ITEM,
  shareOf,
  sliceOf,
  type ConsignmentTerm,
  type CostFold,
  type CostMovement,
  type StockChange,
} from './cost.js';
export { consignmentEntries, type ConsignmentEntry } from './consignment-owed.js';
export type { ConsignorTarget } from './consignment.js';
export { shopBarcode } from './barcode-label.js';
export { costedItems, type CostedMovement } from './use-costs.js';
export {
  heldIn,
  isStockLine,
  stockJournal,
  type Lot,
  type LotEvent,
  type StockAccount,
  type StockEntry,
  type StockEntryKind,
  type StockJournal,
} from './stock-journal.js';
export { oddCostsOf } from './odd-cost.js';
export { stockByPart } from './stock-sql.js';
export { countLowersStock, countOddlyHigh, INVENTORY_REFUSALS, movesIntoRusak } from './rules.js';
export { arrivesIntoRusak, settlesLost } from './transfers/flags.js';
export { itemDocument, itemSearchSource } from './search.js';
export {
  COST_RECEIPTS_SHOWN,
  MOVEMENTS_SHOWN,
  PART_FILTERS,
  onTheWay,
  type CostReceiptRow,
  type ItemCostRow,
  type UseCostRow,
  type ListPartsInput,
  type MovementRow,
  type NamedMovementRow,
  type ItemDetailRow,
  type PartFilter,
  type ItemRow,
  type PartsForUseRow,
  type UsedPartRow,
} from './queries.js';
export { transferActions, transferStage, type TransferLineState } from './transfers/state.js';
export {
  TRANSFER_FILTERS,
  type TransferArrivalRow,
  type TransferDetailRow,
  type TransferFilter,
  type TransferRow,
  type TransferSettlementRow,
} from './transfers/queries.js';
export * from './reorder.js';
export {
  reorderPlan,
  type PartSource,
  type ReorderPlanOptions,
  type ReorderRow,
  type ReorderScope,
  gudangsOf,
  waitingPieces,
} from './reorder-plan.js';
export { registerInventoryCatalog, ti } from './i18n.js';
export { movementChange, movementTitle } from './labels.js';
export { SLOW_DAYS, slowItems, type SlowItem, type SlowScope } from './slow-items.js';
export {
  REORDER_SOURCE_KINDS,
  sourceKey,
  transferSupplies,
  type ReorderSource,
  type ReorderSourceKind,
  type ReorderSupply,
  type ReorderSupplyInput,
  type ReorderSupplySource,
} from './reorder-supplies.js';
