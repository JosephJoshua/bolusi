// The `repair` module manifest: the digital repair ticket (product-scope.md, slice 1).
import { defineModule, type ModuleDefinition, type ModuleManifest } from '@bolusi/core';

import {
  repairCustomersTable,
  repairIntakeOptionsTable,
  repairPriceModelsTable,
  repairPricesTable,
  repairStoreCancelFeesTable,
  repairStorePricesTable,
  repairPriceMarginTable,
  repairPricePartsTable,
  repairStoreIntakeOptionsTable,
  repairStorePrintSettingsTable,
  repairStoreClosuresTable,
  repairStoreHoursTable,
  repairStoreLateTable,
  repairStoreSkillsTable,
  repairTicketWaitingTable,
  repairStoreMessagesTable,
  repairTicketMessagesTable,
  repairBookingsTable,
  repairBookingLinksTable,
  repairStoreUncollectedTable,
  repairPhoneCheckItemsTable,
  repairPhoneChecksTable,
  repairStoreRemindersTable,
  repairQuoteLinesTable,
  repairTicketEventsTable,
  repairTicketPhotosTable,
  repairTicketsTable,
  repairOutsideJobsTable,
} from './applier.js';
import {
  applyProposalHandler,
  applyProposalInput,
  assignTechnicianHandler,
  assignTechnicianInput,
  recordPriceAskedHandler,
  recordPriceAskedInput,
  setMessagesAgreedHandler,
  setMessagesAgreedInput,
  setStoreMessagesHandler,
  setStoreMessagesInput,
  setCustomerWaitingHandler,
  setCustomerWaitingInput,
  setTechnicianSkillsHandler,
  setTechnicianSkillsInput,
  cancelTicketHandler,
  cancelTicketInput,
  changeCancelFeeHandler,
  checkPhonesHandler,
  checkPhonesInput,
  changeCancelFeeInput,
  changeIntakeOptionsHandler,
  changeIntakeOptionsInput,
  hideIntakeOptionsHandler,
  hideIntakeOptionsInput,
  changeQuoteHandler,
  changeQuoteInput,
  correctPriceHandler,
  correctPriceInput,
  claimTicketHandler,
  claimTicketInput,
  correctCustomerDetailsHandler,
  editCustomerHandler,
  joinCustomersHandler,
  joinCustomersInput,
  separateCustomerHandler,
  separateCustomerInput,
  correctCustomerDetailsInput,
  correctTicketDetailsHandler,
  correctTicketDetailsInput,
  undoHandoverHandler,
  undoHandoverInput,
  releaseDeviceHandler,
  releaseDeviceInput,
  markDeviceLostHandler,
  sendDeviceOutHandler,
  sendDeviceOutInput,
  takeDeviceBackHandler,
  takeDeviceBackInput,
  priceOutsideJobHandler,
  priceOutsideJobInput,
  markDeviceLostInput,
  reopenCancelledHandler,
  reopenCancelledInput,
  correctDownPaymentHandler,
  correctDownPaymentInput,
  declineProposalHandler,
  declineProposalInput,
  markRepairedHandler,
  markRepairedInput,
  markUnrepairableHandler,
  markUnrepairableInput,
  markWaitingForPartsHandler,
  undoChangeHandler,
  undoChangeInput,
  markWaitingForPartsInput,
  openTicketHandler,
  openTicketInput,
  proposeQuoteChangeHandler,
  proposeQuoteChangeInput,
  recordDownPaymentHandler,
  recordDownPaymentInput,
  recordSlipPrintedHandler,
  changeClaimReasonHandler,
  changeClaimReasonInput,
  markPartGradesCheckedHandler,
  markPartGradesCheckedInput,
  recordSlipPrintedInput,
  registerCustomerHandler,
  registerCustomerInput,
  returnDeviceHandler,
  returnDeviceInput,
  setCancelFeesHandler,
  setCancelFeesInput,
  setPrintSettingsHandler,
  setPrintSettingsInput,
  setRepairTypesHandler,
  setRepairTypesInput,
  setLateDaysHandler,
  setLateDaysInput,
  setUncollectedDaysHandler,
  setUncollectedDaysInput,
  setReminderSettingsHandler,
  setReminderSettingsInput,
  recordReminderHandler,
  recordReminderInput,
  startWorkHandler,
  startWorkInput,
} from './commands.js';
import {
  bookingStepInput,
  answerBookingInput,
  cancelBookingHandler,
  cancelBookingInput,
  confirmBookingHandler,
  proposeBookingTimeHandler,
  setBookingLinkHandler,
  setBookingLinkInput,
  setBookingPartHandler,
  setBookingPartInput,
  changeBookingHandler,
  changeBookingInput,
  makeBookingHandler,
  makeBookingInput,
  recordBookingReminderHandler,
} from './bookings.commands.js';
import {
  addStoreClosureHandler,
  addStoreClosureInput,
  cancelStoreClosureHandler,
  cancelStoreClosureInput,
  setStoreHoursHandler,
  setStoreHoursInput,
} from './store-hours.commands.js';
import { storeHoursQuery } from './store-hours.queries.js';
import { bookingLinkQuery, getBookingQuery, listBookingsQuery } from './bookings.queries.js';
import { outsideJobsQuery, outsidePaymentsQuery } from './outside-jobs.js';
import { repairStoreJobsTable, storeJobsQuery, takenStoreJobsQuery } from './store-jobs.js';
import { REPAIR_MODULE_ID, REPAIR_PERMISSION, REPAIR_TABLE } from './constants.js';
import { findDeviceModelQuery, searchDeviceModelsQuery } from './device-models.js';
import {
  removePricesHandler,
  removePricesInput,
  savePricesHandler,
  savePricesInput,
  keepPriceCostHandler,
  keepPriceCostInput,
  setPricePartHandler,
  setPricePartInput,
  setPriceMarginHandler,
  setPriceMarginInput,
  setStorePricesHandler,
  setStorePricesInput,
} from './prices.commands.js';
import { intakeHintsQuery } from './intake-hints.queries.js';
import { priceGapsQuery } from './price-gaps.queries.js';
import {
  priceMarginQuery,
  priceMarginsQuery,
  pricePartChoicesQuery,
  pricePartQuery,
  pricePartsQuery,
} from './price-margins.queries.js';
import { priceListQuery, pricesForModelsQuery } from './prices.queries.js';
import { REPAIR_REFUSALS } from './rules.js';
import { repairOperations } from './operations.js';
import {
  cancelFeesQuery,
  outsideTechniciansQuery,
  unrepairableCountsQuery,
  countTicketsQuery,
  getCustomerQuery,
  getTicketQuery,
  ticketGradesQuery,
  intakeOptionSettingsQuery,
  lastPhoneCheckQuery,
  listTicketsQuery,
  technicianLoadsQuery,
  nextTicketCounterQuery,
  printSettingsQuery,
  searchCustomersQuery,
  searchTicketsQuery,
  ticketBrandsQuery,
  lateDaysQuery,
  storeMessagesQuery,
  technicianSkillsQuery,
  uncollectedDaysQuery,
  reminderSettingsQuery,
} from './queries.js';
import { listFollowUpsQuery } from './follow-ups.js';
import type { RepairDatabase } from './schema.js';
import { workReachedQuery } from './reached.js';

export const repairModuleManifest = {
  id: REPAIR_MODULE_ID,

  operations: repairOperations,
  refusals: REPAIR_REFUSALS.reasons,
  // A Gudang takes no servisan.
  places: ['store'],

  // DDL lives in the client and server migrations, as for notes.
  projections: {
    tables: {
      [REPAIR_TABLE.customers]: repairCustomersTable,
      [REPAIR_TABLE.tickets]: repairTicketsTable,
      [REPAIR_TABLE.quoteLines]: repairQuoteLinesTable,
      [REPAIR_TABLE.photos]: repairTicketPhotosTable,
      [REPAIR_TABLE.events]: repairTicketEventsTable,
      [REPAIR_TABLE.intakeOptions]: repairIntakeOptionsTable,
      [REPAIR_TABLE.storeIntakeOptions]: repairStoreIntakeOptionsTable,
      [REPAIR_TABLE.storeCancelFees]: repairStoreCancelFeesTable,
      [REPAIR_TABLE.storePrintSettings]: repairStorePrintSettingsTable,
      [REPAIR_TABLE.storeUncollected]: repairStoreUncollectedTable,
      [REPAIR_TABLE.prices]: repairPricesTable,
      [REPAIR_TABLE.priceModels]: repairPriceModelsTable,
      [REPAIR_TABLE.storePrices]: repairStorePricesTable,
      [REPAIR_TABLE.priceMargin]: repairPriceMarginTable,
      [REPAIR_TABLE.priceParts]: repairPricePartsTable,
      [REPAIR_TABLE.phoneChecks]: repairPhoneChecksTable,
      [REPAIR_TABLE.phoneCheckItems]: repairPhoneCheckItemsTable,
      [REPAIR_TABLE.storeReminders]: repairStoreRemindersTable,
      [REPAIR_TABLE.storeLate]: repairStoreLateTable,
      [REPAIR_TABLE.storeSkills]: repairStoreSkillsTable,
      [REPAIR_TABLE.waiting]: repairTicketWaitingTable,
      [REPAIR_TABLE.storeMessages]: repairStoreMessagesTable,
      [REPAIR_TABLE.ticketMessages]: repairTicketMessagesTable,
      [REPAIR_TABLE.bookings]: repairBookingsTable,
      [REPAIR_TABLE.bookingLinks]: repairBookingLinksTable,
      [REPAIR_TABLE.storeHours]: repairStoreHoursTable,
      [REPAIR_TABLE.storeClosures]: repairStoreClosuresTable,
      [REPAIR_TABLE.outsideJobs]: repairOutsideJobsTable,
      [REPAIR_TABLE.storeJobs]: repairStoreJobsTable,
    },
  },

  permissions: {
    [REPAIR_PERMISSION.read]: {
      scope: 'store',
      isDangerous: false,
      description: "Can see the store's repair tickets and customers.",
    },
    [REPAIR_PERMISSION.intake]: {
      scope: 'store',
      isDangerous: false,
      description: 'Can take in devices for repair, register customers and correct their details.',
    },
    [REPAIR_PERMISSION.work]: {
      scope: 'store',
      isDangerous: false,
      description:
        'Can take repair tickets from the queue, update repair progress and propose price changes.',
    },
    [REPAIR_PERMISSION.assign]: {
      scope: 'store',
      isDangerous: false,
      description: 'Can assign repair tickets to technicians.',
    },
    [REPAIR_PERMISSION.quoteChange]: {
      scope: 'store',
      isDangerous: true,
      decision: false,
      description:
        "Can change a repair's price after intake and accept or decline technicians' proposals.",
    },
    [REPAIR_PERMISSION.cancel]: {
      scope: 'store',
      // Cancelling was how counter staff kept a customer's cash, so only owners hold it.
      isDangerous: true,
      decision: true,
      description:
        'Can cancel a repair and set what the customer pays for it. The device stays in the store until it is handed back.',
      limit: 'priceDrop',
    },
    [REPAIR_PERMISSION.handover]: {
      scope: 'store',
      isDangerous: false,
      description: 'Can hand a device back to its customer, with a photo and signature.',
    },
    [REPAIR_PERMISSION.manageIntakeOptions]: {
      scope: 'tenant',
      isDangerous: false,
      description:
        'Can change the checks, accessories, photos, brands and ready-by choices every store uses at intake.',
    },
    [REPAIR_PERMISSION.hideIntakeOptions]: {
      scope: 'store',
      isDangerous: false,
      description:
        "Can hide intake checks, accessories, photos, brands and ready-by choices the store doesn't use.",
    },
    [REPAIR_PERMISSION.discount]: {
      scope: 'store',
      isDangerous: true,
      decision: true,
      description: "Can lower a repair's price with a discount, at intake or later.",
      limit: 'priceDrop',
    },
    [REPAIR_PERMISSION.setCancelFees]: {
      scope: 'store',
      isDangerous: false,
      description: "Can set the store's cancellation fees, before and after work starts.",
    },
    [REPAIR_PERMISSION.correctDownPayment]: {
      scope: 'store',
      // Recording less than the customer paid is how a down payment would go missing.
      isDangerous: true,
      decision: true,
      description: 'Can change or remove a down payment already recorded on a repair.',
      limit: 'priceDrop',
    },
    [REPAIR_PERMISSION.editCustomer]: {
      scope: 'store',
      // A new name or number changes who every servisan, sale and bon of theirs belongs to.
      isDangerous: true,
      decision: true,
      description: "Can fix a customer's name or phone number, whatever servisan they have.",
    },
    [REPAIR_PERMISSION.setSkills]: {
      scope: 'store',
      isDangerous: false,
      description: 'Can choose which kinds of repair each technician at the store takes.',
    },
    [REPAIR_PERMISSION.setPrintSettings]: {
      scope: 'store',
      isDangerous: false,
      description: "Can change the store's name, address, logo and terms printed on repair slips.",
    },
    [REPAIR_PERMISSION.setUncollectedDays]: {
      scope: 'store',
      isDangerous: false,
      description:
        'Can set when the store is open, when customers are reminded or asked for a review, when a phone is flagged as not collected or late, and whether WhatsApp messages send by themselves.',
    },
    [REPAIR_PERMISSION.warrantyException]: {
      scope: 'store',
      // A free repair outside the warranty is money the store gives away, and so is handing a
      // repaired phone back for free (deviceReturnedRule).
      isDangerous: true,
      decision: true,
      description: 'Can open a warranty claim after the warranty ended, or charge for a claim.',
    },
    [REPAIR_PERMISSION.releaseDevice]: {
      scope: 'store',
      // Giving up on a customer's phone ends the store's duty to hand it back: owners only.
      isDangerous: true,
      decision: true,
      description: "Can release a finished phone nobody collected after the store's waiting days.",
    },
    [REPAIR_PERMISSION.managePrices]: {
      scope: 'tenant',
      isDangerous: false,
      // What every store charges, as the sales list's prices are: proven with the approval PIN on a
      // shared device, so nobody at the counter changes it in the owner's name.
      decision: true,
      description: 'Can change the repair price list every store quotes from.',
    },
    [REPAIR_PERMISSION.setStorePrices]: {
      scope: 'store',
      // A store price below the list's lowers the floor every intake is held to, with no discount.
      isDangerous: true,
      // What this store charges, as the sales module's store prices: proven with the approval PIN on a
      // shared device, so nobody at the counter lowers it in the owner's name.
      decision: true,
      description: "Can set the store's own prices instead of the price list's.",
    },
  },

  commands: {
    registerCustomer: {
      permission: REPAIR_PERMISSION.intake,
      input: registerCustomerInput,
      handler: registerCustomerHandler,
    },
    correctCustomerDetails: {
      permission: REPAIR_PERMISSION.intake,
      input: correctCustomerDetailsInput,
      handler: correctCustomerDetailsHandler,
    },
    editCustomer: {
      permission: REPAIR_PERMISSION.editCustomer,
      input: correctCustomerDetailsInput,
      handler: editCustomerHandler,
    },
    joinCustomers: {
      permission: REPAIR_PERMISSION.editCustomer,
      input: joinCustomersInput,
      handler: joinCustomersHandler,
    },
    separateCustomer: {
      permission: REPAIR_PERMISSION.editCustomer,
      input: separateCustomerInput,
      handler: separateCustomerHandler,
    },
    openTicket: {
      permission: REPAIR_PERMISSION.intake,
      input: openTicketInput,
      handler: openTicketHandler,
    },
    claimTicket: {
      permission: REPAIR_PERMISSION.work,
      input: claimTicketInput,
      handler: claimTicketHandler,
    },
    assignTechnician: {
      permission: REPAIR_PERMISSION.assign,
      input: assignTechnicianInput,
      handler: assignTechnicianHandler,
    },
    startWork: {
      permission: REPAIR_PERMISSION.work,
      input: startWorkInput,
      handler: startWorkHandler,
    },
    markWaitingForParts: {
      permission: REPAIR_PERMISSION.work,
      input: markWaitingForPartsInput,
      handler: markWaitingForPartsHandler,
    },
    markRepaired: {
      permission: REPAIR_PERMISSION.work,
      input: markRepairedInput,
      handler: markRepairedHandler,
    },
    markUnrepairable: {
      permission: REPAIR_PERMISSION.work,
      input: markUnrepairableInput,
      handler: markUnrepairableHandler,
    },
    undoChange: {
      permission: REPAIR_PERMISSION.read,
      input: undoChangeInput,
      handler: undoChangeHandler,
    },
    checkPhones: {
      permission: REPAIR_PERMISSION.handover,
      input: checkPhonesInput,
      handler: checkPhonesHandler,
    },
    cancelTicket: {
      permission: REPAIR_PERMISSION.cancel,
      input: cancelTicketInput,
      handler: cancelTicketHandler,
    },
    changeCancelFee: {
      permission: REPAIR_PERMISSION.cancel,
      input: changeCancelFeeInput,
      handler: changeCancelFeeHandler,
    },
    proposeQuoteChange: {
      permission: REPAIR_PERMISSION.work,
      input: proposeQuoteChangeInput,
      handler: proposeQuoteChangeHandler,
    },
    changeQuote: {
      permission: REPAIR_PERMISSION.quoteChange,
      input: changeQuoteInput,
      handler: changeQuoteHandler,
    },
    correctPrice: {
      permission: REPAIR_PERMISSION.quoteChange,
      input: correctPriceInput,
      handler: correctPriceHandler,
    },
    applyProposal: {
      permission: REPAIR_PERMISSION.quoteChange,
      input: applyProposalInput,
      handler: applyProposalHandler,
    },
    declineProposal: {
      permission: REPAIR_PERMISSION.quoteChange,
      input: declineProposalInput,
      handler: declineProposalHandler,
    },
    returnDevice: {
      permission: REPAIR_PERMISSION.handover,
      input: returnDeviceInput,
      handler: returnDeviceHandler,
    },
    releaseDevice: {
      permission: REPAIR_PERMISSION.releaseDevice,
      input: releaseDeviceInput,
      handler: releaseDeviceHandler,
    },
    // Its technician and the counter both do these; the op's rule checks for either.
    sendDeviceOut: {
      permission: REPAIR_PERMISSION.read,
      input: sendDeviceOutInput,
      handler: sendDeviceOutHandler,
    },
    takeDeviceBack: {
      permission: REPAIR_PERMISSION.read,
      input: takeDeviceBackInput,
      handler: takeDeviceBackHandler,
    },
    priceOutsideJob: {
      permission: REPAIR_PERMISSION.read,
      input: priceOutsideJobInput,
      handler: priceOutsideJobHandler,
    },
    markDeviceLost: {
      permission: REPAIR_PERMISSION.releaseDevice,
      input: markDeviceLostInput,
      handler: markDeviceLostHandler,
    },
    reopenCancelled: {
      permission: REPAIR_PERMISSION.cancel,
      input: reopenCancelledInput,
      handler: reopenCancelledHandler,
    },
    undoHandover: {
      permission: REPAIR_PERMISSION.cancel,
      input: undoHandoverInput,
      handler: undoHandoverHandler,
    },
    correctTicketDetails: {
      permission: REPAIR_PERMISSION.intake,
      input: correctTicketDetailsInput,
      handler: correctTicketDetailsHandler,
    },
    changeIntakeOptions: {
      permission: REPAIR_PERMISSION.manageIntakeOptions,
      input: changeIntakeOptionsInput,
      handler: changeIntakeOptionsHandler,
    },
    hideIntakeOptions: {
      permission: REPAIR_PERMISSION.hideIntakeOptions,
      input: hideIntakeOptionsInput,
      handler: hideIntakeOptionsHandler,
    },
    setCancelFees: {
      permission: REPAIR_PERMISSION.setCancelFees,
      input: setCancelFeesInput,
      handler: setCancelFeesHandler,
    },
    recordDownPayment: {
      permission: REPAIR_PERMISSION.intake,
      input: recordDownPaymentInput,
      handler: recordDownPaymentHandler,
    },
    correctDownPayment: {
      permission: REPAIR_PERMISSION.correctDownPayment,
      input: correctDownPaymentInput,
      handler: correctDownPaymentHandler,
    },
    recordSlipPrinted: {
      permission: REPAIR_PERMISSION.read,
      input: recordSlipPrintedInput,
      handler: recordSlipPrintedHandler,
    },
    changeClaimReason: {
      permission: REPAIR_PERMISSION.warrantyException,
      input: changeClaimReasonInput,
      handler: changeClaimReasonHandler,
    },
    markPartGradesChecked: {
      permission: REPAIR_PERMISSION.warrantyException,
      input: markPartGradesCheckedInput,
      handler: markPartGradesCheckedHandler,
    },
    setPrintSettings: {
      permission: REPAIR_PERMISSION.setPrintSettings,
      input: setPrintSettingsInput,
      handler: setPrintSettingsHandler,
    },
    // The counter or a technician; the op's rule checks for either.
    setRepairTypes: {
      permission: REPAIR_PERMISSION.read,
      input: setRepairTypesInput,
      handler: setRepairTypesHandler,
    },
    setUncollectedDays: {
      permission: REPAIR_PERMISSION.setUncollectedDays,
      input: setUncollectedDaysInput,
      handler: setUncollectedDaysHandler,
    },
    savePrices: {
      permission: REPAIR_PERMISSION.managePrices,
      input: savePricesInput,
      handler: savePricesHandler,
    },
    removePrices: {
      permission: REPAIR_PERMISSION.managePrices,
      input: removePricesInput,
      handler: removePricesHandler,
    },
    setStorePrices: {
      permission: REPAIR_PERMISSION.setStorePrices,
      input: setStorePricesInput,
      handler: setStorePricesHandler,
    },
    setPriceMargin: {
      permission: REPAIR_PERMISSION.managePrices,
      input: setPriceMarginInput,
      handler: setPriceMarginHandler,
    },
    keepPriceCost: {
      permission: REPAIR_PERMISSION.managePrices,
      input: keepPriceCostInput,
      handler: keepPriceCostHandler,
    },
    setPricePart: {
      permission: REPAIR_PERMISSION.managePrices,
      input: setPricePartInput,
      handler: setPricePartHandler,
    },
    setLateDays: {
      permission: REPAIR_PERMISSION.setUncollectedDays,
      input: setLateDaysInput,
      handler: setLateDaysHandler,
    },
    setStoreHours: {
      permission: REPAIR_PERMISSION.setUncollectedDays,
      input: setStoreHoursInput,
      handler: setStoreHoursHandler,
    },
    addStoreClosure: {
      permission: REPAIR_PERMISSION.setUncollectedDays,
      input: addStoreClosureInput,
      handler: addStoreClosureHandler,
    },
    cancelStoreClosure: {
      permission: REPAIR_PERMISSION.setUncollectedDays,
      input: cancelStoreClosureInput,
      handler: cancelStoreClosureHandler,
    },
    setReminderSettings: {
      permission: REPAIR_PERMISSION.setUncollectedDays,
      input: setReminderSettingsInput,
      handler: setReminderSettingsHandler,
    },
    recordReminder: {
      permission: REPAIR_PERMISSION.intake,
      input: recordReminderInput,
      handler: recordReminderHandler,
    },
    setTechnicianSkills: {
      permission: REPAIR_PERMISSION.setSkills,
      input: setTechnicianSkillsInput,
      handler: setTechnicianSkillsHandler,
    },
    setCustomerWaiting: {
      permission: REPAIR_PERMISSION.intake,
      input: setCustomerWaitingInput,
      handler: setCustomerWaitingHandler,
    },
    setStoreMessages: {
      permission: REPAIR_PERMISSION.setUncollectedDays,
      input: setStoreMessagesInput,
      handler: setStoreMessagesHandler,
    },
    setMessagesAgreed: {
      permission: REPAIR_PERMISSION.intake,
      input: setMessagesAgreedInput,
      handler: setMessagesAgreedHandler,
    },
    recordPriceAsked: {
      permission: REPAIR_PERMISSION.quoteChange,
      input: recordPriceAskedInput,
      handler: recordPriceAskedHandler,
    },
    makeBooking: {
      permission: REPAIR_PERMISSION.intake,
      input: makeBookingInput,
      handler: makeBookingHandler,
    },
    changeBooking: {
      permission: REPAIR_PERMISSION.intake,
      input: changeBookingInput,
      handler: changeBookingHandler,
    },
    cancelBooking: {
      permission: REPAIR_PERMISSION.intake,
      input: cancelBookingInput,
      handler: cancelBookingHandler,
    },
    recordBookingReminder: {
      permission: REPAIR_PERMISSION.intake,
      input: bookingStepInput,
      handler: recordBookingReminderHandler,
    },
    confirmBooking: {
      permission: REPAIR_PERMISSION.intake,
      input: answerBookingInput,
      handler: confirmBookingHandler,
    },
    proposeBookingTime: {
      permission: REPAIR_PERMISSION.intake,
      input: answerBookingInput,
      handler: proposeBookingTimeHandler,
    },
    setBookingPart: {
      permission: REPAIR_PERMISSION.intake,
      input: setBookingPartInput,
      handler: setBookingPartHandler,
    },
    setBookingLink: {
      permission: REPAIR_PERMISSION.setUncollectedDays,
      input: setBookingLinkInput,
      handler: setBookingLinkHandler,
    },
  },

  queries: {
    listTickets: listTicketsQuery,
    workReached: workReachedQuery,
    countTickets: countTicketsQuery,
    ticketBrands: ticketBrandsQuery,
    searchTickets: searchTicketsQuery,
    getTicket: getTicketQuery,
    ticketGrades: ticketGradesQuery,
    searchCustomers: searchCustomersQuery,
    getCustomer: getCustomerQuery,
    nextTicketCounter: nextTicketCounterQuery,
    technicianLoads: technicianLoadsQuery,
    intakeOptionSettings: intakeOptionSettingsQuery,
    searchDeviceModels: searchDeviceModelsQuery,
    findDeviceModel: findDeviceModelQuery,
    cancelFees: cancelFeesQuery,
    unrepairableCounts: unrepairableCountsQuery,
    outsideTechnicians: outsideTechniciansQuery,
    outsideJobs: outsideJobsQuery,
    outsidePayments: outsidePaymentsQuery,
    storeJobs: storeJobsQuery,
    takenStoreJobs: takenStoreJobsQuery,
    printSettings: printSettingsQuery,
    uncollectedDays: uncollectedDaysQuery,
    priceList: priceListQuery,
    pricesForModels: pricesForModelsQuery,
    priceGaps: priceGapsQuery,
    intakeHints: intakeHintsQuery,
    priceMargin: priceMarginQuery,
    priceMargins: priceMarginsQuery,
    pricePart: pricePartQuery,
    priceParts: pricePartsQuery,
    pricePartChoices: pricePartChoicesQuery,
    lastPhoneCheck: lastPhoneCheckQuery,
    reminderSettings: reminderSettingsQuery,
    listFollowUps: listFollowUpsQuery,
    lateDays: lateDaysQuery,
    storeHours: storeHoursQuery,
    storeMessages: storeMessagesQuery,
    technicianSkills: technicianSkillsQuery,
    listBookings: listBookingsQuery,
    getBooking: getBookingQuery,
    bookingLink: bookingLinkQuery,
  },
} as const satisfies ModuleManifest<RepairDatabase>;

export const repairModule: ModuleDefinition<RepairDatabase, typeof repairModuleManifest> =
  defineModule<RepairDatabase, typeof repairModuleManifest>(repairModuleManifest);
