/**
 * The §3 component inventory — VALUE exports only.
 *
 * This barrel is load-bearing beyond convenience: `gallery/registry.ts` maps over `typeof` this
 * module, so every component listed here MUST declare its mandatory states or the build fails. Add
 * a component, get a compile error until it has Gallery coverage. That is the whole mechanism.
 *
 * Therefore: no helpers, no constants, no types-as-values here. Pure logic (`selectBanner`,
 * `resolveSyncChip`) and constants (`PIN_LENGTH`, …) are re-exported from `src/index.ts` directly
 * from their modules — they have no visual states and would only pollute the registry.
 */
export { Amount, AmountRow } from './Amount.js';
export { Progress } from './Progress.js';
export { Avatar } from './Avatar.js';
export { Banner } from './Banner.js';
export { BrandMark } from './BrandMark.js';
export { BulkBar } from './BulkBar.js';
export { Button } from './Button.js';
export { Card } from './Card.js';
export { Chip } from './Chip.js';
export { ActionChip } from './ActionChip.js';
export { ChipRow, ChipWrap } from './ChipRow.js';
export { ChoiceChips } from './ChoiceChips.js';
export { ConfirmSheet } from './ConfirmSheet.js';
export { EmptyState } from './EmptyState.js';
export { ErrorState } from './ErrorState.js';
export { BottomActions } from './BottomActions.js';
export { ButtonRow } from './ButtonRow.js';
export { Fact, FactGrid } from './Fact.js';
export { InlineAction } from './InlineAction.js';
export { FreshnessCell } from './FreshnessCell.js';
export { Icon } from './Icon.js';
export { IconChoice } from './IconChoice.js';
export { List } from './List.js';
export { NameLine } from './NameLine.js';
export { ListRow } from './ListRow.js';
export { LoadingState } from './LoadingState.js';
export { FreshGlow } from './FreshGlow.js';
export { OutcomeState } from './OutcomeState.js';
export { PhotoSlot } from './PhotoSlot.js';
export { PatternLock } from './PatternLock.js';
export { PhotoStrip } from './PhotoStrip.js';
export { PhotoViewer } from './PhotoViewer.js';
export { PinPad } from './PinPad.js';
export { QrCode } from './QrCode.js';
export { RankChart } from './RankChart.js';
export { RollingText } from './RollingText.js';
export { AddStepper } from './AddStepper.js';
export { QuantityStepper } from './QuantityStepper.js';
export { ReorderableList } from './ReorderableList.js';
export { RowDivider, Rows } from './Rows.js';
export { SearchField } from './SearchField.js';
export { SegmentedControl } from './SegmentedControl.js';
export { CountBadge } from './CountBadge.js';
export { Section } from './Section.js';
export {
  DateField,
  MonthCalendar,
  type DateFieldLabels,
  type DateFieldProps,
} from './DateField.js';
export { CheckGrid } from './OptionGrid.js';
export { Sheet } from './Sheet.js';
export { StepHeader } from './StepHeader.js';
export { SwitchRow } from './SwitchRow.js';
export { SyncStatusChip } from './SyncStatusChip.js';
export { ChatComposer } from './ChatComposer.js';
export { VoicePanel } from './VoicePanel.js';
export { TextButton } from './TextButton.js';
export { TextInput } from './TextInput.js';
export { Timeline } from './Timeline.js';
export { TrendChart } from './TrendChart.js';
export { Toast } from './Toast.js';
export { ToggleChip } from './ToggleChip.js';
export { UnauthorizedState } from './UnauthorizedState.js';
