// The `inventory` module's platform-free public surface. The registered instance is built in
// `@bolusi/modules` (it needs each use's check); this exports the parts it is built from.
export {
  defineInventoryModule,
  INVENTORY_PERMISSIONS,
  type InventoryModule,
  type InventoryModuleManifest,
} from './manifest.js';
export * from './constants.js';
export type * from './schema.js';
export type { PartUseCheck, PartUseTarget, PartUseTargets } from './part-use.js';
export type { CountSheetReadOutcome } from './opname/sheet-scan.js';
export { otherStoresStock, type StockElsewhereOutcome, type StoreStock } from './elsewhere.js';
export type {
  StockSinkTargets,
  StockSourceCheck,
  StockSourceTarget,
  StockSourceTargets,
} from './stock-source.js';
export { stockCostedOp, stockReceivedOp } from './commands.js';
export {
  foldCost,
  heldBefore,
  OWN_ITEM,
  shareOf,
  sliceOf,
  type ConsignmentTerm,
  type CostFold,
  type CostMovement,
} from './cost.js';
export { consignmentEntries, consignmentOwed, type ConsignmentEntry } from './consignment-owed.js';
export type { ConsignorTarget, SetConsignmentInput } from './consignment.js';
export { shopBarcode } from './barcode-label.js';
export { costedItems, type CostedMovement } from './use-costs.js';
export {
  NO_STOCK_PROFIT,
  stockProfitOfItem,
  type StockProfit,
  type StockProfitEach,
} from './stock-profit.js';
export { countLowersStock, INVENTORY_REFUSALS, movesIntoRusak } from './rules.js';
export { settlesLost } from './transfers/flags.js';
export { itemDocument, itemSearchSource } from './search.js';
export {
  COST_RECEIPTS_SHOWN,
  MOVEMENTS_SHOWN,
  PART_FILTERS,
  onTheWay,
  type CostReceiptRow,
  type ItemCostInput,
  type ItemCostRow,
  type UseCostRow,
  type GetPartInput,
  type ListPartsInput,
  type MovementRow,
  type MovementsByIdInput,
  type NamedMovementRow,
  type ItemDetailRow,
  type PartFilter,
  type ItemRow,
  type PartsForUseInput,
  type PartsForUseRow,
  type UsedPartRow,
} from './queries.js';
export type {
  AddPartInput,
  CountStockInput,
  EditPartInput,
  PriceStockInput,
  UsePartInput,
} from './commands.js';
export { transferActions, transferStage, type TransferLineState } from './transfers/state.js';
export {
  TRANSFER_FILTERS,
  type GetTransferInput,
  type ListTransfersInput,
  type TransferArrivalRow,
  type TransferDetailRow,
  type TransferFilter,
  type TransferRow,
  type TransferSettlementRow,
} from './transfers/queries.js';
export type {
  CancelTransferInput,
  ReceiveTransferInput,
  SendTransferInput,
  SettleTransferInput,
} from './transfers/commands.js';
export * from './reorder.js';
export {
  reorderPlan,
  type PartSource,
  type ReorderPlanOptions,
  type ReorderRow,
  type ReorderScope,
} from './reorder-plan.js';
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
