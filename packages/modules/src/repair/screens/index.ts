// The `repair` module's phone screens, importable only from apps (08 §3.2): the board, ticket detail
// with its action steps, the intake wizard, the handover and the owner's settings, over a `RepairRuntime` the app binds.
export { NOT_NARROWED, type BoardNarrowing } from './BoardFilterStep.js';
export { NoTicketOpen, RepairBoard, type BoardBulk, type RepairBoardProps } from './RepairBoard.js';
export { StartScreen, type StartScreenProps } from './StartScreen.js';
export { LearnHere } from './LearnHere.js';
export { LearnHereProvider } from '../learn-here.js';
export type { LearnPage } from '../learn-pages.js';
export { PracticeBar } from './PracticeBar.js';
export { LessonCoach } from './LessonCoach.js';
export type { LessonSaid } from '../lesson-walk.js';
export { LessonDone, LessonIntro, LessonList, LessonMissed } from './Lessons.js';
export { LESSON_READ, type Lesson } from '../lesson.js';
export { LessonSpeakerProvider, type LessonVoice } from '../lesson-speaker.js';
export { useLessonOutcome, useLessonPages, type LessonPages } from '../lesson-pages.js';
export { PracticeOffer, PracticeProgress } from './PracticeOffer.js';
export type { PracticePort } from '../practice-marks.js';
export type { PracticeStart, StartJob } from '../start.js';
export { BookingsSurface, type BookingsSurfaceProps } from './Bookings.js';
export { bookingsCount, useBookingsToday, useBookingsWaiting } from '../bookings-view.js';
export { AssignManyStep } from './TicketSteps.js';
export { PricesSurface, type PricesSurfaceProps } from './PricesSurface.js';
export { TicketDetail, type TicketDetailProps } from './TicketDetail.js';
export { IntakeWizard, type IntakeWizardProps } from './IntakeWizard.js';
export type { DiscardGuard, StepBack } from '../../screen-kit/index.js';
export { Handover, type HandoverProps } from './Handover.js';
export { PhoneCheck, type PhoneCheckProps } from './PhoneCheck.js';
export { IntakeOptionsScreen, type IntakeOptionsScreenProps } from './IntakeOptionsScreen.js';
export { CancelFeesScreen, type CancelFeesScreenProps } from './CancelFeesScreen.js';
export { PrintSettingsScreen, type PrintSettingsScreenProps } from './PrintSettingsScreen.js';
export { PaperScreen, type PaperScreenProps } from './PaperScreen.js';
export { PaperChoice } from './PaperChoice.js';
export { StoreBasicsList } from './StoreBasicsList.js';
export { PAPER_KEY, PHONE_PAPERS, paperLabel, useDevicePaper } from '../paper.js';
export { phoneDocumentPrinter } from '../document-printer.js';
export { MessagesScreen, type MessagesScreenProps } from './MessagesScreen.js';
export { WhatsAppNumberScreen } from './WhatsAppNumberScreen.js';
export { MissedRepairsCard, MissedRepairsScreen } from './MissedRepairsScreen.js';
export { useMissedHeadline } from '../missed-repairs-hook.js';
export { StoreHoursScreen, type StoreHoursScreenProps } from './StoreHoursScreen.js';
export { UncollectedDaysScreen, type UncollectedDaysScreenProps } from './UncollectedDaysScreen.js';
export {
  TechnicianSkillsScreen,
  type TechnicianSkillsScreenProps,
} from './TechnicianSkillsScreen.js';
export type { RepairChrome } from './parts.js';
export { catalogModelSearch } from '../model-picker.js';
export {
  PrinterProblem,
  RepairRuntimeProvider,
  moneyRuntimeOf,
  payRuntimeOf,
  salesRuntimeOf,
  useRepairRuntime,
  type DevicePrinter,
  type ReceiptJob,
  type ReceiptOutput,
  type RepairPrinting,
  type RepairRuntime,
  type RepairTechnician,
  type SlipOutput,
} from '../runtime.js';
// A message drafted in Tanya AI, opened to the servisan's customer.
export { NewServisanCard } from './NewServisanCard.js';
export { MessageDraftCard } from './MessageDraftCard.js';
export { whatsAppAppUrl, whatsAppUrl } from '../../shared/whatsapp.js';
export { registerRepairCatalog, tn, type RepairKey } from '../i18n.js';
export { AttentionList, type AttentionListProps } from './AttentionList.js';
export type { AttentionCount, AttentionRequest, ReportSpot } from '../attention.js';
export {
  attentionTime,
  describeAttentionRequest,
  readAttention,
  useRequestsWaiting,
} from '../attention.js';
export type { HeldWorkPort } from '../held-work.js';
export type { WaitingBrowsersPort } from '../waiting-browsers.js';
export type { StoreSetup, StoreSetupStep } from '../store-setup.js';
export { answersInPlace } from '../approval-copy.js';
export { EverywhereSearch } from '../../screen-kit/screens/Everywhere.js';
export { openLink } from '../../screen-kit/screens/open-link.js';
export { ThumbnailView } from '../../screen-kit/screens/photo-thumb.js';
export {
  BOOKING_RECORD_KIND,
  CUSTOMER_RECORD_KIND,
  customerCardHit,
  customerSearchSources,
  repairSearchSources,
  ticketCardHit,
} from '../everywhere.js';
export { AnsweredRequests, type AnswerTap } from '../answered-requests.js';
export { leaverHolds } from '../leaver.js';
export type { LeaverHolds } from '../leaver-lines.js';
export { everywhereSources, recordOpener, type OpenedKind } from '../record-kinds.js';
export { OpeningKitScreen, type OpeningKitScreenProps } from './OpeningKit.js';
export { canUseOpeningKit } from '../opening-kit.js';
export { RepairPricesCard } from './PricesDraftCard.js';
export { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
