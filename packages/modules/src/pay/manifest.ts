// The `pay` module manifest: what the business pays its staff (product-scope.md, "Staff pay").
import { defineModule, type ModuleDefinition, type ModuleManifest } from '@bolusi/core';

import {
  payAdjustmentsTable,
  payExtrasTable,
  payThrTermsTable,
  payAdvancesTable,
  payBpjsSettingsTable,
  payBpjsTermsTable,
  payTaxSettingsTable,
  payKasbonCutsTable,
  payTaxOpeningsTable,
  payTaxTermsTable,
  payPayoutsTable,
  payRepaymentsTable,
  payStoreRatesTable,
  payStoreSalesRatesTable,
  payTermsTable,
  payAttendanceTable,
  payStoreAttendanceTable,
  payLeavesTable,
  paySchedulesTable,
  payClockCorrectionsTable,
} from './applier.js';
import {
  attendanceQuery,
  attendanceSettingQuery,
  attendanceTodayQuery,
  clocksByIdQuery,
  schedulesQuery,
  leaveUntilQuery,
  personClocksQuery,
  unclosedDayQuery,
} from './attendance-queries.js';
import {
  adjustCommissionHandler,
  adjustCommissionInput,
  giveAdvanceHandler,
  giveAdvanceInput,
  giveBonusHandler,
  giveBonusInput,
  payThrHandler,
  payThrInput,
  setThrTermsHandler,
  setThrTermsInput,
  voidExtraHandler,
  voidExtraInput,
  kasbonFromDepositHandler,
  kasbonFromDepositInput,
  payMonthHandler,
  payMonthInput,
  repayAdvanceHandler,
  repayAdvanceInput,
  setBpjsHandler,
  setBpjsInput,
  setBpjsTermsHandler,
  setBpjsTermsInput,
  setTaxHandler,
  setTaxInput,
  setKasbonCutHandler,
  setKasbonCutInput,
  setTaxOpeningHandler,
  setTaxOpeningInput,
  setTaxTermsHandler,
  setTaxTermsInput,
  voidAdjustmentHandler,
  setStoreCommissionHandler,
  setStoreSalesCommissionHandler,
  setStoreCommissionInput,
  setTermsHandler,
  setTermsInput,
  voidAdvanceHandler,
  voidInput,
  voidPayoutHandler,
  voidPayoutInput,
  voidRepaymentHandler,
  writeOffAdvanceHandler,
  writeOffAdvanceInput,
  clockHandler,
  clockInput,
  setAttendanceHandler,
  setAttendanceInput,
  changeLeaveHandler,
  changeLeaveInput,
  recordLeaveHandler,
  recordLeaveInput,
  voidLeaveHandler,
  voidLeaveInput,
  setScheduleHandler,
  setScheduleInput,
  correctClockHandler,
  correctClockInput,
  voidClockCorrectionHandler,
  voidClockCorrectionInput,
} from './commands.js';
import { PAY_MODULE_ID, PAY_PERMISSION, PAY_TABLE } from './constants.js';
import { PAY_OPERATIONS } from './operations.js';
import {
  bpjsSettingQuery,
  kasbonBalancesQuery,
  openingKasbonsQuery,
  kasbonQuery,
  advancesByIdQuery,
  kasbonPeopleQuery,
  paidPeopleQuery,
  extrasByIdQuery,
  repaymentsByIdQuery,
  payoutsByIdQuery,
  payMonthDueQuery,
  payPeopleQuery,
  payPersonQuery,
  thrToPayQuery,
} from './queries.js';
import { PAY_REFUSALS } from './rules.js';
import type { PayDatabase } from './schema.js';

export const PAY_PERMISSIONS = {
  [PAY_PERMISSION.own]: {
    scope: 'store',
    isDangerous: false,
    description: 'Can see their own pay: salary, commission, kasbon and payouts.',
  },
  [PAY_PERMISSION.read]: {
    scope: 'store',
    isDangerous: false,
    description: "Can see everyone's salary, commission and payouts at the store.",
  },
  [PAY_PERMISSION.advances]: {
    scope: 'store',
    // Kasbon is money leaving the store on someone's word.
    isDangerous: true,
    decision: true,
    description: 'Can give staff a kasbon (an advance) and take repayments.',
    // A Manajer's store limit covers one kasbon; above it an owner approves.
    limit: 'advance',
  },
  [PAY_PERMISSION.pay]: {
    scope: 'store',
    isDangerous: true,
    decision: true,
    description: "Can pay staff their month's salary and commission.",
  },
  [PAY_PERMISSION.manage]: {
    scope: 'store',
    isDangerous: true,
    decision: true,
    description:
      'Can set staff salaries and commission rates, change commission by hand, give THR and bonuses, cancel pay records and write off kasbon.',
  },
  [PAY_PERMISSION.managePayroll]: {
    scope: 'tenant',
    isDangerous: true,
    decision: true,
    description: 'Can turn BPJS and PPh 21 on for the whole business and set BPJS rates.',
  },
  [PAY_PERMISSION.clock]: {
    scope: 'store',
    isDangerous: false,
    description: 'Can clock in and out with a photo, and see who is in today.',
  },
  [PAY_PERMISSION.attendance]: {
    scope: 'store',
    isDangerous: false,
    description:
      "Can see everyone's clock-ins and outs, the late list and clocks far from the store, and record staff leave, their days off and forgotten clocks.",
  },
} as const;

const P = PAY_PERMISSION;

export const payModuleManifest = {
  id: PAY_MODULE_ID,

  operations: PAY_OPERATIONS,
  refusals: PAY_REFUSALS.reasons,

  // DDL lives in the client and server migrations, as for purchasing.
  projections: {
    tables: {
      [PAY_TABLE.terms]: payTermsTable,
      [PAY_TABLE.storeRates]: payStoreRatesTable,
      [PAY_TABLE.storeSalesRates]: payStoreSalesRatesTable,
      [PAY_TABLE.bpjsSettings]: payBpjsSettingsTable,
      [PAY_TABLE.bpjsTerms]: payBpjsTermsTable,
      [PAY_TABLE.taxSettings]: payTaxSettingsTable,
      [PAY_TABLE.taxTerms]: payTaxTermsTable,
      [PAY_TABLE.taxOpenings]: payTaxOpeningsTable,
      [PAY_TABLE.kasbonCuts]: payKasbonCutsTable,
      [PAY_TABLE.advances]: payAdvancesTable,
      [PAY_TABLE.repayments]: payRepaymentsTable,
      [PAY_TABLE.payouts]: payPayoutsTable,
      [PAY_TABLE.adjustments]: payAdjustmentsTable,
      [PAY_TABLE.thrTerms]: payThrTermsTable,
      [PAY_TABLE.extras]: payExtrasTable,
      [PAY_TABLE.attendance]: payAttendanceTable,
      [PAY_TABLE.storeAttendance]: payStoreAttendanceTable,
      [PAY_TABLE.leaves]: payLeavesTable,
      [PAY_TABLE.schedules]: paySchedulesTable,
      [PAY_TABLE.clockCorrections]: payClockCorrectionsTable,
    },
  },

  permissions: PAY_PERMISSIONS,

  commands: {
    setTerms: { permission: P.manage, input: setTermsInput, handler: setTermsHandler },
    setStoreCommission: {
      permission: P.manage,
      input: setStoreCommissionInput,
      handler: setStoreCommissionHandler,
    },
    setStoreSalesCommission: {
      permission: P.manage,
      input: setStoreCommissionInput,
      handler: setStoreSalesCommissionHandler,
    },
    setBpjs: { permission: P.managePayroll, input: setBpjsInput, handler: setBpjsHandler },
    setBpjsTerms: {
      permission: P.manage,
      input: setBpjsTermsInput,
      handler: setBpjsTermsHandler,
    },
    setTax: { permission: P.managePayroll, input: setTaxInput, handler: setTaxHandler },
    setTaxTerms: {
      permission: P.manage,
      input: setTaxTermsInput,
      handler: setTaxTermsHandler,
    },
    adjustCommission: {
      permission: P.manage,
      input: adjustCommissionInput,
      handler: adjustCommissionHandler,
    },
    giveAdvance: { permission: P.advances, input: giveAdvanceInput, handler: giveAdvanceHandler },
    kasbonFromDeposit: {
      permission: P.advances,
      input: kasbonFromDepositInput,
      handler: kasbonFromDepositHandler,
    },
    repayAdvance: {
      permission: P.advances,
      input: repayAdvanceInput,
      handler: repayAdvanceHandler,
    },
    writeOffAdvance: {
      permission: P.manage,
      input: writeOffAdvanceInput,
      handler: writeOffAdvanceHandler,
    },
    setTaxOpening: {
      permission: P.manage,
      input: setTaxOpeningInput,
      handler: setTaxOpeningHandler,
    },
    setKasbonCut: {
      permission: P.manage,
      input: setKasbonCutInput,
      handler: setKasbonCutHandler,
    },
    voidAdjustment: { permission: P.manage, input: voidInput, handler: voidAdjustmentHandler },
    voidAdvance: { permission: P.manage, input: voidInput, handler: voidAdvanceHandler },
    voidRepayment: { permission: P.manage, input: voidInput, handler: voidRepaymentHandler },
    payMonth: { permission: P.pay, input: payMonthInput, handler: payMonthHandler },
    setThrTerms: {
      permission: P.manage,
      input: setThrTermsInput,
      handler: setThrTermsHandler,
    },
    payThr: { permission: P.manage, input: payThrInput, handler: payThrHandler },
    giveBonus: { permission: P.manage, input: giveBonusInput, handler: giveBonusHandler },
    voidExtra: { permission: P.manage, input: voidExtraInput, handler: voidExtraHandler },
    voidPayout: { permission: P.manage, input: voidPayoutInput, handler: voidPayoutHandler },
    clock: { permission: P.clock, input: clockInput, handler: clockHandler },
    setAttendance: {
      permission: P.manage,
      input: setAttendanceInput,
      handler: setAttendanceHandler,
    },
    recordLeave: {
      permission: P.attendance,
      input: recordLeaveInput,
      handler: recordLeaveHandler,
    },
    changeLeave: {
      permission: P.attendance,
      input: changeLeaveInput,
      handler: changeLeaveHandler,
    },
    voidLeave: { permission: P.attendance, input: voidLeaveInput, handler: voidLeaveHandler },
    setSchedule: {
      permission: P.attendance,
      input: setScheduleInput,
      handler: setScheduleHandler,
    },
    correctClock: {
      permission: P.attendance,
      input: correctClockInput,
      handler: correctClockHandler,
    },
    voidClockCorrection: {
      permission: P.attendance,
      input: voidClockCorrectionInput,
      handler: voidClockCorrectionHandler,
    },
  },

  queries: {
    payMonthDue: payMonthDueQuery,
    payPeople: payPeopleQuery,
    payPerson: payPersonQuery,
    kasbon: kasbonQuery,
    kasbonBalances: kasbonBalancesQuery,
    openingKasbons: openingKasbonsQuery,
    advancesById: advancesByIdQuery,
    kasbonPeople: kasbonPeopleQuery,
    paidPeople: paidPeopleQuery,
    extrasById: extrasByIdQuery,
    repaymentsById: repaymentsByIdQuery,
    payoutsById: payoutsByIdQuery,
    bpjsSetting: bpjsSettingQuery,
    thrToPay: thrToPayQuery,
    attendanceSetting: attendanceSettingQuery,
    attendanceToday: attendanceTodayQuery,
    attendance: attendanceQuery,
    clocksById: clocksByIdQuery,
    schedules: schedulesQuery,
    personClocks: personClocksQuery,
    unclosedDay: unclosedDayQuery,
    leaveUntil: leaveUntilQuery,
  },
} as const satisfies ModuleManifest<PayDatabase>;

export type PayModuleManifest = typeof payModuleManifest;
export type PayModule = ModuleDefinition<PayDatabase, PayModuleManifest>;

export const payModule: PayModule = defineModule<PayDatabase, PayModuleManifest>(payModuleManifest);
