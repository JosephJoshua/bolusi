/**
 * `@bolusi/ui` — the design system (design-system.md is the owning doc).
 *
 * CONTENDED SHARED PACKAGE (CLAUDE.md §4): changes serialize and land before dependents (24/25).
 *
 * Two contracts every consumer must know:
 *   1. Every user-visible string arrives as an ALREADY-LOCALIZED prop. This package contains no
 *      literals and never calls `t()` — screens resolve labels from the catalog (07-i18n).
 *   2. Tokens are the only styling vocabulary. There are no style-override props by design (§1.1
 *      fixes semantic meaning); a new look is a new variant, and that is a design-system change.
 */

// ---- Tokens (design-system §1) -----------------------------------------------------------------
export {
  art,
  border,
  chart,
  color,
  contrastPairs,
  identityPalette,
  motion,
  overlayOpacity,
  radius,
  size,
  space,
  numeric,
  touch,
  type,
} from './tokens.js';

// ---- Motion (native driver, reduce-motion aware) ----------------------------------------------
export {
  NATIVE_DRIVER,
  easeEnter,
  easeExit,
  useEntrance,
  usePop,
  usePressScale,
  useReducedMotion,
  useReducedMotionAnswer,
  useLoop,
  useSheetEntrance,
  useStamp,
  useWipe,
} from './motion.js';
export type { EntranceFrom, EntranceOptions, Wipe } from './motion.js';
export {
  CoachedPressable,
  CoachedView,
  CoachPointer,
  CoachProvider,
  CoachRegistry,
  useCoachTarget,
} from './coach.js';
export { Confetti, LessonHelper, LessonRays, LessonScene } from './components/LessonArt.js';
export type { LessonSceneKind } from './components/LessonArt.js';
export type { CoachControl, CoachPoint, CoachRect } from './coach.js';
export { FRESH_MS, markFresh, useFresh } from './fresh.js';
export { PIN_REFUSED, SignInAgainContext, useSignInAgain } from './sign-in-again.js';
export type { SignInAgain } from './sign-in-again.js';
export { setDataArriving, useDataArriving, useDataStalled } from './arrival.js';
export { useChangeDirection } from './direction.js';
export type { ChangeDirection } from './direction.js';
export { StepTransition, useStepDirection } from './step-transition.js';
export type { StepDirection, StepTransitionProps } from './step-transition.js';

// ---- Brand ------------------------------------------------------------------------------------
export { brandMarkWidth } from './components/BrandMark.js';

// ---- Platform insets (system-window measurements, NOT design tokens — task 205) -----------------
export { BottomInsetProvider, useBottomInset } from './platform-insets.js';

// ---- Android back, and places kept mounted out of sight -------------------------------------------
export {
  OutOfSight,
  Shown,
  TapGuard,
  pressBack,
  useOutOfSight,
  useScreenBack,
  useSheetBack,
} from './back.js';

// ---- Room on screen (phone, tablet) -------------------------------------------------------------
export { ViewportProvider, breakpoint, useViewport, widthClassOf } from './viewport.js';
export type { Viewport, WidthClass } from './viewport.js';
export {
  Columns,
  ListDetail,
  TileGrid,
  bleedMargins,
  bleedPadding,
  listDetailMin,
  listPaneWidth,
  tileColumns,
  twoColumnsMin,
  useBleed,
  useListDetailSplit,
} from './layout.js';
export type { Bleed } from './layout.js';

// ---- Text that follows a live system font size change -----------------------------------------
export {
  SCROLLS_SIDEWAYS,
  FontScaleProvider,
  Text,
  ValueText,
  useFontScale,
  type TextProps,
} from './text.js';

// ---- Component inventory (design-system §3) ----------------------------------------------------
export * from './components/index.js';
export * from './shell/index.js';

// ---- Component types ---------------------------------------------------------------------------
export type { AvatarProps, AvatarSize } from './components/Avatar.js';
export type { RankChartProps } from './components/RankChart.js';
export type { TrendChartProps } from './components/TrendChart.js';
export type { RankRow, TrendPoint, TrendTip } from './chart.js';
export type {
  BannerProps,
  BannerCause,
  BannerVariant,
  SelectedBanner,
  StalenessLevel,
} from './components/Banner.js';
export type { FreshnessCellProps } from './components/FreshnessCell.js';
export type { ListProps, ListState } from './components/List.js';
export type { BrandMarkPart, BrandMarkProps } from './components/BrandMark.js';
export type { ButtonProps, ButtonVariant } from './components/Button.js';
export type { CardProps } from './components/Card.js';
export type { ChipProps, ChipTone } from './components/Chip.js';
export type { ActionChipProps } from './components/ActionChip.js';
export { useRevealInRow } from './components/ChipRow.js';
export type { ChipRowProps } from './components/ChipRow.js';
export type { ChoiceChipsProps } from './components/ChoiceChips.js';
export type { ConfirmSheetProps } from './components/ConfirmSheet.js';
export type { EmptyStateProps } from './components/EmptyState.js';
export type { AmountProps, AmountRowProps, AmountTone } from './components/Amount.js';
export { STACK_AMOUNT_SCALE } from './components/Amount.js';
export type { ProgressProps } from './components/Progress.js';
export type { BottomActionsProps } from './components/BottomActions.js';
export type { ButtonRowProps } from './components/ButtonRow.js';
export type { FactProps } from './components/Fact.js';
export type { InlineActionProps } from './components/InlineAction.js';
export type { OutcomeStateProps, OutcomeTone } from './components/OutcomeState.js';
export type { RollingTextProps } from './components/RollingText.js';
export type { FreshGlowProps } from './components/FreshGlow.js';
export type { AddStepperProps } from './components/AddStepper.js';
export type { ErrorStateProps } from './components/ErrorState.js';
export type { IconName, IconProps } from './components/Icon.js';
export type { ListRowProps } from './components/ListRow.js';
export type { LoadingStateProps } from './components/LoadingState.js';
export type { PhotoSlotProps } from './components/PhotoSlot.js';
export type { IconChoiceOption, IconChoiceProps } from './components/IconChoice.js';
export type { PhotoStripItem, PhotoStripProps } from './components/PhotoStrip.js';
export type {
  PhotoShareResult,
  PhotoViewerItem,
  PhotoViewerLabels,
  PhotoViewerProps,
} from './components/PhotoViewer.js';
export type { PatternLockProps } from './components/PatternLock.js';
export type { PinPadProps, PinPadState } from './components/PinPad.js';
export type { QrCodeProps } from './components/QrCode.js';
export type { QuantityStepperProps } from './components/QuantityStepper.js';
export type { SearchFieldProps } from './components/SearchField.js';
export type { SegmentedControlProps, SegmentedOption } from './components/SegmentedControl.js';
export type { CountBadgeProps } from './components/CountBadge.js';
export type { CheckGridProps, GridOption } from './components/OptionGrid.js';
export type { ReorderableListProps } from './components/ReorderableList.js';
export type { SheetProps } from './components/Sheet.js';
export type { SwitchRowProps } from './components/SwitchRow.js';
export type { StepHeaderProps } from './components/StepHeader.js';
export type {
  OperationSyncStatus,
  SyncChipKind,
  SyncStatusChipProps,
} from './components/SyncStatusChip.js';
export type { ChatComposerProps } from './components/ChatComposer.js';
export type { VoicePanelProps } from './components/VoicePanel.js';
export type { TextButtonProps } from './components/TextButton.js';
export type { BulkBarProps } from './components/BulkBar.js';
export type { TextInputProps } from './components/TextInput.js';
export type { TimelineEntry, TimelineProps } from './components/Timeline.js';
export type { ToastProps, ToastTone } from './components/Toast.js';
export type { ToggleChipProps } from './components/ToggleChip.js';
export type { UnauthorizedStateProps } from './components/UnauthorizedState.js';
export type { AppShellBack, AppShellProps } from './shell/AppShell.js';
export { useScrollLock, type ScrollLock } from './shell/scroll-lock.js';
export { RAIL_WIDTH, RailFrame, railWidth, useTabsAsRail } from './shell/TabBar.js';
export {
  ShellBannerProvider,
  ShellSearchProvider,
  ShellTabsProvider,
  ShellToastProvider,
  useShellBanner,
  useShellSearch,
  useShellTabs,
  useShellToast,
} from './shell/shell-tabs.js';
export {
  PullRefreshProvider,
  pullControl,
  usePullRefresh,
  type PullRefresh,
} from './shell/pull-refresh.js';
export { AskRing } from './ask-ring.js';
export { RevealWhen, useRevealBox, useRevealOnMount } from './shell/keyboard.js';
export type { AvatarButtonProps } from './shell/AvatarButton.js';
export type { SyncChipProps, SyncChipState } from './shell/SyncChip.js';
export type { TabBarProps, TabBarTab } from './shell/TabBar.js';

// ---- Pure logic + constants --------------------------------------------------------------------
// Deliberately NOT re-exported through the component barrels: those are mapped over by the Gallery
// state registry, and only things with visual states belong there.
export { textWidth, type TextShape } from './text-width.js';
export { identityColor } from './components/Avatar.js';
export { PersonPhotoProvider, usePersonPhoto, type PersonPhotoSource } from './person-photo.js';
export { selectBanner } from './components/Banner.js';
export { ICON_GLYPHS } from './components/Icon.js';
export { LOADING_DELAY_MS, SKELETON_ROW_COUNT } from './components/LoadingState.js';
export { PIN_LENGTH } from './components/PinPad.js';
export { resolveSyncChip } from './components/SyncStatusChip.js';
export { TOAST_AUTO_HIDE_MS } from './components/Toast.js';

// ---- Dev-only Gallery (design-system §9 review surface) -----------------------------------------
export { Gallery } from './gallery/Gallery.js';
export { stateRegistry } from './gallery/registry.js';
export type { GalleryProps } from './gallery/Gallery.js';
export type { GalleryLabels, GalleryState, InventoryName } from './gallery/registry.js';
