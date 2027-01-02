// Desktop and web components on the shared tokens. Labels always come from the caller (translated),
// never from here.
export { applyTheme, chromeColor, desktopType, themeVariables } from './theme.js';
export { Avatar } from './components/Avatar.js';
// A person's own colour, the same on every device: their avatar, their name over a chat line.
export { identityColor } from '@bolusi/ui/tokens';
export { overlayOpen, typingInField } from './components/page-keys.js';
export { Progress, RecordNumber } from './components/Record.js';
export { RankChart } from './components/RankChart.js';
export { TrendChart, type TrendChartProps } from './components/TrendChart.js';
export { ActionRow, type ActionNote, type ActionRowProps } from './components/ActionRow.js';
export { Banner, type BannerTone } from './components/Banner.js';
export { Toast, type ToastTone } from './components/Toast.js';
export { BulkBar } from './components/BulkBar.js';
export { LIST_PANE, listPaneGrid } from './components/list-pane.js';
export { useBoxWidth } from './components/box-width.js';
export { BrandMark } from './components/BrandMark.js';
export {
  Button,
  ButtonLink,
  type ButtonLinkProps,
  type ButtonProps,
  type ButtonSize,
  type ButtonVariant,
} from './components/Button.js';
export { CameraDialog, CameraPreview, type CameraLabels } from './components/Camera.js';
export {
  findMediaInput,
  WebcamChoiceProvider,
  type MediaInputChoice,
  type WebcamChoices,
  type WebcamState,
} from './components/webcam.js';
export { useMediaInputs, type MediaInputs } from './components/media-inputs.js';
export { useWebVoiceRecorder, type WebVoiceRecorder } from './components/voice-recorder.js';
export { MicrophoneMeter, type MicrophoneMeterLabels } from './components/MicrophoneMeter.js';
export {
  VideoPlayerDialog,
  VideoRecorderDialog,
  type RecordedClip,
  type RecordedVideoMime,
  type VideoPlayerSource,
  type VideoRecorderLabels,
} from './components/Video.js';
export { Chip, ToggleChip, type ChipTone } from './components/Chip.js';
export { ChipGrid, type ChipGridOption } from './components/ChipGrid.js';
export { ChoiceList, type ChoiceOption } from './components/ChoiceList.js';
export { IconChoice, type IconChoiceOption } from './components/IconChoice.js';
export { ConfirmDialog } from './components/ConfirmDialog.js';
export {
  DataTable,
  type ColumnDef,
  type DataTableProps,
  type SortingState,
  type TableChecks,
} from './components/DataTable.js';
export { Dialog, type DialogProps } from './components/Dialog.js';
export {
  EditableGrid,
  type CellProblem,
  type EditableGridLabels,
  type EditableGridProps,
  type GridColumn,
  type GridRow,
} from './components/EditableGrid.js';
export { parseClipboardTable, rowFilled, toClipboardTable } from './components/grid-model.js';
export {
  DateField,
  DayPicker,
  MonthGrid,
  type DateFieldLabels,
  type MonthGridLabels,
  type SayDay,
} from './components/DateField.js';
export {
  FieldFrame,
  SecretField,
  TextArea,
  TextField,
  controlClass,
  useSelectOnFocus,
  type SecretFieldProps,
  type TextAreaProps,
  type TextFieldProps,
} from './components/Field.js';
export {
  ColumnsMenu,
  DayRangeFilter,
  FilterPopover,
  FilterToggle,
  OptionsFilter,
  ToolbarAction,
  type ColumnChoice,
  type DayRangePreset,
  type DayRangeValue,
  type FilterOption,
} from './components/Filters.js';
export { ChatComposer, type ChatComposerProps } from './components/ChatComposer.js';
export { VoiceBar, type VoiceBarProps } from './components/VoiceBar.js';
export { createDomVoiceDeck, type DomVoiceDeck } from './components/voice-deck.js';
export { IconButton, type IconButtonProps } from './components/IconButton.js';
export { Kbd } from './components/Kbd.js';
export { Card, Fact, FactGrid, Section } from './components/Layout.js';
export { Menu, type MenuItem } from './components/Menu.js';
export { FreshGlow } from './components/FreshGlow.js';
/** Fed by the app with what another device changed; read by `FreshGlow`. */
export { markFresh } from '@bolusi/ui/fresh';
/** Fed by the app while a new PC's first sync runs; read by `DataTable`. */
export { setDataArriving } from '@bolusi/ui/arrival';
export { RollingText } from './components/RollingText.js';
export {
  CaptureTile,
  PhotoFace,
  PhotoTile,
  PhotoViewer,
  type PhotoLabels,
  type PhotoState,
  type PhotoViewerLabels,
  type ViewerPhoto,
} from './components/Photo.js';
export {
  Confetti,
  LessonHelper,
  LessonRays,
  LessonScene,
  type LessonSceneKind,
} from './components/LessonArt.js';
export { CoachPointer, type CoachRect } from './components/CoachPointer.js';
export { PageView, type PageViewLabels } from './components/PageView.js';
export { PickButton, type PickButtonOption } from './components/PickButton.js';
export { Pagination, pageWindow, type PaginationLabels } from './components/Pagination.js';
export { OverflowText } from './components/OverflowText.js';
export { QrCode } from './components/QrCode.js';
export { PatternPad } from './components/PatternPad.js';
export { PinPad, type PinPadState } from './components/PinPad.js';
export { SearchField } from './components/SearchField.js';
export {
  SignatureDialog,
  SIGNATURE_PX,
  type DrawnSignature,
  type SignatureLabels,
  type SignatureStroke,
} from './components/SignaturePad.js';
export { PictureChoice, type PictureChoiceOption } from './components/PictureChoice.js';
export { Segmented, type SegmentedOption } from './components/Segmented.js';
export { SectionNav, type SectionNavGroup, type SectionNavItem } from './components/SectionNav.js';
export {
  SettingsActionsPlace,
  SettingsPanel,
  SettingsTitleShown,
} from './components/SettingsPanel.js';
export { SortableList } from './components/SortableList.js';
export { Switch } from './components/Switch.js';
export {
  AppShell,
  PageHeader,
  useBackGesture,
  Sidebar,
  SidebarToggle,
  type Crumb,
  type NavGroup,
  type NavItem,
  type SidebarToggleLabels,
} from './components/Shell.js';
export { Spinner } from './components/Spinner.js';
export { Skeleton, StatePanel } from './components/States.js';
export { ScrollRow } from './components/ScrollRow.js';
export { Tabs, type TabItem } from './components/Tabs.js';
export { Timeline, type TimelineEntry } from './components/Timeline.js';
export { Tooltip, TooltipProvider } from './components/Tooltip.js';
export { VirtualList, type VirtualListHandle } from './components/VirtualList.js';
export { ForgottenWhenHidden, PortalHost } from './components/PortalHost.js';
