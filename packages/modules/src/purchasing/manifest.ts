// The `purchasing` module manifest: suppliers, orders to them, and receiving what arrives.
import { defineModule, type ModuleDefinition, type ModuleManifest } from '@bolusi/core';

import {
  purchasingNotaPhotosTable,
  purchasingOrderLinesTable,
  purchasingOrdersTable,
  purchasingReceiptLinesTable,
  purchasingReceiptsTable,
  purchasingSuppliersTable,
  purchasingSupplierWordsTable,
} from './applier.js';
import { purchasingBillLinesTable, purchasingBillsTable } from './bills/applier.js';
import { orderBillsQuery } from './bills/landed.js';
import {
  editBillHandler,
  editBillInput,
  recordBillHandler,
  recordBillInput,
  recordOpeningBillHandler,
  recordOpeningBillInput,
  voidBillHandler,
  voidBillInput,
} from './bills/commands.js';
import { BILL_OPERATIONS } from './bills/operations.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import { purchasingPaymentsTable } from './payments/applier.js';
import {
  paySupplierHandler,
  paySupplierInput,
  voidSupplierPaymentHandler,
  voidSupplierPaymentInput,
} from './payments/commands.js';
import { PAYMENT_OPERATIONS } from './payments/operations.js';
import { purchasingGudangPaymentsTable } from './gudang/applier.js';
import {
  payGudangHandler,
  payGudangInput,
  voidGudangPaymentHandler,
  voidGudangPaymentInput,
} from './gudang/commands.js';
import { GUDANG_PAYMENT_OPERATIONS } from './gudang/operations.js';
import { gudangAccountQuery, gudangAccountsQuery, gudangPaymentQuery } from './gudang/queries.js';
import {
  purchasingRefundsTable,
  receiveSupplierRefundHandler,
  receiveSupplierRefundInput,
  REFUND_OPERATIONS,
} from './payments/refunds.js';
import {
  paymentSourcesQuery,
  supplierCreditQuery,
  paymentPartiesQuery,
  supplierRefundsQuery,
  supplierPaymentGivenBackQuery,
  supplierPaymentQuery,
} from './payments/queries.js';
import {
  billItemsQuery,
  getBillQuery,
  listBillsQuery,
  nextBillNumberQuery,
} from './bills/queries.js';
import {
  addNotaPhotoHandler,
  addNotaPhotoInput,
  addSupplierHandler,
  addSupplierInput,
  cancelOrderHandler,
  cancelOrderInput,
  draftOrderHandler,
  draftOrderInput,
  editOrderHandler,
  editOrderInput,
  editSupplierHandler,
  editSupplierInput,
  receiveOrderHandler,
  receiveOrderInput,
  voidReceiptHandler,
  voidReceiptInput,
} from './commands.js';
import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { PURCHASING_MODULE_ID, PURCHASING_PERMISSION, PURCHASING_TABLE } from './constants.js';
import {
  purchasingCreditsTable,
  purchasingReturnLinesTable,
  purchasingReturnSettlementLinesTable,
  purchasingReturnSettlementsTable,
  purchasingReturnUndoneTable,
  purchasingReturnsTable,
} from './returns/applier.js';
import {
  sendReturnHandler,
  sendReturnInput,
  settleReturnHandler,
  settleReturnInput,
  cancelReturnHandler,
  cancelReturnInput,
  undoReturnAnswerHandler,
  undoReturnAnswerInput,
  voidSupplierCreditHandler,
  voidSupplierCreditInput,
} from './returns/commands.js';
import { RETURN_OPERATIONS } from './returns/operations.js';
import {
  noteReturnShippingHandler,
  noteReturnShippingInput,
  setItemWarrantyHandler,
  setItemWarrantyInput,
  setSupplierWarrantyHandler,
  setSupplierWarrantyInput,
} from './claims/commands.js';
import {
  CLAIM_OPERATIONS,
  purchasingItemWarrantiesTable,
  purchasingReturnShippingTable,
  purchasingReturnTrackingTable,
} from './claims/operations.js';
import {
  claimableQuery,
  itemWarrantyQuery,
  returnShippingQuery,
  shippingDrawersQuery,
} from './claims/queries.js';
import {
  receiveConsignmentHandler,
  receiveConsignmentInput,
  takeBackConsignmentHandler,
  takeBackConsignmentInput,
} from './consignment/commands.js';
import {
  CONSIGNMENT_OPERATIONS,
  purchasingConsignmentMoveLinesTable,
  purchasingConsignmentMovesTable,
} from './consignment/operations.js';
import { consignmentDebtsQuery, supplierConsignmentQuery } from './consignment/queries.js';
import {
  answeredReturnQuery,
  getReturnQuery,
  listReturnsQuery,
  nextReturnNumberQuery,
  returnCreditsQuery,
} from './returns/queries.js';
import { PURCHASING_OPERATIONS } from './operations.js';
import {
  getOrderQuery,
  listOrdersQuery,
  listSuppliersQuery,
  nextOrderNumberQuery,
  orderCostsQuery,
  orderItemsQuery,
  supplierWordsQuery,
  receiptOrdersQuery,
  repricedDeliveriesQuery,
} from './queries.js';
import { incompleteDeliveriesQuery } from './incomplete.js';
import { PURCHASING_REFUSALS } from './rules.js';
import type { PurchasingDatabase } from './schema.js';

export const PURCHASING_PERMISSIONS = {
  [PURCHASING_PERMISSION.buy]: {
    scope: 'store',
    isDangerous: false,
    description:
      "Can keep the business's suppliers, order parts from them for the store and receive what arrives.",
  },
  [PURCHASING_PERMISSION.bills]: {
    scope: 'store',
    isDangerous: false,
    description:
      "Can record and read the suppliers' bills for the store, with what each part cost to buy.",
  },
  [PURCHASING_PERMISSION.paySuppliers]: {
    scope: 'store',
    // Paying a supplier is money leaving the business, from the drawer or a bank account.
    isDangerous: true,
    decision: true,
    description:
      "Can pay the store's suppliers from the cash drawer, a store bank account or the owner's own money, and cancel a payment.",
  },
} as const;

const P = PURCHASING_PERMISSION;

export const purchasingModuleManifest = {
  id: PURCHASING_MODULE_ID,

  operations: {
    ...PURCHASING_OPERATIONS,
    ...BILL_OPERATIONS,
    ...PAYMENT_OPERATIONS,
    ...REFUND_OPERATIONS,
    ...RETURN_OPERATIONS,
    ...CLAIM_OPERATIONS,
    ...GUDANG_PAYMENT_OPERATIONS,
    ...CONSIGNMENT_OPERATIONS,
  },
  refusals: PURCHASING_REFUSALS.reasons,

  // DDL lives in the client and server migrations, as for inventory.
  projections: {
    tables: {
      [PURCHASING_TABLE.suppliers]: purchasingSuppliersTable,
      [PURCHASING_TABLE.orders]: purchasingOrdersTable,
      [PURCHASING_TABLE.orderLines]: purchasingOrderLinesTable,
      [PURCHASING_TABLE.receipts]: purchasingReceiptsTable,
      [PURCHASING_TABLE.receiptLines]: purchasingReceiptLinesTable,
      [PURCHASING_TABLE.bills]: purchasingBillsTable,
      [PURCHASING_TABLE.billLines]: purchasingBillLinesTable,
      [PURCHASING_TABLE.payments]: purchasingPaymentsTable,
      [PURCHASING_TABLE.consignmentMoves]: purchasingConsignmentMovesTable,
      [PURCHASING_TABLE.consignmentMoveLines]: purchasingConsignmentMoveLinesTable,
      [PURCHASING_TABLE.returns]: purchasingReturnsTable,
      [PURCHASING_TABLE.returnLines]: purchasingReturnLinesTable,
      [PURCHASING_TABLE.returnSettlements]: purchasingReturnSettlementsTable,
      [PURCHASING_TABLE.returnSettlementLines]: purchasingReturnSettlementLinesTable,
      [PURCHASING_TABLE.returnUndone]: purchasingReturnUndoneTable,
      [PURCHASING_TABLE.credits]: purchasingCreditsTable,
      [PURCHASING_TABLE.refunds]: purchasingRefundsTable,
      [PURCHASING_TABLE.notaPhotos]: purchasingNotaPhotosTable,
      [PURCHASING_TABLE.supplierWords]: purchasingSupplierWordsTable,
      [PURCHASING_TABLE.gudangPayments]: purchasingGudangPaymentsTable,
      [PURCHASING_TABLE.itemWarranties]: purchasingItemWarrantiesTable,
      [PURCHASING_TABLE.returnTracking]: purchasingReturnTrackingTable,
      [PURCHASING_TABLE.returnShipping]: purchasingReturnShippingTable,
    },
  },

  permissions: PURCHASING_PERMISSIONS,

  commands: {
    addSupplier: { permission: P.buy, input: addSupplierInput, handler: addSupplierHandler },
    editSupplier: { permission: P.buy, input: editSupplierInput, handler: editSupplierHandler },
    draftOrder: { permission: P.buy, input: draftOrderInput, handler: draftOrderHandler },
    editOrder: { permission: P.buy, input: editOrderInput, handler: editOrderHandler },
    cancelOrder: { permission: P.buy, input: cancelOrderInput, handler: cancelOrderHandler },
    receiveOrder: {
      permission: INVENTORY_PERMISSION.receive,
      input: receiveOrderInput,
      handler: receiveOrderHandler,
    },
    voidReceipt: {
      permission: INVENTORY_PERMISSION.voidReceipt,
      input: voidReceiptInput,
      handler: voidReceiptHandler,
    },
    addNotaPhoto: { permission: P.buy, input: addNotaPhotoInput, handler: addNotaPhotoHandler },
    recordBill: { permission: P.bills, input: recordBillInput, handler: recordBillHandler },
    editBill: { permission: P.bills, input: editBillInput, handler: editBillHandler },
    recordOpeningBill: {
      permission: MONEY_PERMISSION.recordAccountMoney,
      input: recordOpeningBillInput,
      handler: recordOpeningBillHandler,
    },
    voidBill: { permission: P.bills, input: voidBillInput, handler: voidBillHandler },
    paySupplier: {
      permission: P.paySuppliers,
      input: paySupplierInput,
      handler: paySupplierHandler,
    },
    receiveSupplierRefund: {
      permission: P.paySuppliers,
      input: receiveSupplierRefundInput,
      handler: receiveSupplierRefundHandler,
    },
    voidSupplierPayment: {
      permission: P.paySuppliers,
      input: voidSupplierPaymentInput,
      handler: voidSupplierPaymentHandler,
    },
    payGudang: { permission: P.paySuppliers, input: payGudangInput, handler: payGudangHandler },
    voidGudangPayment: {
      permission: P.paySuppliers,
      input: voidGudangPaymentInput,
      handler: voidGudangPaymentHandler,
    },
    receiveConsignment: {
      permission: INVENTORY_PERMISSION.receive,
      input: receiveConsignmentInput,
      handler: receiveConsignmentHandler,
    },
    takeBackConsignment: {
      permission: INVENTORY_PERMISSION.receive,
      input: takeBackConsignmentInput,
      handler: takeBackConsignmentHandler,
    },
    sendReturn: {
      // Its ops' rules ask for one of `RETURN_SEND_PERMISSIONS`.
      permission: INVENTORY_PERMISSION.read,
      input: sendReturnInput,
      handler: sendReturnHandler,
    },
    settleReturn: {
      permission: INVENTORY_PERMISSION.returnParts,
      input: settleReturnInput,
      handler: settleReturnHandler,
    },
    setSupplierWarranty: {
      permission: P.buy,
      input: setSupplierWarrantyInput,
      handler: setSupplierWarrantyHandler,
    },
    setItemWarranty: {
      permission: P.buy,
      input: setItemWarrantyInput,
      handler: setItemWarrantyHandler,
    },
    noteReturnShipping: {
      // Its ops' rules ask for one of `RETURN_SEND_PERMISSIONS`.
      permission: INVENTORY_PERMISSION.read,
      input: noteReturnShippingInput,
      handler: noteReturnShippingHandler,
    },
    cancelReturn: {
      permission: INVENTORY_PERMISSION.returnParts,
      input: cancelReturnInput,
      handler: cancelReturnHandler,
    },
    undoReturnAnswer: {
      permission: INVENTORY_PERMISSION.voidReceipt,
      input: undoReturnAnswerInput,
      handler: undoReturnAnswerHandler,
    },
    voidSupplierCredit: {
      permission: P.bills,
      input: voidSupplierCreditInput,
      handler: voidSupplierCreditHandler,
    },
  },

  queries: {
    listSuppliers: listSuppliersQuery,
    listOrders: listOrdersQuery,
    getOrder: getOrderQuery,
    orderCosts: orderCostsQuery,
    orderItems: orderItemsQuery,
    supplierWords: supplierWordsQuery,
    receiptOrders: receiptOrdersQuery,
    repricedDeliveries: repricedDeliveriesQuery,
    incompleteDeliveries: incompleteDeliveriesQuery,
    nextOrderNumber: nextOrderNumberQuery,
    listBills: listBillsQuery,
    getBill: getBillQuery,
    nextBillNumber: nextBillNumberQuery,
    billItems: billItemsQuery,
    orderBills: orderBillsQuery,
    supplierPayment: supplierPaymentQuery,
    supplierPaymentGivenBack: supplierPaymentGivenBackQuery,
    paymentParties: paymentPartiesQuery,
    supplierCredit: supplierCreditQuery,
    supplierRefunds: supplierRefundsQuery,
    supplierConsignment: supplierConsignmentQuery,
    consignmentDebts: consignmentDebtsQuery,
    paymentSources: paymentSourcesQuery,
    listReturns: listReturnsQuery,
    getReturn: getReturnQuery,
    answeredReturn: answeredReturnQuery,
    returnCredits: returnCreditsQuery,
    nextReturnNumber: nextReturnNumberQuery,
    claimable: claimableQuery,
    itemWarranty: itemWarrantyQuery,
    returnShipping: returnShippingQuery,
    shippingDrawers: shippingDrawersQuery,
    gudangAccounts: gudangAccountsQuery,
    gudangAccount: gudangAccountQuery,
    gudangPayment: gudangPaymentQuery,
  },
} as const satisfies ModuleManifest<PurchasingDatabase>;

export type PurchasingModuleManifest = typeof purchasingModuleManifest;
export type PurchasingModule = ModuleDefinition<PurchasingDatabase, PurchasingModuleManifest>;

export const purchasingModule: PurchasingModule = defineModule<
  PurchasingDatabase,
  PurchasingModuleManifest
>(purchasingModuleManifest);
