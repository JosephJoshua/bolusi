// Shared plumbing for module screens: a typed runtime context, live queries that re-run on
// projection changes (04 §7), verified thumbnail loading (06 §6), per-entity sync statuses and
// module catalogs. Each module's screens bind these to their own runtime port; nothing here knows
// about any one module.
export {
  refusedAtField,
  useActionRunner,
  useCapture,
  usePlaceOpen,
  useReturnToOpener,
  type ActionRunner,
  type DiscardGuard,
  type PlaceOpen,
  type PlaceStep,
  type StepBack,
} from './action.js';
export { createRuntimeContext, type RuntimeContext } from './context.js';
export { useFigureRecords, type FigureRecords } from './figure-records.js';
export { RecordOpenerProvider, useRecordPress, type NamedRecordRef } from './record-links.js';
export { opensRecord, PERSON_RECORD_KIND, type RecordOpener } from './record-opener.js';
export {
  EVERYWHERE_MIN,
  hitByCode,
  useEverywhereSearch,
  type EverywhereState,
  type SearchGroup,
  type SearchHit,
  type SearchSource,
} from './everywhere.js';
export {
  moduleTranslator,
  registerModuleCatalog,
  type CatalogKey,
  type ModuleCatalogs,
  type ModuleCatalogTree,
} from './i18n.js';
export type {
  CaptureRequest,
  CapturedMedia,
  CapturedVideo,
  LocationAccess,
  PhotoCapture,
  PhotosCapture,
  PhotoShot,
  ScanCode,
  ScanRequest,
  ScanTextRead,
  SignatureCapture,
  VideoCapture,
  VideoMediaRef,
  VideoPlayback,
} from './media.js';
export { useOnLeave } from './use-on-leave.js';
export { notHere, useLiveQuery, type LiveSource, type QueryState } from './live.js';
export { PULL_LIMIT_MS, usePullToRefresh } from './pull-refresh.js';
export { onPulled } from './pulled.js';
export { FRESH_MS, useKeepFresh, type FrontPort, type PageLive } from './keep-fresh.js';
// The app provides it around every screen (a read the server refused the PIN for offers it).
export { SignInAgainContext, type SignInAgain } from '@bolusi/ui/sign-in-again';
export {
  PAPER_POLL_MS,
  PAPER_POLLS,
  usePaperPages,
  type PaperPage,
  type PaperPageStage,
  type PaperPages,
  type PaperReadOutcome,
} from './paper-pages.js';
export { rebaseForm } from './form-rebase.js';
export { poorPhoto } from './paper-read.js';
export {
  FRESH_ACTION_MS,
  TYPING_PAUSE_MS,
  useJustOpened,
  useJustReplaced,
  useOnChange,
  useSettledValue,
} from './settled.js';
export {
  changeView,
  DEFAULT_PAGE_SIZE,
  pageCount,
  PAGE_SIZES,
  pageWindow,
  tableView,
  TableViewProvider,
  useTableView,
  viewRows,
  type ColumnSort,
  type TableView,
  type TableViewStore,
} from './table-view.js';
export {
  LeftAsProvider,
  useHandOver,
  useLeftAs,
  useScrollLeftAs,
  type KeptScroll,
} from './left-as.js';
export { useTick } from './tick.js';
export { usePagePrint, type PagePrint } from './page-print.js';
export type { DocumentPrinter, PrintResult, ReceiptPrinter, ReceiptStore } from './print.js';
export {
  refusedMessage,
  useBulkRunner,
  useTicked,
  type BulkOutcome,
  type BulkRefusal,
  type BulkRow,
  type BulkRunner,
} from './bulk.js';
export {
  TOAST_MS,
  TOAST_STACK,
  UNDO_WINDOW_MS,
  ToastProvider,
  useDoneNote,
  type DoneNote,
  useShownToasts,
  useToast,
  useToastScope,
  type ShownToast,
  type ToastOffer,
} from './toast.js';
export { rejectedCount, statusesFor, type EntitySyncStatuses } from './sync-statuses.js';
export { capturedThumbnailRef, onePhotoAtATime } from './media.js';
export {
  useThumbnailState,
  type ThumbnailLoader,
  type ThumbnailRef,
  type ThumbnailState,
} from './thumbnail.js';
export {
  searchWordsOperations,
  ShopWordsProvider,
  useShopSynonyms,
  type SearchWordsPort,
} from './shop-words.js';
export { useListFilterStep, type OnFilterStep } from './filter-step.js';
export {
  listDownload,
  readEveryPage,
  sheetFileName,
  writeSheet,
  XLSX_MIME,
  type ListDownload,
  type Sheet,
  type SheetColumn,
} from './sheet.js';
export {
  PAYDAY_CHOICES,
  useAhead,
  useAheadForm,
  useAheadHeadline,
  type Ahead,
  type AheadForm,
  type PaydayChoice,
} from './ahead.js';
export {
  DownloadProvider,
  downloadsFor,
  ReportDownloads,
  useListDownload,
  type ListDownloader,
  type SaveFile,
  type SavedFile,
} from './download.js';
export {
  journalDownload,
  reportDownload,
  tableFirst,
  useDaysForm,
  useMonthForm,
  useReport,
  useReportRows,
  useReportRecords,
  REPORTS_HAND_OVER,
  type ReportsHandOver,
  useTaxForm,
  type JournalBook,
  type TaxForm,
  type TaxFormKind,
  type TaxSettingsShape,
  type MonthCallOutcome,
  type MonthForm,
  type MonthOfReport,
  type DaysForm,
  type RecordsState,
  type Report,
  type ReportFile,
  type ReportRecords,
  type ReportRows,
  type ReportSheetTable,
} from './reports.js';
export {
  keptPhotos,
  draftReceipt,
  useQuestionPhoto,
  type ChatPhotoParts,
  type ChatPhotoSource,
  type ChatPhotos,
  type QuestionPhoto,
} from './chat-photos.js';
export { keptFiles, type ChatFiles, type PickedFile, type QuestionFile } from './chat-files.js';
export {
  STOP_READY_MS,
  useChat,
  useLeftChat,
  type LeftChat,
  useKeptHistory,
  useKeptList,
  type KeptHistory,
  useMemories,
  useLearned,
  useReminders,
  useFindingVerdicts,
  useOpenAttempt,
  type FindingVerdict,
  type FindingVerdicts,
  type OpenAttempt,
  type ChatMemories,
  type ChatReminders,
  type KeptList,
  type KeptListState,
  type ChatKept,
  type ChatState,
  type ChatFollow,
  type ChatTurn,
} from './chat.js';
export {
  useHeldRecords,
  type HeldRecords,
  type MessagePlace,
  type NamedRecord,
} from './held-records.js';
export {
  useStaffChat,
  useStaffChatActive,
  useStaffChatPresence,
  useStaffChatPhoto,
  useStaffChatPhotoStates,
  useStaffChatCard,
  useStaffChatVoice,
  voicePlaybackOf,
  createSilentVoiceDeck,
  hushable,
  useStaffChatPicker,
  useStaffChatRoom,
  useStaffChatTask,
  useStaffTaskDraft,
  type StaffChatOlder,
  type StaffChatPhotoSource,
  type StaffChatPhotos,
  type StaffChatKeptVoice,
  staffChatCardsOf,
  type StaffChatCardPlace,
  type StaffChatCards,
  type StaffChatFiles,
  type StaffChatPickedFile,
  type StaffChatVideos,
  type StaffChatVoices,
  type StaffChatVoiceStage,
  type UseVoicePlayback,
  type HushableVoiceDeck,
  type VoiceDeck,
  type VoicePlay,
  type VoiceDeckState,
  type VoicePlayback,
  type StaffChatPicker,
  type StaffChatRoom,
  type StaffChatTaskDue,
  type StaffChatTaskDueKey,
  type StaffChatTaskForm,
  type StaffChatTaskTarget,
  type StaffChatActiveActions,
  type StaffChatPresenceActions,
  type StaffChatRoomActions,
  type StaffChatSource,
  type StaffChatTarget,
} from './staff-chat.js';
export {
  useStaffChatPins,
  useStaffChatStart,
  useStaffChatStartOlder,
  useStaffChatTalk,
  useStaffChatTyping,
  type StaffChatPins,
  type StaffChatStart,
  type StaffChatTyping,
  type StaffChatTypingActions,
} from './staff-chat-marks.js';
export {
  useStaffChatDay,
  useStaffChatSelection,
  useStaffChatUnread,
  type StaffChatDay,
  type StaffChatDayTrouble,
  type StaffChatSelection,
  type StaffChatUnread,
} from './staff-chat-lists.js';
export type { BroughtFile, PhotoKeeper, StaffChatPhotoNote } from './staff-chat-photos.js';
export {
  accuracyText,
  documentKindName,
  fileTroubleText,
  HAND_LABEL,
  useStaffChatHand,
  useStaffChatPlace,
  type StaffChatFileTrouble,
  type StaffChatHand,
  type StaffChatHanded,
  type StaffChatHandoff,
  type StaffChatHandStep,
  type StaffChatPickedVideo,
  type StaffChatPlace,
  type StaffChatSentFile,
  type StaffChatVideoTrouble,
} from './staff-chat-media.js';
export {
  CHAT_SEARCH_PAUSE_MS,
  useStaffChatSearch,
  type StaffChatSearch,
  type StaffChatSearchAnswer,
  type StaffChatSearchStage,
} from './staff-chat-search.js';
export {
  useStaffChatMedia,
  type StaffChatMedia,
  type StaffChatMediaStage,
  type StaffChatMediaTab,
  type StaffChatMediaVisit,
} from './staff-chat-held.js';
export {
  PersonPhotos,
  usePersonPhotoEdit,
  type PersonPhotoControls,
  type PersonPhotoEdit,
  type PersonPhotoTaking,
} from './person-photos.js';
export {
  ARRIVED_MS,
  FOUND_MS,
  useStaffChatOversight,
  type OverseenStart,
  type StaffChatOversight,
  type StaffChatOversightRoom,
  type StaffChatOversightStage,
} from './staff-chat-oversight.js';
export {
  VOICE_RATES,
  createVoiceTuning,
  type VoiceRate,
  type VoiceTuning,
} from './voice-tuning.js';
export { useHeldPlayback, type HeldVoice } from './voice-held.js';
export {
  useVoice,
  useVoiceLevel,
  type Voice,
  type VoiceClip,
  type VoiceProblem,
  type VoiceRecorder,
  type VoiceState,
} from './voice.js';
export {
  useChartSaves,
  useLive,
  useLoaded,
  useHeld,
  useOverview,
  useSavedCharts,
  type ChartSaveState,
  type LoadedState,
  type Overview,
  type OverviewState,
  type ChartSaves,
  type SavedCharts,
  type SavedChartsState,
} from './charts.js';
export {
  NO_STORE_VISITS,
  useStoreSwitch,
  type StoreList,
  type StoreSwitch,
  type StoreVisits,
  type VisitOutcome,
  type VisitStore,
} from './store-visits.js';
export {
  RecordHistoryProvider,
  useRecordHistory,
  type HistoryRecord,
  type OpenRecordHistory,
} from './record-history.js';
export { UnreadFields } from './unread-fields.js';
export type { DraftStanding } from './draft.js';
export { draftEndSaid, type DraftEnd } from './draft.js';
export {
  DraftPlaceContext,
  DraftDropContext,
  useDraftEnds,
  type DraftDrop,
  type DraftEnds,
} from './draft-drop.js';
export { useRefill } from './refill.js';
