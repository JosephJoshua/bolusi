// The `inventory` module manifest: the business's parts list and each store's stock.
//
// Built by a function because the take and put-back rules check each use through the module that
// owns it (part-use.ts). The composition root (`@bolusi/modules`) builds the one instance every app
// registers, with repair's check for servisan.
import { defineModule, type ModuleDefinition, type ModuleManifest } from '@bolusi/core';

import {
  inventoryCategoriesTable,
  inventoryCostsTable,
  inventoryMinimumsTable,
  inventoryItemCategoriesTable,
  inventoryItemFacetsTable,
  inventoryItemFitsTable,
  inventoryItemsTable,
  inventoryMovementsTable,
} from './applier.js';
import {
  inventoryMarkupHistoryTable,
  inventoryMarkupsTable,
  inventoryTransferPricesTable,
} from './transfers/shipping-price.js';
import { inventoryTransferTrackingTable } from './transfers/tracking.js';
import {
  inventoryArrivalDaysTable,
  inventoryOrderEveryTable,
  inventoryReorderSourcesTable,
} from './reorder-settings.js';
import {
  setArrivalDaysHandler,
  setArrivalDaysInput,
  setOrderEveryHandler,
  setOrderEveryInput,
  setReorderSourceHandler,
  setReorderSourceInput,
} from './reorder-commands.js';
import type { ReorderSupplySource } from './reorder-supplies.js';
import {
  declineStockRequestHandler,
  declineStockRequestInput,
  getStockRequestQuery,
  inventoryStockRequestsTable,
  listStockRequestsQuery,
  requestedPartsQuery,
  requestStockHandler,
  requestStockInput,
  withdrawStockRequestHandler,
  withdrawStockRequestInput,
} from './transfers/requests.js';
import { assignBarcodesHandler, assignBarcodesInput } from './barcode-assign.js';
import { setItemPackHandler, setItemPackInput } from './item-pack.js';
import {
  inventoryConsignmentTermsTable,
  inventoryMovementOwnersTable,
  setConsignmentHandler,
  consignorsQuery,
  setConsignmentInput,
  type ConsignorTarget,
} from './consignment.js';
import {
  priceTransferLineHandler,
  priceTransferLineInput,
  setMarkupHandler,
  setMarkupInput,
} from './transfers/shipping-price-commands.js';
import { markupsQuery, shippingPricesQuery } from './transfers/shipping-price-queries.js';
import {
  addCategoryHandler,
  addCategoryInput,
  addItemHandler,
  addItemsHandler,
  addItemsInput,
  addOptionsHandler,
  addOptionsInput,
  importItemsHandler,
  importItemsInput,
  addItemInput,
  countStockHandler,
  countStockInput,
  setMinimumHandler,
  setMinimumInput,
  editCategoryHandler,
  editCategoryInput,
  editItemHandler,
  editItemInput,
  moveOptionsHandler,
  moveOptionsInput,
  priceStockHandler,
  priceStockInput,
  setOpeningCostHandler,
  setOpeningCostInput,
  putBackPartHandler,
  putBackPartInput,
  changeRusakCauseHandler,
  changeRusakCauseInput,
  moveFromRusakHandler,
  moveRusakInput,
  moveToRusakHandler,
  moveToRusakInput,
  takeFromPhoneHandler,
  takeFromPhoneInput,
  takePartHandler,
  takeForWorkHandler,
  takeForWorkInput,
  putBackFromWorkHandler,
  putBackFromWorkInput,
  usePartInput,
} from './commands.js';
import { INVENTORY_MODULE_ID, INVENTORY_PERMISSION, INVENTORY_TABLE } from './constants.js';
import { inventoryOperations } from './operations.js';
import type { OutsidePartUseTargets } from './part-use.js';
import {
  countBelowZeroQuery,
  countItemsQuery,
  facetValuesQuery,
  findByCodeQuery,
  getItemQuery,
  productOptionsQuery,
  importMatchesQuery,
  sameItemsQuery,
  itemReordersQuery,
  reorderSourcesQuery,
  slowPartsQuery,
  waitedItemsQuery,
  itemsFittingQuery,
  averageCostsQuery,
  itemCostQuery,
  useCostQuery,
  itemsInCategoryQuery,
  listCategoriesQuery,
  listItemsQuery,
  partsForUseQuery,
  partsFromPhoneQuery,
  takenFieldValuesQuery,
  receivedStockQuery,
  movementsByIdQuery,
} from './queries.js';
import { lastCostsQuery, oddCostsQuery } from './odd-cost.js';
import { INVENTORY_REFUSALS } from './rules.js';
import type { InventoryDatabase } from './schema.js';
import type { StockSinkTargets, StockSourceTargets } from './stock-source.js';
import {
  inventoryOpnameCountsTable,
  inventoryOpnameRecountsTable,
  inventoryOpnameSheetPhotosTable,
  inventoryOpnameSheetsTable,
  inventoryOpnamesTable,
} from './opname/applier.js';
import {
  applyOpnameHandler,
  applyOpnameInput,
  approveOpnameHandler,
  approveOpnameInput,
  askOpnameRecountHandler,
  askOpnameRecountInput,
  countOpnameHandler,
  countOpnameInput,
  printOpnameSheetHandler,
  printOpnameSheetInput,
  rejectOpnameHandler,
  rejectOpnameInput,
  startOpnameHandler,
  startOpnameInput,
  submitOpnameHandler,
  submitOpnameInput,
} from './opname/commands.js';
import {
  currentOpnameQuery,
  listOpnamesQuery,
  nextOpnameNumberQuery,
  opnameApprovalPlanQuery,
  opnameReviewQuery,
  opnameSheetPrintQuery,
  opnameSheetQuery,
  opnameSheetsQuery,
} from './opname/queries.js';
import {
  inventoryTransferArrivalLinesTable,
  inventoryTransferArrivalsTable,
  inventoryTransferDamageLinesTable,
  inventoryTransferDamagesTable,
  inventoryTransferLinesTable,
  inventoryTransferSettlementLinesTable,
  inventoryTransferSettlementsTable,
  inventoryTransfersTable,
} from './transfers/applier.js';
import {
  cancelTransferHandler,
  trackTransferHandler,
  trackTransferInput,
  cancelTransferInput,
  receiveTransferHandler,
  receiveTransferInput,
  voidTransferArrivalHandler,
  voidTransferArrivalInput,
  sendTransferHandler,
  sendTransferInput,
  settleTransferHandler,
  settleTransferInput,
} from './transfers/commands.js';
import {
  getTransferQuery,
  listTransfersQuery,
  nextTransferNumberQuery,
} from './transfers/queries.js';
import {
  decideBrokenHandler,
  decideBrokenInput,
  withdrawTransferDamageHandler,
  withdrawTransferDamageInput,
} from './transfers/damage.js';
import { flaggedTransferRecordsQuery } from './transfers/flags.js';
import { goodsReachedQuery } from './transfers/reached.js';

export const INVENTORY_PERMISSIONS = {
  [INVENTORY_PERMISSION.read]: {
    scope: 'store',
    isDangerous: false,
    description: 'Can see the parts list and how many of each part the store has.',
  },
  [INVENTORY_PERMISSION.manageCategories]: {
    scope: 'tenant',
    isDangerous: false,
    description:
      'Can set up the categories of the list, the fields their items fill in and how those items are named.',
  },
  [INVENTORY_PERMISSION.manageItems]: {
    scope: 'store',
    isDangerous: false,
    description:
      "Can add items (spareparts, and later accessories and other goods) to the business's list and edit them.",
  },
  [INVENTORY_PERMISSION.count]: {
    scope: 'store',
    // A count sets what the store has, so a wrong one could hide parts that went missing.
    isDangerous: true,
    decision: false,
    description: 'Can set how many of each part the store has, from a count.',
  },
  [INVENTORY_PERMISSION.useParts]: {
    scope: 'store',
    isDangerous: false,
    description: 'Can take parts for a servisan being worked on and put unused ones back.',
  },
  [INVENTORY_PERMISSION.correctUse]: {
    scope: 'store',
    // Parts taken onto a finished servisan leave the shelf with no work to show for them, so on a
    // shared device the server checks who did it with their approval PIN.
    isDangerous: true,
    decision: true,
    description:
      'Can take or put back parts on a servisan that is no longer being worked on, to correct it.',
  },
  [INVENTORY_PERMISSION.receive]: {
    scope: 'store',
    isDangerous: false,
    description:
      "Can add parts that arrived to the store's stock: on a supplier order, or sent by another store.",
  },
  [INVENTORY_PERMISSION.transfer]: {
    scope: 'store',
    isDangerous: false,
    description:
      "Can send parts from the store's stock to another store, and cancel a send before anything arrives.",
  },
  [INVENTORY_PERMISSION.settleTransfer]: {
    scope: 'store',
    // Writing sent parts off closes a shortfall that could hide parts taken on the way.
    isDangerous: true,
    decision: true,
    description:
      'Can settle parts a transfer from the store never delivered: back into stock, or written off with a reason.',
  },
  [INVENTORY_PERMISSION.restoreRusak]: {
    scope: 'store',
    // Parts out of Rusak count as usable again: a loss could be hidden that way.
    isDangerous: true,
    decision: true,
    description: "Can move damaged parts out of Rusak and back into the store's stock.",
  },
  [INVENTORY_PERMISSION.voidReceipt]: {
    scope: 'store',
    // Taking received parts back out of stock could hide where they went.
    isDangerous: true,
    decision: true,
    description:
      "Can void a received supplier delivery or Kiriman arrival, or a supplier's answer to a return, taking its parts back out of stock.",
  },
  [INVENTORY_PERMISSION.returnParts]: {
    scope: 'store',
    // Parts leave the business, and a credit lowers what the store owes: both could hide a loss.
    isDangerous: true,
    decision: true,
    description:
      'Can send parts back to a supplier from stock or Rusak, and settle the return: a replacement in, parts the supplier refused back, or credit.',
  },
  [INVENTORY_PERMISSION.manageOpname]: {
    scope: 'store',
    isDangerous: false,
    description:
      'Can start a stock opname, end its counting, send parts back for a recount, and cancel it.',
  },
  [INVENTORY_PERMISSION.approveOpname]: {
    scope: 'store',
    // Approving writes missing parts off, so it could hide parts that went missing.
    isDangerous: true,
    decision: true,
    description: "Can approve a stock opname, setting the store's stock to what was counted.",
  },
  [INVENTORY_PERMISSION.setShippingPrice]: {
    scope: 'store',
    // The harga kirim is what the other stores pay the Gudang: a wrong one moves money between them.
    isDangerous: true,
    decision: true,
    description:
      "Can set the Gudang's markup per category and a Kiriman's price per part: what the stores it sends to pay for them.",
  },
  [INVENTORY_PERMISSION.setConsignment]: {
    scope: 'store',
    // The payout is what the business will owe the supplier for every piece that is gone.
    isDangerous: true,
    decision: true,
    description:
      "Can make an item one supplier's Titip jual (consignment) and set what a piece pays that supplier.",
  },
  [INVENTORY_PERMISSION.readCost]: {
    scope: 'store',
    isDangerous: false,
    description:
      "Can see what parts cost to buy and the store's average cost of each, and, with the receive permission, fix a buy price.",
  },
} as const;

export function inventoryModuleManifest(
  targets: OutsidePartUseTargets,
  sources: StockSourceTargets,
  sinks: StockSinkTargets,
  consignors: ConsignorTarget,
  /** Supplies from outside the module, for smart reordering (purchasing's supplier orders). */
  supplies: readonly ReorderSupplySource[] = [],
) {
  return {
    id: INVENTORY_MODULE_ID,

    operations: inventoryOperations(targets, sources, sinks, consignors),
    refusals: INVENTORY_REFUSALS.reasons,

    // DDL lives in the client and server migrations, as for repair.
    projections: {
      tables: {
        [INVENTORY_TABLE.items]: inventoryItemsTable,
        [INVENTORY_TABLE.movements]: inventoryMovementsTable,
        [INVENTORY_TABLE.fits]: inventoryItemFitsTable,
        [INVENTORY_TABLE.facets]: inventoryItemFacetsTable,
        [INVENTORY_TABLE.itemCategories]: inventoryItemCategoriesTable,
        [INVENTORY_TABLE.categories]: inventoryCategoriesTable,
        [INVENTORY_TABLE.transfers]: inventoryTransfersTable,
        [INVENTORY_TABLE.transferLines]: inventoryTransferLinesTable,
        [INVENTORY_TABLE.transferArrivals]: inventoryTransferArrivalsTable,
        [INVENTORY_TABLE.transferArrivalLines]: inventoryTransferArrivalLinesTable,
        [INVENTORY_TABLE.transferSettlements]: inventoryTransferSettlementsTable,
        [INVENTORY_TABLE.transferSettlementLines]: inventoryTransferSettlementLinesTable,
        [INVENTORY_TABLE.transferDamages]: inventoryTransferDamagesTable,
        [INVENTORY_TABLE.transferDamageLines]: inventoryTransferDamageLinesTable,
        [INVENTORY_TABLE.costs]: inventoryCostsTable,
        [INVENTORY_TABLE.opnames]: inventoryOpnamesTable,
        [INVENTORY_TABLE.opnameRecounts]: inventoryOpnameRecountsTable,
        [INVENTORY_TABLE.opnameSheets]: inventoryOpnameSheetsTable,
        [INVENTORY_TABLE.opnameCounts]: inventoryOpnameCountsTable,
        [INVENTORY_TABLE.opnameSheetPhotos]: inventoryOpnameSheetPhotosTable,
        [INVENTORY_TABLE.minimums]: inventoryMinimumsTable,
        [INVENTORY_TABLE.arrivalDays]: inventoryArrivalDaysTable,
        [INVENTORY_TABLE.orderEvery]: inventoryOrderEveryTable,
        [INVENTORY_TABLE.reorderSources]: inventoryReorderSourcesTable,
        [INVENTORY_TABLE.markups]: inventoryMarkupsTable,
        [INVENTORY_TABLE.markupHistory]: inventoryMarkupHistoryTable,
        [INVENTORY_TABLE.transferPrices]: inventoryTransferPricesTable,
        [INVENTORY_TABLE.transferTracking]: inventoryTransferTrackingTable,
        [INVENTORY_TABLE.stockRequests]: inventoryStockRequestsTable,
        [INVENTORY_TABLE.consignmentTerms]: inventoryConsignmentTermsTable,
        [INVENTORY_TABLE.movementOwners]: inventoryMovementOwnersTable,
      },
    },

    permissions: INVENTORY_PERMISSIONS,

    commands: {
      addCategory: {
        permission: INVENTORY_PERMISSION.manageCategories,
        input: addCategoryInput,
        handler: addCategoryHandler,
      },
      editCategory: {
        permission: INVENTORY_PERMISSION.manageCategories,
        input: editCategoryInput,
        handler: editCategoryHandler,
      },
      addItem: {
        permission: INVENTORY_PERMISSION.manageItems,
        input: addItemInput,
        handler: addItemHandler,
      },
      addItems: {
        permission: INVENTORY_PERMISSION.manageItems,
        input: addItemsInput,
        handler: addItemsHandler,
      },
      addOptions: {
        permission: INVENTORY_PERMISSION.manageItems,
        input: addOptionsInput,
        handler: addOptionsHandler,
      },
      importItems: {
        permission: INVENTORY_PERMISSION.manageItems,
        input: importItemsInput,
        handler: importItemsHandler,
      },
      editItem: {
        permission: INVENTORY_PERMISSION.manageItems,
        input: editItemInput,
        handler: editItemHandler,
      },
      moveOptions: {
        permission: INVENTORY_PERMISSION.manageItems,
        input: moveOptionsInput,
        handler: moveOptionsHandler,
      },
      setMinimum: {
        permission: INVENTORY_PERMISSION.manageItems,
        input: setMinimumInput,
        handler: setMinimumHandler,
      },
      setArrivalDays: {
        permission: INVENTORY_PERMISSION.manageItems,
        input: setArrivalDaysInput,
        handler: setArrivalDaysHandler,
      },
      setOrderEvery: {
        permission: INVENTORY_PERMISSION.manageItems,
        input: setOrderEveryInput,
        handler: setOrderEveryHandler,
      },
      setReorderSource: {
        permission: INVENTORY_PERMISSION.manageItems,
        input: setReorderSourceInput,
        handler: setReorderSourceHandler,
      },
      countStock: {
        permission: INVENTORY_PERMISSION.count,
        input: countStockInput,
        handler: countStockHandler,
      },
      takePart: {
        permission: INVENTORY_PERMISSION.useParts,
        input: usePartInput,
        handler: takePartHandler,
      },
      putBackPart: {
        permission: INVENTORY_PERMISSION.useParts,
        input: putBackPartInput,
        handler: putBackPartHandler,
      },
      takeForWork: {
        permission: INVENTORY_PERMISSION.useParts,
        input: takeForWorkInput,
        handler: takeForWorkHandler,
      },
      putBackFromWork: {
        permission: INVENTORY_PERMISSION.useParts,
        input: putBackFromWorkInput,
        handler: putBackFromWorkHandler,
      },
      takeFromPhone: {
        permission: INVENTORY_PERMISSION.receive,
        input: takeFromPhoneInput,
        handler: takeFromPhoneHandler,
      },
      moveToRusak: {
        permission: INVENTORY_PERMISSION.count,
        input: moveToRusakInput,
        handler: moveToRusakHandler,
      },
      changeRusakCause: {
        permission: INVENTORY_PERMISSION.restoreRusak,
        input: changeRusakCauseInput,
        handler: changeRusakCauseHandler,
      },
      moveFromRusak: {
        permission: INVENTORY_PERMISSION.restoreRusak,
        input: moveRusakInput,
        handler: moveFromRusakHandler,
      },
      sendTransfer: {
        permission: INVENTORY_PERMISSION.transfer,
        input: sendTransferInput,
        handler: sendTransferHandler,
      },
      receiveTransfer: {
        permission: INVENTORY_PERMISSION.receive,
        input: receiveTransferInput,
        handler: receiveTransferHandler,
      },
      voidTransferArrival: {
        permission: INVENTORY_PERMISSION.voidReceipt,
        input: voidTransferArrivalInput,
        handler: voidTransferArrivalHandler,
      },
      cancelTransfer: {
        permission: INVENTORY_PERMISSION.transfer,
        input: cancelTransferInput,
        handler: cancelTransferHandler,
      },
      settleTransfer: {
        permission: INVENTORY_PERMISSION.settleTransfer,
        input: settleTransferInput,
        handler: settleTransferHandler,
      },
      decideBroken: {
        permission: INVENTORY_PERMISSION.settleTransfer,
        input: decideBrokenInput,
        handler: decideBrokenHandler,
      },
      withdrawTransferDamage: {
        permission: INVENTORY_PERMISSION.receive,
        input: withdrawTransferDamageInput,
        handler: withdrawTransferDamageHandler,
      },
      trackTransfer: {
        permission: INVENTORY_PERMISSION.transfer,
        input: trackTransferInput,
        handler: trackTransferHandler,
      },
      requestStock: {
        permission: INVENTORY_PERMISSION.transfer,
        input: requestStockInput,
        handler: requestStockHandler,
      },
      declineStockRequest: {
        permission: INVENTORY_PERMISSION.transfer,
        input: declineStockRequestInput,
        handler: declineStockRequestHandler,
      },
      withdrawStockRequest: {
        permission: INVENTORY_PERMISSION.transfer,
        input: withdrawStockRequestInput,
        handler: withdrawStockRequestHandler,
      },
      assignBarcodes: {
        permission: INVENTORY_PERMISSION.receive,
        input: assignBarcodesInput,
        handler: assignBarcodesHandler,
      },
      setItemPack: {
        permission: INVENTORY_PERMISSION.manageItems,
        input: setItemPackInput,
        handler: setItemPackHandler,
      },
      setConsignment: {
        permission: INVENTORY_PERMISSION.setConsignment,
        input: setConsignmentInput,
        handler: setConsignmentHandler,
      },
      setMarkup: {
        permission: INVENTORY_PERMISSION.setShippingPrice,
        input: setMarkupInput,
        handler: setMarkupHandler,
      },
      priceTransferLine: {
        permission: INVENTORY_PERMISSION.setShippingPrice,
        input: priceTransferLineInput,
        handler: priceTransferLineHandler,
      },
      priceStock: {
        permission: INVENTORY_PERMISSION.receive,
        input: priceStockInput,
        handler: priceStockHandler,
      },
      setOpeningCost: {
        permission: INVENTORY_PERMISSION.readCost,
        input: setOpeningCostInput,
        handler: setOpeningCostHandler,
      },
      startOpname: {
        permission: INVENTORY_PERMISSION.manageOpname,
        input: startOpnameInput,
        handler: startOpnameHandler,
      },
      printOpnameSheet: {
        permission: INVENTORY_PERMISSION.count,
        input: printOpnameSheetInput,
        handler: printOpnameSheetHandler,
      },
      countOpname: {
        permission: INVENTORY_PERMISSION.count,
        input: countOpnameInput,
        handler: countOpnameHandler,
      },
      submitOpname: {
        permission: INVENTORY_PERMISSION.count,
        input: submitOpnameInput,
        handler: submitOpnameHandler,
      },
      askOpnameRecount: {
        permission: INVENTORY_PERMISSION.manageOpname,
        input: askOpnameRecountInput,
        handler: askOpnameRecountHandler,
      },
      approveOpname: {
        permission: INVENTORY_PERMISSION.approveOpname,
        input: approveOpnameInput,
        handler: approveOpnameHandler,
      },
      applyOpname: {
        permission: INVENTORY_PERMISSION.approveOpname,
        input: applyOpnameInput,
        handler: applyOpnameHandler,
      },
      rejectOpname: {
        permission: INVENTORY_PERMISSION.manageOpname,
        input: rejectOpnameInput,
        handler: rejectOpnameHandler,
      },
    },

    queries: {
      listItems: listItemsQuery(supplies),
      countBelowZero: countBelowZeroQuery,
      goodsReached: goodsReachedQuery,
      countItems: countItemsQuery(supplies),
      getItem: getItemQuery,
      productOptions: productOptionsQuery,
      importMatches: importMatchesQuery,
      sameItems: sameItemsQuery,
      itemReorders: itemReordersQuery(supplies),
      reorderSources: reorderSourcesQuery(supplies),
      slowParts: slowPartsQuery,
      waitedItems: waitedItemsQuery,
      partsForUse: partsForUseQuery,
      partsFromPhone: partsFromPhoneQuery,
      takenFieldValues: takenFieldValuesQuery,
      itemsFitting: itemsFittingQuery,
      listCategories: listCategoriesQuery,
      facetValues: facetValuesQuery,
      findByCode: findByCodeQuery,
      itemsInCategory: itemsInCategoryQuery,
      listTransfers: listTransfersQuery,
      listStockRequests: listStockRequestsQuery,
      requestedParts: requestedPartsQuery,
      getStockRequest: getStockRequestQuery,
      getTransfer: getTransferQuery,
      flaggedTransferRecords: flaggedTransferRecordsQuery,
      nextTransferNumber: nextTransferNumberQuery,
      receivedStock: receivedStockQuery,
      movementsById: movementsByIdQuery,
      averageCosts: averageCostsQuery,
      lastCosts: lastCostsQuery,
      oddCosts: oddCostsQuery,
      itemCost: itemCostQuery,
      consignors: consignorsQuery(consignors),
      markups: markupsQuery,
      shippingPrices: shippingPricesQuery,
      useCost: useCostQuery,
      currentOpname: currentOpnameQuery,
      listOpnames: listOpnamesQuery,
      opnameSheet: opnameSheetQuery,
      opnameSheetPrint: opnameSheetPrintQuery,
      opnameSheets: opnameSheetsQuery,
      opnameReview: opnameReviewQuery,
      opnameApprovalPlan: opnameApprovalPlanQuery,
      nextOpnameNumber: nextOpnameNumberQuery,
    },
  } as const satisfies ModuleManifest<InventoryDatabase>;
}

export type InventoryModuleManifest = ReturnType<typeof inventoryModuleManifest>;
export type InventoryModule = ModuleDefinition<InventoryDatabase, InventoryModuleManifest>;

export function defineInventoryModule(
  targets: OutsidePartUseTargets,
  sources: StockSourceTargets,
  sinks: StockSinkTargets,
  consignors: ConsignorTarget,
  supplies: readonly ReorderSupplySource[] = [],
): InventoryModule {
  return defineModule<InventoryDatabase, InventoryModuleManifest>(
    inventoryModuleManifest(targets, sources, sinks, consignors, supplies),
  );
}
