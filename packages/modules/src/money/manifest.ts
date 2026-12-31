// The `money` module manifest: the store's money ledger (product-scope.md, "Repair payments").
//
// Built by `createMoneyModule` from the document sources of the modules that charge customers, so
// the money rules can check a charge against its document without importing those modules. The
// one list (`ALL_MODULES`, src/index.ts) is where the sources are handed in.
import { defineModule, type ModuleDefinition, type ModuleManifest } from '@bolusi/core';

import {
  moneyAccountsTable,
  moneyCategoriesTable,
  moneyCostLimitsTable,
  moneyEntriesTable,
  moneyLinesTable,
  moneyOwnerEntriesTable,
  moneyOwnerLinesTable,
} from './applier.js';
import {
  bankChargesQuery,
  moveBankMoneyInput,
  voidBankMoveHandler,
  voidBankMoveInput,
} from './bank-moves.js';
import {
  adjustCashHandler,
  adjustCashInput,
  countCashHandler,
  correctCardSettlementHandler,
  correctCardSettlementInput,
  settleCardsHandler,
  settleCardsInput,
  voidCardSettlementHandler,
  countCashInput,
  moveBankMoneyHandler,
  moveCashHandler,
  moveCashInput,
  receiveDebtsHandler,
  receiveDebtsInput,
  receivePaymentsHandler,
  receivePaymentsInput,
  reduceChargeHandler,
  reduceChargeInput,
  refundHandler,
  refundInput,
  saveAccountHandler,
  saveAccountInput,
  saveCentralAccountHandler,
  saveCentralAccountInput,
  saveCategoryHandler,
  saveCategoryInput,
  saveDrawerHandler,
  setCostLimitHandler,
  setCostLimitInput,
  setCentralMethodFeeHandler,
  setMethodFeeHandler,
  setMethodFeeInput,
  saveDrawerInput,
  voidPaymentHandler,
  voidPaymentInput,
  checkPaymentHandler,
  checkPaymentInput,
  checkPaymentsHandler,
  checkPaymentsInput,
  writeOffDepositHandler,
  writeOffDepositInput,
  openDepositHandler,
  openDepositInput,
  voidDepositOpeningHandler,
  voidDepositOpeningInput,
  voidCashMoveHandler,
  voidCashMoveInput,
  saveRecurringCostHandler,
  saveRecurringCostInput,
  skipRecurringMonthHandler,
  skipRecurringMonthInput,
} from './commands.js';
import {
  bookEntriesQuery,
  recordBookEntryHandler,
  recordBookEntryInput,
  setLoanDueHandler,
  setLoanDueInput,
  voidBookEntryHandler,
  voidBookEntryInput,
} from './book-entries.js';
import { methodFeesQuery, moneyFeeRatesTable } from './bank-fees.js';
import { qrisDayPaymentsQuery, qrisDaysQuery } from './qris-days.js';
import { cardMachinesQuery, cardPaymentsQuery, cardSettlementsQuery } from './card-settlements.js';
import { MONEY_MODULE_ID, MONEY_PERMISSION, MONEY_TABLE } from './constants.js';
import type { MoneyDocumentSources } from './documents.js';
import { createMoneyOperations } from './operations.js';
import type { MoneyPayoutSources } from './payouts.js';
import {
  cashDrawerQuery,
  cashedOutTodayQuery,
  costLimitQuery,
  costsTakenQuery,
  drawerUntilCountQuery,
  createVoidCountQuery,
  createCustomerDepositQuery,
  documentMoneyQuery,
  drawersQuery,
  moneyCategoriesQuery,
  createMoneyPositionsQuery,
  depositsHeldQuery,
  depositUsesQuery,
  createMoneyEntriesQuery,
  createOpenBalancesQuery,
  paymentAccountsQuery,
  paymentChecksQuery,
  cashHandoversQuery,
  storeStartQuery,
  countsShrunkQuery,
  paidTwiceQuery,
} from './queries.js';
import { MONEY_REFUSALS } from './rules.js';
import {
  moneyRecurringCostsTable,
  moneyRecurringSettledTable,
  recurringCostsQuery,
  recurringDueQuery,
  recurringTwiceQuery,
} from './recurring.js';
import type { OutsideJobSource } from './outside-job.js';
import type { MoneyDatabase } from './schema.js';

function moneyManifest(
  sources: MoneyDocumentSources,
  payouts: MoneyPayoutSources,
  outsideJobs: OutsideJobSource,
) {
  return {
    id: MONEY_MODULE_ID,

    operations: createMoneyOperations(sources, payouts, outsideJobs),
    refusals: MONEY_REFUSALS.reasons,

    // DDL lives in the client and server migrations, as for repair.
    projections: {
      tables: {
        [MONEY_TABLE.accounts]: moneyAccountsTable,
        [MONEY_TABLE.entries]: moneyEntriesTable,
        [MONEY_TABLE.lines]: moneyLinesTable,
        [MONEY_TABLE.categories]: moneyCategoriesTable,
        [MONEY_TABLE.ownerEntries]: moneyOwnerEntriesTable,
        [MONEY_TABLE.ownerLines]: moneyOwnerLinesTable,
        [MONEY_TABLE.recurringCosts]: moneyRecurringCostsTable,
        [MONEY_TABLE.recurringSettled]: moneyRecurringSettledTable,
        [MONEY_TABLE.feeRates]: moneyFeeRatesTable,
        [MONEY_TABLE.costLimits]: moneyCostLimitsTable,
      },
    },

    permissions: {
      [MONEY_PERMISSION.read]: {
        scope: 'store',
        isDangerous: false,
        description:
          "Can see the store's money: payments, refunds, the cash drawer and unpaid bills.",
      },
      [MONEY_PERMISSION.receive]: {
        scope: 'store',
        isDangerous: false,
        description:
          'Can take payments from customers and give back what a customer paid beyond their bill.',
      },
      [MONEY_PERMISSION.refund]: {
        scope: 'store',
        // Money back beyond an overpayment, or a lower bill, is how cash goes missing.
        isDangerous: true,
        decision: true,
        description: 'Can give customers money back and lower what a customer owes.',
        limit: 'refund',
      },
      [MONEY_PERMISSION.voidPayment]: {
        scope: 'store',
        isDangerous: true,
        decision: true,
        description: 'Can cancel a payment that was recorded by mistake.',
        limit: 'refund',
      },
      [MONEY_PERMISSION.checkPayments]: {
        scope: 'store',
        // Whoever ticks payments off decides which missing ones get noticed.
        isDangerous: true,
        decision: true,
        description:
          'Can tick transfer, QRIS and card payments off against the bank statement, or flag one as missing.',
      },
      [MONEY_PERMISSION.moveCash]: {
        scope: 'store',
        isDangerous: true,
        decision: false,
        description:
          'Can take cash out of the drawer (for the owner, an expense, a bank deposit) or put cash in.',
      },
      [MONEY_PERMISSION.countCash]: {
        scope: 'store',
        isDangerous: false,
        description: 'Can count the cash drawer at closing.',
      },
      [MONEY_PERMISSION.adjustCash]: {
        scope: 'store',
        isDangerous: true,
        decision: true,
        description: "Can settle a difference between the counted cash and the store's records.",
      },
      [MONEY_PERMISSION.extendCredit]: {
        scope: 'store',
        isDangerous: true,
        decision: true,
        description: 'Can let a customer take their phone before paying in full, leaving a debt.',
        limit: 'credit',
      },
      [MONEY_PERMISSION.manageAccounts]: {
        scope: 'store',
        isDangerous: true,
        decision: true,
        description: "Can add and change the store's QRIS, card machine and bank accounts.",
      },
      [MONEY_PERMISSION.manageCentralAccounts]: {
        scope: 'tenant',
        isDangerous: true,
        decision: true,
        description:
          'Can add and change the QRIS, card machine and bank accounts shared by stores.',
      },
      [MONEY_PERMISSION.manageCategories]: {
        scope: 'tenant',
        isDangerous: false,
        description: 'Can add and rename the categories of store costs and other money coming in.',
      },
      [MONEY_PERMISSION.recordIncome]: {
        scope: 'store',
        isDangerous: false,
        description: 'Can record money that comes into the drawer other than from a customer.',
      },
      [MONEY_PERMISSION.recordAccountMoney]: {
        scope: 'store',
        // No count ever checks an account, so on a shared device the owner proves it with a PIN.
        isDangerous: true,
        decision: true,
        description:
          'Can record a store cost paid from, or other money received into, a QRIS, card machine or bank account.',
      },
    },

    commands: {
      saveAccount: {
        permission: MONEY_PERMISSION.manageAccounts,
        input: saveAccountInput,
        handler: saveAccountHandler,
      },
      saveDrawer: {
        permission: MONEY_PERMISSION.manageAccounts,
        input: saveDrawerInput,
        handler: saveDrawerHandler,
      },
      setCostLimit: {
        permission: MONEY_PERMISSION.manageAccounts,
        input: setCostLimitInput,
        handler: setCostLimitHandler,
      },
      saveCentralAccount: {
        permission: MONEY_PERMISSION.manageCentralAccounts,
        input: saveCentralAccountInput,
        handler: saveCentralAccountHandler,
      },
      setMethodFee: {
        permission: MONEY_PERMISSION.recordAccountMoney,
        input: setMethodFeeInput,
        handler: setMethodFeeHandler,
      },
      setCentralMethodFee: {
        permission: MONEY_PERMISSION.manageCentralAccounts,
        input: setMethodFeeInput,
        handler: setCentralMethodFeeHandler,
      },
      receivePayments: {
        permission: MONEY_PERMISSION.receive,
        input: receivePaymentsInput,
        handler: receivePaymentsHandler,
      },
      receiveDebts: {
        permission: MONEY_PERMISSION.receive,
        input: receiveDebtsInput,
        handler: receiveDebtsHandler,
      },
      voidPayment: {
        permission: MONEY_PERMISSION.voidPayment,
        input: voidPaymentInput,
        handler: voidPaymentHandler,
      },
      writeOffDeposit: {
        permission: MONEY_PERMISSION.checkPayments,
        input: writeOffDepositInput,
        handler: writeOffDepositHandler,
      },
      openDeposit: {
        permission: MONEY_PERMISSION.recordAccountMoney,
        input: openDepositInput,
        handler: openDepositHandler,
      },
      voidDepositOpening: {
        permission: MONEY_PERMISSION.recordAccountMoney,
        input: voidDepositOpeningInput,
        handler: voidDepositOpeningHandler,
      },
      checkPayment: {
        permission: MONEY_PERMISSION.checkPayments,
        input: checkPaymentInput,
        handler: checkPaymentHandler,
      },
      checkPayments: {
        permission: MONEY_PERMISSION.checkPayments,
        input: checkPaymentsInput,
        handler: checkPaymentsHandler,
      },
      refund: {
        permission: MONEY_PERMISSION.receive,
        input: refundInput,
        handler: refundHandler,
      },
      reduceCharge: {
        permission: MONEY_PERMISSION.refund,
        input: reduceChargeInput,
        handler: reduceChargeHandler,
      },
      moveCash: {
        permission: MONEY_PERMISSION.moveCash,
        input: moveCashInput,
        handler: moveCashHandler,
      },
      countCash: {
        permission: MONEY_PERMISSION.countCash,
        input: countCashInput,
        handler: countCashHandler,
      },
      settleCards: {
        permission: MONEY_PERMISSION.countCash,
        input: settleCardsInput,
        handler: settleCardsHandler,
      },
      correctCardSettlement: {
        permission: MONEY_PERMISSION.countCash,
        input: correctCardSettlementInput,
        handler: correctCardSettlementHandler,
      },
      voidCardSettlement: {
        permission: MONEY_PERMISSION.adjustCash,
        input: voidPaymentInput,
        handler: voidCardSettlementHandler,
      },
      adjustCash: {
        permission: MONEY_PERMISSION.adjustCash,
        input: adjustCashInput,
        handler: adjustCashHandler,
      },
      saveRecurringCost: {
        permission: MONEY_PERMISSION.manageAccounts,
        input: saveRecurringCostInput,
        handler: saveRecurringCostHandler,
      },
      skipRecurringMonth: {
        permission: MONEY_PERMISSION.manageAccounts,
        input: skipRecurringMonthInput,
        handler: skipRecurringMonthHandler,
      },
      saveCategory: {
        permission: MONEY_PERMISSION.manageCategories,
        input: saveCategoryInput,
        handler: saveCategoryHandler,
      },
      voidCashMove: {
        permission: MONEY_PERMISSION.adjustCash,
        input: voidCashMoveInput,
        handler: voidCashMoveHandler,
      },
      moveBankMoney: {
        permission: MONEY_PERMISSION.recordAccountMoney,
        input: moveBankMoneyInput,
        handler: moveBankMoneyHandler,
      },
      voidBankMove: {
        permission: MONEY_PERMISSION.recordAccountMoney,
        input: voidBankMoveInput,
        handler: voidBankMoveHandler,
      },
      recordBookEntry: {
        permission: MONEY_PERMISSION.recordAccountMoney,
        input: recordBookEntryInput,
        handler: recordBookEntryHandler,
      },
      setLoanDue: {
        permission: MONEY_PERMISSION.recordAccountMoney,
        input: setLoanDueInput,
        handler: setLoanDueHandler,
      },
      voidBookEntry: {
        permission: MONEY_PERMISSION.recordAccountMoney,
        input: voidBookEntryInput,
        handler: voidBookEntryHandler,
      },
    },

    queries: {
      recurringCosts: recurringCostsQuery,
      recurringDue: recurringDueQuery,
      recurringTwice: recurringTwiceQuery,
      countsShrunk: countsShrunkQuery,
      paidTwice: paidTwiceQuery,
      paymentAccounts: paymentAccountsQuery,
      documentMoney: documentMoneyQuery,
      customerDeposit: createCustomerDepositQuery(sources),
      cashDrawer: cashDrawerQuery,
      cashedOutToday: cashedOutTodayQuery,
      costLimit: costLimitQuery,
      costsTaken: costsTakenQuery,
      drawerUntilCount: drawerUntilCountQuery,
      drawers: drawersQuery,
      moneyCategories: moneyCategoriesQuery,
      moneyPositions: createMoneyPositionsQuery(payouts),
      depositsHeld: depositsHeldQuery,
      depositUses: depositUsesQuery,
      moneyEntries: createMoneyEntriesQuery(payouts),
      paymentChecks: paymentChecksQuery,
      cashHandovers: cashHandoversQuery,
      cardMachines: cardMachinesQuery,
      cardSettlements: cardSettlementsQuery,
      cardPayments: cardPaymentsQuery,
      qrisDays: qrisDaysQuery,
      qrisDayPayments: qrisDayPaymentsQuery,
      openBalances: createOpenBalancesQuery(sources),
      voidCount: createVoidCountQuery(sources),
      bookEntries: bookEntriesQuery,
      methodFees: methodFeesQuery,
      bankCharges: bankChargesQuery,
      storeStart: storeStartQuery,
    },
  } as const satisfies ModuleManifest<MoneyDatabase>;
}

export type MoneyModuleManifest = ReturnType<typeof moneyManifest>;
export type MoneyModule = ModuleDefinition<MoneyDatabase, MoneyModuleManifest>;

/**
 * The `money` module, checking charges against these document sources, payouts against these, and
 * a cost paying an outside technician against these repairs.
 */
export function createMoneyModule(
  sources: MoneyDocumentSources,
  payouts: MoneyPayoutSources,
  outsideJobs: OutsideJobSource,
): MoneyModule {
  return defineModule<MoneyDatabase, MoneyModuleManifest>(
    moneyManifest(sources, payouts, outsideJobs),
  );
}
