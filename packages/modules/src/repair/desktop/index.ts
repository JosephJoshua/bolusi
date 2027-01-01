// Counter PC screens for `repair`: React DOM on @bolusi/ui-web, over the same runtime port, flows
// and queries the phone screens use. Only the desktop app imports this entry.
export {
  RepairBoardPage,
  BOARD_SORTABLE,
  boardFilters,
  onQueue,
  type BoardFilters,
  type RepairBoardPageProps,
} from './Board.js';
export { StartPage, type StartPageProps } from './Start.js';
export { LearnHere } from './LearnHere.js';
export { LearnHereProvider } from '../learn-here.js';
export { LEARN_PAGES, type LearnPage } from '../learn-pages.js';
export { PracticeBar } from './PracticeBar.js';
export { AnsweredRequests, type AnswerTap } from '../answered-requests.js';
export { leaverHolds } from '../leaver.js';
export type { LeaverHolds } from '../leaver-lines.js';
export { LessonCoach } from './LessonCoach.js';
export { LessonDone, LessonIntro, LessonList, LessonMissed } from './Lessons.js';
export { LESSON_READ, type Lesson } from '../lesson.js';
export { LessonSpeakerProvider, type LessonVoice } from '../lesson-speaker.js';
export { useLessonOutcome, useLessonPages, type LessonPages } from '../lesson-pages.js';
export { PracticeOffer, PracticeProgress } from './PracticeOffer.js';
export type { PracticePort } from '../practice-marks.js';
export type { PracticeStart, StartJob } from '../start.js';
export { BookingsPage, type BookingsPageProps } from './BookingsPage.js';
export { bookingsCount, useBookingsToday } from '../bookings-view.js';
export { PhoneCheckPage, type PhoneCheckPageProps } from './PhoneCheck.js';
export { AttentionPage, type AttentionPageProps } from './Attention.js';
export { useHeldWork } from '../held-work.js';
export { useWaitingBrowsers } from '../waiting-browsers.js';
export { useWorkReached, type WorkReached } from '../work-reached.js';
export { useRequestsWaiting, useWaitingHere } from '../attention.js';
export type { AttentionCount } from '../attention.js';
export { IntakePage, type IntakePageProps } from './Intake.js';
export { TicketPane, type TicketPaneProps } from './TicketPane.js';
export { PricesPage, type PricesPageProps } from './PricesPage.js';
export { PrintSettings } from './PrintSettings.js';
export { deskPapers, PAPER_KEY, paperLabel, useDevicePaper, useDevicePrinters } from '../paper.js';
export { MoneyField } from './parts.js';
export { openInTab, openLink } from '../../screen-kit/desktop/open-link.js';
export { saveAsDownload } from '../../screen-kit/desktop/save-file.js';
export { deskDocumentPrinter } from '../document-printer.js';
export {
  STORE_BASIC_KEY,
  STORE_BASIC_SETTING,
  useMissingStoreBasics,
  type StoreBasic,
} from '../store-basics.js';
export {
  CancelFeesSettings,
  DiscardChangesDialog,
  FormFooter,
  SaveBar,
  IntakeListSettings,
  SlipSettings,
  MessagesSettings,
  UncollectedSettings,
  SkillsSettings,
  type RepairSettingsProps,
} from './Settings.js';
export {
  landsOnBeranda,
  opensAttention,
  readerAbilities,
  repairAbilities,
  repairSettingsAccess,
} from '../flows.js';
export { placesAt, type StorePlaces } from '../places.js';
export { INTAKE_LIST_KEY } from '../labels.js';
export { INTAKE_OPTION_LISTS, type IntakeOptionList } from '../intake-options.js';
export {
  moneyRuntimeOf,
  openCashDrawer,
  payRuntimeOf,
  salesRuntimeOf,
  PrinterProblem,
  RepairRuntimeProvider,
  useRepairRuntime,
  type DecodedImage,
  type DevicePrinter,
  type DevicePrinters,
  type ReceiptJob,
  type ReceiptOutput,
  type RepairPrinting,
  type RepairRuntime,
  type SlipOutput,
} from '../runtime.js';
// A message drafted in Tanya AI, opened to the servisan's customer.
export { NewServisanCard } from './NewServisanCard.js';
export { MessageDraftCard } from './MessageDraftCard.js';
export { registerRepairCatalog } from '../i18n.js';
export { tn } from '../i18n.js';
export type { BoardView, IntakeDraft } from '../flows.js';
export { EverywhereDialog } from '../../screen-kit/desktop/everywhere.js';
export { useScanner } from '../../screen-kit/desktop/scanner.js';
export { overlayOpen } from '../../screen-kit/desktop/index.js';
export {
  BOOKING_RECORD_KIND,
  CUSTOMER_RECORD_KIND,
  customerCardHit,
  customerSearchSources,
  repairSearchSources,
  ticketCardHit,
} from '../everywhere.js';
export { everywhereSources, recordOpener, type OpenedKind } from '../record-kinds.js';
export { OpeningKitPanel } from './OpeningKit.js';
export { canUseOpeningKit } from '../opening-kit.js';
export type { StoreSetup, StoreSetupStep } from '../store-setup.js';
export { StoreSetupList } from './StoreSetupList.js';
export { whatsAppUrl } from '../../shared/whatsapp.js';
export { StoreHoursSettings } from './StoreHours.js';
export { WhatsAppNumberSettings } from './WhatsAppNumber.js';
export { MissedRepairsCard, MissedRepairsSettings } from './MissedRepairs.js';
export { useMissedHeadline } from '../missed-repairs-hook.js';
export { RepairPricesCard } from './PricesDraftCard.js';
