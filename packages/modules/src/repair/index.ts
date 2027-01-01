// The `repair` module's platform-free public surface (manifest, data types, search helpers).
export { repairModule, repairModuleManifest } from './manifest.js';
export { placesAt, type StorePlaces } from './places.js';
export {
  BELANJA_TAB,
  openScreens,
  screenOpener,
  screenTitle,
  screenTrail,
  type ScreenHolder,
  type ScreenOpener,
} from './app-screens.js';
export {
  jobsOf,
  placeMap,
  sectionsOf,
  shows,
  type Place,
  type PlaceKey,
  type PlaceMapInput,
  type PlaceSections,
} from './place-map.js';
export {
  AHEAD_PERMISSIONS,
  opensAhead,
  opensBeranda,
  paysAsOneTotal,
  readableReports,
} from './ahead-access.js';
export * from './constants.js';
export * from './intake-options.js';
export type { MissedRepairControls } from './missed-repairs.js';
export { builtInLabel, statusLabel } from './labels.js';
export * from './options-editor.js';
export * from './screen-lock.js';
export type * from './schema.js';
export * from './search.js';
export {
  REPAIR_REFUSALS,
  accessoriesRemoved,
  changeBelowList,
  claimPartMissing,
  firstPriceBelowList,
  installPartsUndercharged,
  cancelFeeUnflagged,
  pricedWithoutRepairType,
} from './rules.js';
export { REPAIR_DOCUMENT_KIND, repairMoneyDocument } from './money-document.js';
export { claimArrivedLate } from './arrived-late.js';
export { partTakenAfterCancel } from './part-use.js';
export {
  BLAMING_REASONS,
  CLAIM_REASONS,
  claimReasonOf,
  type ClaimReason,
  type ClaimReasonKind,
} from './claim-reason.js';
export { finishersOf } from './paid-work.js';
// The module's translator, for device code that names a servisan outside the screens (sync problems).
export { registerRepairCatalog, tn } from './i18n.js';
// The phone catalog as the parts list's "fits" picker searches it, bound by the device core.
export { catalogModelSearch } from './model-search.js';
export {
  PHONE_MODELS_TABLE,
  catalogKeys,
  sameDeviceModel,
  sameModelAnySpelling,
  samePhone,
  deviceModelSearchSource,
  phoneKey,
  type DeviceModelKind,
  type DeviceModelPhoto,
  type DeviceModelRow,
  type FindDeviceModelInput,
  type SearchDeviceModelsInput,
} from './device-models.js';
export { priceDocument } from './prices.queries.js';
export {
  modelNumbersMatch,
  parseModels,
  priceModelLabel,
  pricesForModels,
  type PriceModel,
} from './price-rows.js';
export { priceModelsText } from './price-terms.js';
export { adjustAmount, adjustReady, PERCENT_ROUNDING, type PriceAdjust } from './price-bulk.js';
export { deviceCode, formatTicketNumber, ticketCounter } from './ticket-number.js';
// Whether a customer's number can take a WhatsApp message, for the server's drafted messages.
export { whatsAppNumber } from '../shared/whatsapp.js';
export * from './status-link.js';
export {
  REPORT_PATH_PREFIX,
  normalizeReportCode,
  reportCodeFor,
  reportLink,
} from './report-link.js';
export { normalizePhone, phoneInvalid } from './contact.js';
export { BOOKING_PATH_PREFIX, bookingCodeFor, normalizeBookingCode } from './booking-link.js';
export {
  MAX_WAITING_PER_PHONE,
  MAX_WAITING_PER_STORE,
  bookingRecorded,
  bookingRequestWrite,
  readBookingPageHours,
  readBookingPageStore,
  type BookingPageLink,
} from './booking-request.js';
export {
  customerAnswersPrice,
  customerPriceAnswer,
  readCustomerStatus,
  statusPageEndsAt,
  type CustomerPriceAnswer,
  type CustomerStatusRead,
  type StatusNoteSource,
} from './customer-status.js';
export {
  outsideJobsMoney,
  outsideJobStage,
  type OutsideJob,
  type OutsideJobMoney,
  type OutsideJobStage,
} from './outside-jobs.js';
export { currentHours } from './store-hours.js';
export { asksToStop, dueMessages, ticketsMessagedAt, type DueMessage } from './auto-messages.js';
export type { AutomaticStatus, AutomaticStatusOutcome } from './automatic-status.js';
export type { CustomerRepliesReader } from './customer-replies.js';
export type { NumberFailure, NumberOutcome, WhatsAppNumberPort } from './whatsapp-number.js';
export { readIntakeOptionSettings, toStoreMessages, type StoreMessages } from './queries.js';
export type { PriceListReadOutcome, PriceReadRow } from './price-read.js';
export type { HandoverPhotoAnswer } from './handover-photo.js';
export type {
  CustomerRow,
  QuoteLineRow,
  TicketDetailRow,
  TicketEventRow,
  TicketPhotoRow,
  TicketSummaryRow,
  RecordedOption,
  IntakePhotoAngle,
  ListTicketsInput,
  SearchTicketsInput,
  SearchCustomersInput,
  GetTicketInput,
  GetCustomerInput,
  PrintSettings,
} from './queries.js';
export type { OpenTicketInput, OpenTicketResult, ReturnDeviceInput } from './commands.js';
export * from './flows.js';
export { refusedIntakeDraft, type Refill } from './refused-intake.js';
export { leaverLines, type LeaverHolds } from './leaver-lines.js';
export { mayCheckFlag } from './flag-checks.js';
export {
  arrivedPart,
  awaitedPart,
  ticketsAwaitingParts,
  type AwaitedPart,
  type TicketAwaitingPart,
} from './awaited-part.js';
export {
  followUpDue,
  followUpMessage,
  followUpReason,
  followUpUrl,
  FOLLOW_UP_OP,
  type FollowUpKind,
  type FollowUpRow,
} from './follow-ups.js';
export { greetingName } from './greeting.js';
export { customerContacts, keptCustomerSql } from '../shared/same-customer.js';
export { wasClosed } from './store-hours.js';
export { withStaffHere } from './queue.js';
