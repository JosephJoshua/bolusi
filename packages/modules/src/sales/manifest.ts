// The `sales` module manifest: selling goods over the counter (product-scope.md, "POS: selling
// goods"). It holds the price categories, each customer's category and bon limit, and sell prices.
import { defineModule, type ModuleDefinition, type ModuleManifest } from '@bolusi/core';

import {
  salesCheckoutsTable,
  salesReturnLinesTable,
  salesReturnsTable,
  salesPriceHistoryTable,
  salesCategoryBonLimitsTable,
  salesSaleLinesTable,
  salesSalesTable,
  salesStorePriceHistoryTable,
  salesCustomerBonLimitsTable,
  salesOpeningAnswersTable,
  salesOpeningBonsTable,
  salesCustomerCategoriesTable,
  salesPriceCategoriesTable,
  salesPricesTable,
  salesStorePricesTable,
  salesPriceRulesTable,
  salesWarrantiesTable,
  salesCashRoundingTable,
  salesPaketVersionsTable,
  salesSalePaketsTable,
  salesWarrantyClaimsTable,
  salesOrderWordsTable,
  salesQuotesTable,
  salesQuoteLinesTable,
  salesQuoteDownPaymentsTable,
  salesOrderLinksTable,
  salesBillingsTable,
  salesCustomerKtpMarksTable,
  salesCustomerKtpsTable,
  salesEmptiedCartsTable,
} from './applier.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import { REPAIR_PERMISSION } from '../repair/constants.js';
import {
  customerBonsQuery,
  customerKtpQuery,
  customerQuery,
  customerSalesQuery,
  customersQuery,
} from './customers.js';
import { billingsQuery } from './billing.js';
import {
  counterOrderQuery,
  counterOrdersQuery,
  salesCounterOrdersTable,
} from './counter-orders.js';
import {
  addSaleCustomerHandler,
  addSaleCustomerInput,
  recordEmptiedCartHandler,
  recordEmptiedCartInput,
  recordSaleHandler,
  recordSaleInput,
  cancelSaleHandler,
  returnSaleInput,
  returnSaleHandler,
  exchangeSaleInput,
  exchangeSaleHandler,
  cancelSaleInput,
  setCustomerBonLimitHandler,
  setCustomerBonLimitInput,
  answerOpeningHandler,
  answerOpeningInput,
  recordOpeningBonHandler,
  recordOpeningBonInput,
  voidOpeningBonHandler,
  voidOpeningBonInput,
  recordBillSentHandler,
  recordBillSentInput,
  recordPaymentPromiseHandler,
  recordPaymentPromiseInput,
  setCustomerCategoryHandler,
  setCustomerCategoryInput,
  setOrderLinkHandler,
  setOrderLinkInput,
  keepCustomerKtpHandler,
  keepCustomerKtpInput,
  setPriceCategoriesHandler,
  setPriceCategoriesInput,
  setPriceRulesHandler,
  setPriceRulesInput,
  setManyPricesHandler,
  setManyPricesInput,
  setPricesHandler,
  setPricesInput,
  setStorePricesHandler,
  setStorePricesInput,
  setWarrantiesHandler,
  setWarrantiesInput,
  setCashRoundingHandler,
  setCashRoundingInput,
  claimWarrantyHandler,
  claimWarrantyInput,
  learnOrderWordsHandler,
  learnOrderWordsInput,
  sendCounterOrderHandler,
  sendCounterOrderInput,
  takeCounterOrderHandler,
  takeCounterOrderInput,
  closeCounterOrderHandler,
  closeCounterOrderInput,
  writeQuoteHandler,
  writeQuoteInput,
  cancelQuoteHandler,
  cancelQuoteInput,
  takeQuoteDownPaymentHandler,
  takeQuoteDownPaymentInput,
} from './commands.js';
import { nextQuoteNumberQuery, quoteQuery, quotesQuery } from './quotes.js';
import { SALES_MODULE_ID, SALES_PERMISSION, SALES_TABLE } from './constants.js';
import { SALES_OPERATIONS } from './operations.js';
import {
  bonOverLimitQuery,
  arrivedLateQuery,
  quotesSoldTwiceQuery,
  bonOverdueQuery,
  customerTermsQuery,
  handoverBonQuery,
  openingAnswerQuery,
  openingBonCustomersQuery,
  saleBuyersQuery,
  openingCustomersQuery,
  itemPricesQuery,
  priceRulesQuery,
  resellerPricesSetQuery,
  priceRuleCostsQuery,
  nextSaleNumberQuery,
  priceCategoriesQuery,
  saleCustomersQuery,
  saleItemsQuery,
  saleQuery,
  daySalesQuery,
  dayReturnsQuery,
  findSalesQuery,
  claimedSaleQuery,
  salesByNumberQuery,
  warrantiesQuery,
  cashRoundingQuery,
  paketsQuery,
  orderWordsQuery,
} from './queries.js';
import { SALES_REFUSALS } from './rules.js';
import { setPaketHandler, setPaketInput } from './paket.js';
import type { SalesDatabase } from './schema.js';

export const SALES_PERMISSIONS = {
  [SALES_PERMISSION.read]: {
    scope: 'store',
    isDangerous: false,
    description:
      'Can see the price categories, sell prices and which category each customer buys at.',
  },
  [SALES_PERMISSION.manageCategories]: {
    scope: 'tenant',
    isDangerous: true,
    decision: true,
    description: 'Can set the price categories and their default bon limits.',
  },
  [SALES_PERMISSION.setCustomerCategory]: {
    scope: 'store',
    // A cheaper category is a standing discount for that customer.
    isDangerous: true,
    decision: true,
    description: 'Can put a customer in a price category such as Reseller or Grosir.',
  },
  [SALES_PERMISSION.bill]: {
    scope: 'store',
    // No decision: it changes no money and no price, so it works offline on a shared device too.
    isDangerous: false,
    description: 'Can see which customers to bill, send bills and note promises to pay.',
  },
  [SALES_PERMISSION.setBonLimit]: {
    scope: 'store',
    isDangerous: true,
    decision: true,
    description: 'Can give a customer their own bon limit.',
  },
  [SALES_PERMISSION.setPrices]: {
    scope: 'tenant',
    isDangerous: true,
    decision: true,
    description: "Can set the sell prices on the business's list.",
  },
  [SALES_PERMISSION.setStorePrices]: {
    scope: 'store',
    // A store price under the list is a discount on every sale of that item.
    isDangerous: true,
    decision: true,
    description: "Can set the store's own sell prices apart from the business's list.",
  },
  [SALES_PERMISSION.sell]: {
    scope: 'store',
    isDangerous: false,
    description: "Can sell goods at the counter, at the customer's category prices.",
  },
  [SALES_PERMISSION.prepare]: {
    scope: 'store',
    isDangerous: false,
    description: 'Can enter what a customer wants and send it to the cashier to be paid.',
  },
  [SALES_PERMISSION.discount]: {
    scope: 'store',
    isDangerous: true,
    decision: true,
    description: 'Can take an amount off a sale with a reason, within their price drop limit.',
    limit: 'priceDrop',
  },
  [SALES_PERMISSION.returnLate]: {
    scope: 'store',
    // Goods taken back long after the sale could hide a sale that never happened.
    isDangerous: true,
    decision: true,
    description: 'Can take goods back after the return days are over.',
  },
  [SALES_PERMISSION.readKtp]: {
    scope: 'store',
    isDangerous: true,
    // Reading changes nothing, so it asks for no approval PIN.
    decision: false,
    description: 'Can see the NIK and photo of the KTP kept for a customer.',
  },
} as const;

const P = SALES_PERMISSION;

export const salesModuleManifest = {
  id: SALES_MODULE_ID,

  operations: SALES_OPERATIONS,
  refusals: SALES_REFUSALS.reasons,

  // DDL lives in the client and server migrations, as for pay.
  projections: {
    tables: {
      [SALES_TABLE.priceCategories]: salesPriceCategoriesTable,
      [SALES_TABLE.customerCategories]: salesCustomerCategoriesTable,
      [SALES_TABLE.customerBonLimits]: salesCustomerBonLimitsTable,
      [SALES_TABLE.categoryBonLimits]: salesCategoryBonLimitsTable,
      [SALES_TABLE.prices]: salesPricesTable,
      [SALES_TABLE.storePrices]: salesStorePricesTable,
      [SALES_TABLE.priceHistory]: salesPriceHistoryTable,
      [SALES_TABLE.storePriceHistory]: salesStorePriceHistoryTable,
      [SALES_TABLE.priceRules]: salesPriceRulesTable,
      [SALES_TABLE.sales]: salesSalesTable,
      [SALES_TABLE.saleLines]: salesSaleLinesTable,
      [SALES_TABLE.checkouts]: salesCheckoutsTable,
      [SALES_TABLE.returns]: salesReturnsTable,
      [SALES_TABLE.returnLines]: salesReturnLinesTable,
      [SALES_TABLE.warranties]: salesWarrantiesTable,
      [SALES_TABLE.warrantyClaims]: salesWarrantyClaimsTable,
      [SALES_TABLE.orderWords]: salesOrderWordsTable,
      [SALES_TABLE.cashRounding]: salesCashRoundingTable,
      [SALES_TABLE.paketVersions]: salesPaketVersionsTable,
      [SALES_TABLE.salePakets]: salesSalePaketsTable,
      [SALES_TABLE.openingBons]: salesOpeningBonsTable,
      [SALES_TABLE.openingAnswers]: salesOpeningAnswersTable,
      [SALES_TABLE.quotes]: salesQuotesTable,
      [SALES_TABLE.quoteLines]: salesQuoteLinesTable,
      [SALES_TABLE.quoteDownPayments]: salesQuoteDownPaymentsTable,
      [SALES_TABLE.orderLinks]: salesOrderLinksTable,
      [SALES_TABLE.customerKtps]: salesCustomerKtpsTable,
      [SALES_TABLE.customerKtpMarks]: salesCustomerKtpMarksTable,
      [SALES_TABLE.emptiedCarts]: salesEmptiedCartsTable,
      [SALES_TABLE.billings]: salesBillingsTable,
      [SALES_TABLE.counterOrders]: salesCounterOrdersTable,
    },
  },

  permissions: SALES_PERMISSIONS,

  commands: {
    // A customer added at the till joins the list Servisan keeps, under the same permission.
    addSaleCustomer: {
      permission: REPAIR_PERMISSION.intake,
      input: addSaleCustomerInput,
      handler: addSaleCustomerHandler,
    },
    setPriceCategories: {
      permission: P.manageCategories,
      input: setPriceCategoriesInput,
      handler: setPriceCategoriesHandler,
    },
    setCustomerCategory: {
      permission: P.setCustomerCategory,
      input: setCustomerCategoryInput,
      handler: setCustomerCategoryHandler,
    },
    recordBillSent: {
      permission: P.bill,
      input: recordBillSentInput,
      handler: recordBillSentHandler,
    },
    recordPaymentPromise: {
      permission: P.bill,
      input: recordPaymentPromiseInput,
      handler: recordPaymentPromiseHandler,
    },
    setOrderLink: {
      permission: P.setCustomerCategory,
      input: setOrderLinkInput,
      handler: setOrderLinkHandler,
    },
    setCustomerBonLimit: {
      permission: P.setBonLimit,
      input: setCustomerBonLimitInput,
      handler: setCustomerBonLimitHandler,
    },
    keepCustomerKtp: {
      permission: P.sell,
      input: keepCustomerKtpInput,
      handler: keepCustomerKtpHandler,
    },
    answerOpening: {
      permission: MONEY_PERMISSION.recordAccountMoney,
      input: answerOpeningInput,
      handler: answerOpeningHandler,
    },
    recordOpeningBon: {
      permission: MONEY_PERMISSION.recordAccountMoney,
      input: recordOpeningBonInput,
      handler: recordOpeningBonHandler,
    },
    voidOpeningBon: {
      permission: MONEY_PERMISSION.recordAccountMoney,
      input: voidOpeningBonInput,
      handler: voidOpeningBonHandler,
    },
    setPrices: {
      permission: P.setPrices,
      input: setPricesInput,
      handler: setPricesHandler,
    },
    setManyPrices: {
      permission: P.setPrices,
      input: setManyPricesInput,
      handler: setManyPricesHandler,
    },
    setStorePrices: {
      permission: P.setStorePrices,
      input: setStorePricesInput,
      handler: setStorePricesHandler,
    },
    setPriceRules: {
      permission: P.setPrices,
      input: setPriceRulesInput,
      handler: setPriceRulesHandler,
    },
    recordEmptiedCart: {
      permission: P.sell,
      input: recordEmptiedCartInput,
      handler: recordEmptiedCartHandler,
    },
    recordSale: {
      permission: P.sell,
      input: recordSaleInput,
      handler: recordSaleHandler,
    },
    // "Batalkan penjualan": giving a sale's money back, as a refund is.
    cancelSale: {
      permission: MONEY_PERMISSION.refund,
      input: cancelSaleInput,
      handler: cancelSaleHandler,
    },
    returnSale: {
      permission: MONEY_PERMISSION.refund,
      input: returnSaleInput,
      handler: returnSaleHandler,
    },
    exchangeSale: {
      permission: P.sell,
      input: exchangeSaleInput,
      handler: exchangeSaleHandler,
    },
    setWarranties: {
      permission: P.setPrices,
      input: setWarrantiesInput,
      handler: setWarrantiesHandler,
    },
    setPaket: {
      permission: P.setPrices,
      input: setPaketInput,
      handler: setPaketHandler,
    },
    setCashRounding: {
      permission: P.setStorePrices,
      input: setCashRoundingInput,
      handler: setCashRoundingHandler,
    },
    claimWarranty: {
      permission: P.sell,
      input: claimWarrantyInput,
      handler: claimWarrantyHandler,
    },
    learnOrderWords: {
      permission: P.sell,
      input: learnOrderWordsInput,
      handler: learnOrderWordsHandler,
    },
    sendCounterOrder: {
      permission: P.prepare,
      input: sendCounterOrderInput,
      handler: sendCounterOrderHandler,
    },
    takeCounterOrder: {
      permission: P.sell,
      input: takeCounterOrderInput,
      handler: takeCounterOrderHandler,
    },
    closeCounterOrder: {
      permission: P.prepare,
      input: closeCounterOrderInput,
      handler: closeCounterOrderHandler,
    },
    writeQuote: {
      permission: P.sell,
      input: writeQuoteInput,
      handler: writeQuoteHandler,
    },
    cancelQuote: {
      permission: P.sell,
      input: cancelQuoteInput,
      handler: cancelQuoteHandler,
    },
    takeQuoteDownPayment: {
      permission: P.sell,
      input: takeQuoteDownPaymentInput,
      handler: takeQuoteDownPaymentHandler,
    },
  },

  queries: {
    priceCategories: priceCategoriesQuery,
    bonOverLimit: bonOverLimitQuery,
    arrivedLate: arrivedLateQuery,
    quotesSoldTwice: quotesSoldTwiceQuery,
    counterOrders: counterOrdersQuery,
    counterOrder: counterOrderQuery,
    bonOverdue: bonOverdueQuery,
    customerTerms: customerTermsQuery,
    handoverBon: handoverBonQuery,
    openingCustomers: openingCustomersQuery,
    openingAnswer: openingAnswerQuery,
    openingBonCustomers: openingBonCustomersQuery,
    saleBuyers: saleBuyersQuery,
    itemPrices: itemPricesQuery,
    priceRules: priceRulesQuery,
    resellerPricesSet: resellerPricesSetQuery,
    priceRuleCosts: priceRuleCostsQuery,
    nextSaleNumber: nextSaleNumberQuery,
    saleItems: saleItemsQuery,
    sale: saleQuery,
    daySales: daySalesQuery,
    dayReturns: dayReturnsQuery,
    findSales: findSalesQuery,
    saleCustomers: saleCustomersQuery,
    customers: customersQuery,
    customer: customerQuery,
    customerKtp: customerKtpQuery,
    customerSales: customerSalesQuery,
    customerBons: customerBonsQuery,
    billings: billingsQuery,
    warranties: warrantiesQuery,
    cashRounding: cashRoundingQuery,
    pakets: paketsQuery,
    salesByNumber: salesByNumberQuery,
    claimedSale: claimedSaleQuery,
    orderWords: orderWordsQuery,
    quotes: quotesQuery,
    quote: quoteQuery,
    nextQuoteNumber: nextQuoteNumberQuery,
  },
} as const satisfies ModuleManifest<SalesDatabase>;

export type SalesModuleManifest = typeof salesModuleManifest;
export type SalesModule = ModuleDefinition<SalesDatabase, SalesModuleManifest>;

export const salesModule: SalesModule = defineModule<SalesDatabase, SalesModuleManifest>(
  salesModuleManifest,
);
