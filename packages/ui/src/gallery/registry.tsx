/**
 * The state registry — component → every mandatory state it must be able to render.
 *
 * This is the single source that drives BOTH the Gallery screen and the coverage test
 * (`test/gallery-coverage.test.tsx`), which is the point: a reviewer never has to remember that
 * "Button has four states". Two independent locks enforce it:
 *
 *   1. COMPILE-TIME — `stateRegistry` is typed `Record<InventoryName, …>`, and `InventoryName` is
 *      derived from `typeof` the component/shell barrels. Export a new component without a registry
 *      entry and `tsc` fails. The list is never hand-maintained in two places.
 *   2. RUN-TIME — the coverage test walks the real barrels and renders every declared state,
 *      asserting the registry's keys and the barrels' keys are the same set.
 *
 * WHAT "MANDATORY STATES" MEANS HERE: each component's OWN state contract from design-system §3
 * (Button: default/pressed/disabled/busy; PinPad: entry/error/locked; …). This is distinct from the
 * §5 mandatory SCREEN states (loading/empty/error/unauthorized) — those are satisfied by the
 * existence of the four state components, and are a screen's obligation, enforced at the screen
 * layer in tasks 24/25.
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '../text.js';

import * as componentInventory from '../components/index.js';
import * as shellInventory from '../shell/index.js';
import type { SyncChipState } from '../shell/SyncChip.js';
import { brandSplash } from '../brand.js';
import { color, size, space } from '../tokens.js';

const brandStyles = StyleSheet.create({
  splash: { backgroundColor: brandSplash, padding: space.md, alignSelf: 'flex-start' },
});

/**
 * Uniform per-state accessibility labels for the Gallery. Every SyncChip card renders exactly ONE
 * state, so the chip announces only that state's entry — the demo copy (`l.syncChip`) is the same
 * across states here. State→label SELECTION (the reason the prop is a map) is proven in
 * `test/sync-chip.test.tsx`, with deliberately distinct labels; the Gallery only needs to render.
 */
const chipLabelsFor = (label: string): Record<SyncChipState, string> => ({
  synced: label,
  pending: label,
  syncing: label,
  offline: label,
  attention: label,
});

/** Every value exported by the two barrels. `export type` members are absent from `typeof`. */
export type InventoryName = keyof typeof componentInventory | keyof typeof shellInventory;

/**
 * Resolved, already-localized strings supplied by the host screen.
 *
 * `@bolusi/ui` never calls `t()` (08-stack §3.3: it may import `@bolusi/i18n` for KEY TYPES only),
 * so even the dev-only Gallery takes its copy as props. The Gallery's host resolves each of these
 * from the label catalog; the coverage test passes obvious placeholders.
 */
/** A fixed "now" for the date states, so the gallery's screenshots never change by day. */
const GALLERY_NOW = Date.UTC(2026, 11, 17, 3);

export interface GalleryLabels {
  readonly action: string;
  readonly cancel: string;
  readonly confirm: string;
  readonly back: string;
  readonly retry: string;
  readonly create: string;
  readonly title: string;
  readonly hint: string;
  readonly message: string;
  readonly fieldLabel: string;
  readonly fieldPlaceholder: string;
  readonly fieldError: string;
  readonly primaryText: string;
  readonly secondaryText: string;
  readonly errorCode: string;
  /** `core.status.supportDetails`: the link that shows an error's code. */
  readonly details: string;
  /** `sync.chip.pending` (07-i18n §3.1 key grammar; the KEY is the contract, this is its value). */
  readonly pendingChip: string;
  /** `sync.chip.rejected`. */
  readonly rejectedChip: string;
  readonly pinEntry: string;
  readonly pinBackspace: string;
  readonly pinError: string;
  readonly pinLocked: string;
  readonly syncChip: string;
  readonly avatarSwitch: string;
  readonly initials: string;
}

export interface GalleryState {
  /** Stable id, used as the Gallery section label and the coverage test's case name. */
  readonly id: string;
  readonly render: (labels: GalleryLabels) => ReactNode;
  /**
   * True for states that only exist DURING a touch (Button `pressed`). The Gallery shows them by
   * being pressable; the coverage test reaches them by firing `onPressIn`. Declaring it here keeps
   * the component free of any test-only prop.
   */
  readonly activatesOnPressIn?: boolean | undefined;
}

const noop = (): void => undefined;

/** Two weeks of a figure, with the two weeks before beside it, for the chart states. */
function trendDemo(l: GalleryLabels, days: number, compare: boolean) {
  const shape = [4, 6, 5, 9, 7, 3, 0, 8, 11, 6, 10, 12, 9, 14, 7, 5, 9, 13, 8, 6, 11];
  return Array.from({ length: days }, (_, i) => {
    const value = (shape[i % shape.length] ?? 0) * 150_000;
    const before = compare ? (shape[(i + 5) % shape.length] ?? 0) * 140_000 : null;
    return {
      key: `d${String(i)}`,
      value,
      compare: before,
      axisLabel: String(i + 1),
      tip: {
        title: `${l.title} ${String(i + 1)}`,
        value: String(value),
        compare: before === null ? null : `${l.secondaryText} ${String(before)}`,
        change: before === null ? null : l.hint,
      },
    };
  });
}

const tickText = (value: number): string => String(value / 1_000_000);

const BUTTON_VARIANTS = ['primary', 'secondary', 'destructive'] as const;

/** §3.1: all four states are mandatory for ALL three variants, plus the compact size — generated. */
const buttonStates: readonly GalleryState[] = BUTTON_VARIANTS.flatMap((variant) => [
  {
    id: `${variant}.default`,
    render: (l: GalleryLabels) => (
      <componentInventory.Button
        testID="ui.button"
        label={l.action}
        onPress={noop}
        variant={variant}
      />
    ),
  },
  {
    id: `${variant}.pressed`,
    activatesOnPressIn: true,
    render: (l: GalleryLabels) => (
      <componentInventory.Button
        testID="ui.button"
        label={l.action}
        onPress={noop}
        variant={variant}
      />
    ),
  },
  {
    id: `${variant}.disabled`,
    render: (l: GalleryLabels) => (
      <componentInventory.Button
        testID="ui.button"
        label={l.action}
        onPress={noop}
        variant={variant}
        disabled
      />
    ),
  },
  {
    id: `${variant}.busy`,
    render: (l: GalleryLabels) => (
      <componentInventory.Button
        testID="ui.button"
        label={l.action}
        onPress={noop}
        variant={variant}
        busy
      />
    ),
  },
  {
    id: `${variant}.compact`,
    render: (l: GalleryLabels) => (
      <componentInventory.Button
        testID="ui.button"
        label={l.action}
        onPress={noop}
        variant={variant}
        size="compact"
      />
    ),
  },
]);

export const stateRegistry: Record<InventoryName, readonly GalleryState[]> = {
  // ---- §3 components -------------------------------------------------------------------------
  Button: buttonStates,

  /**
   * §3.11 the signature. All three tiers side by side is the point: the Gallery is where a reviewer
   * checks that the fill difference reads at arm's length on a dimmed panel, which no test asserts.
   */
  FreshnessCell: (['fresh', 'warning', 'stale'] as const).map((level) => ({
    id: level,
    render: (l: GalleryLabels) => (
      <componentInventory.FreshnessCell level={level} accessibilityLabel={l.syncChip} />
    ),
  })),

  /** §3.12 — distinct ids so the Gallery shows that two people get two hues. */
  Avatar: [
    {
      id: 'row',
      render: (l) => <componentInventory.Avatar userId="u-1" initials={l.initials} size="row" />,
    },
    {
      id: 'header',
      render: (l) => <componentInventory.Avatar userId="u-2" initials={l.initials} size="header" />,
    },
    {
      id: 'switcher',
      render: (l) => (
        <componentInventory.Avatar userId="u-3" initials={l.initials} size="switcher" />
      ),
    },
  ],

  BrandMark: [
    { id: 'light', render: () => <componentInventory.BrandMark size={48} /> },
    {
      id: 'dark',
      render: () => (
        <View style={brandStyles.splash}>
          <componentInventory.BrandMark size={48} tone="dark" />
        </View>
      ),
    },
  ],

  /** §3.13 — every §5 state plus `ready`; the union makes omitting one a compile error. */
  List: [
    {
      id: 'loading',
      render: () => (
        <componentInventory.List
          state={{ kind: 'loading' }}
          renderRow={() => <componentInventory.ListRow primaryText="" />}
          keyExtractor={() => ''}
        />
      ),
    },
    {
      id: 'empty',
      render: (l) => (
        <componentInventory.List
          state={{
            kind: 'empty',
            empty: { title: l.title, hint: l.hint, createLabel: l.create, onCreate: noop },
          }}
          renderRow={() => <componentInventory.ListRow primaryText="" />}
          keyExtractor={() => ''}
        />
      ),
    },
    {
      id: 'error',
      render: (l) => (
        <componentInventory.List
          state={{
            kind: 'error',
            error: {
              title: l.title,
              errorCode: l.errorCode,
              detailsLabel: l.details,
              retryLabel: l.retry,
              onRetry: noop,
            },
          }}
          renderRow={() => <componentInventory.ListRow primaryText="" />}
          keyExtractor={() => ''}
        />
      ),
    },
    {
      id: 'unauthorized',
      render: (l) => (
        <componentInventory.List
          state={{
            kind: 'unauthorized',
            unauthorized: { title: l.title, hint: l.hint, backLabel: l.back, onBack: noop },
          }}
          renderRow={() => <componentInventory.ListRow primaryText="" />}
          keyExtractor={() => ''}
        />
      ),
    },
    {
      id: 'ready',
      render: (l) => (
        <componentInventory.List
          state={{ kind: 'ready', items: ['a', 'b', 'c'] }}
          renderRow={(item) => (
            <componentInventory.ListRow
              testID={`ui.list.row.${item}`}
              primaryText={l.primaryText}
            />
          )}
          keyExtractor={(item) => item}
        />
      ),
    },
  ],

  TextInput: [
    {
      id: 'default',
      render: (l) => (
        <componentInventory.TextInput
          label={l.fieldLabel}
          value=""
          onChangeText={noop}
          placeholder={l.fieldPlaceholder}
        />
      ),
    },
    {
      id: 'focused',
      // `autoFocus` gives the Gallery a genuinely focused field on device; the focus ring itself is
      // asserted in the TextInput unit test by firing `onFocus`.
      render: (l) => (
        <componentInventory.TextInput
          label={l.fieldLabel}
          value={l.primaryText}
          onChangeText={noop}
          autoFocus
        />
      ),
    },
    {
      id: 'error',
      render: (l) => (
        <componentInventory.TextInput
          label={l.fieldLabel}
          value={l.primaryText}
          onChangeText={noop}
          errorMessage={l.fieldError}
        />
      ),
    },
    {
      id: 'disabled',
      render: (l) => (
        <componentInventory.TextInput
          label={l.fieldLabel}
          value={l.primaryText}
          onChangeText={noop}
          disabled
        />
      ),
    },
    {
      // The §8.6 body variant. The value is deliberately several labels long: a single-line field
      // renders this as one clipped strip, so the Gallery card SHOWS the difference rather than
      // asserting it.
      id: 'multiline',
      render: (l) => (
        <componentInventory.TextInput
          label={l.fieldLabel}
          value={`${l.primaryText} ${l.secondaryText} ${l.message} ${l.hint}`}
          onChangeText={noop}
          multiline
        />
      ),
    },
  ],

  PinPad: [
    {
      id: 'entry',
      render: (l) => (
        <componentInventory.PinPad
          onComplete={noop}
          entryLabel={l.pinEntry}
          backspaceLabel={l.pinBackspace}
        />
      ),
    },
    {
      id: 'error',
      render: (l) => (
        <componentInventory.PinPad
          onComplete={noop}
          state="error"
          message={l.pinError}
          entryLabel={l.pinEntry}
          backspaceLabel={l.pinBackspace}
        />
      ),
    },
    {
      id: 'locked',
      render: (l) => (
        <componentInventory.PinPad
          onComplete={noop}
          state="locked"
          message={l.pinLocked}
          entryLabel={l.pinEntry}
          backspaceLabel={l.pinBackspace}
        />
      ),
    },
  ],

  /** Dividers sit between rows only: none above the first or under the last. */
  Rows: [
    {
      id: 'rows',
      render: (l) => (
        <componentInventory.Rows>
          <componentInventory.ListRow primaryText={l.primaryText} />
          <componentInventory.ListRow primaryText={l.primaryText} secondaryText={l.secondaryText} />
          <componentInventory.ListRow primaryText={l.primaryText} />
        </componentInventory.Rows>
      ),
    },
  ],

  RowDivider: [{ id: 'divider', render: () => <componentInventory.RowDivider /> }],

  ListRow: [
    { id: 'static', render: (l) => <componentInventory.ListRow primaryText={l.primaryText} /> },
    {
      id: 'navigable',
      render: (l) => (
        <componentInventory.ListRow
          primaryText={l.primaryText}
          secondaryText={l.secondaryText}
          onPress={noop}
          showChevron
        />
      ),
    },
    {
      id: 'selected',
      render: (l) => (
        <componentInventory.ListRow primaryText={l.primaryText} onPress={noop} selected />
      ),
    },
  ],

  Card: [
    {
      id: 'static',
      render: (l) => (
        <componentInventory.Card>
          <Text>{l.primaryText}</Text>
        </componentInventory.Card>
      ),
    },
    {
      id: 'tappable',
      render: (l) => (
        <componentInventory.Card onPress={noop} accessibilityLabel={l.action}>
          <Text>{l.primaryText}</Text>
        </componentInventory.Card>
      ),
    },
  ],

  /** One choice from a short set; the selected option is filled AND announced. */
  CountBadge: [
    { id: 'default', render: () => <componentInventory.CountBadge count={12} /> },
    { id: 'selected', render: () => <componentInventory.CountBadge count={3} selected /> },
  ],
  Section: [
    {
      id: 'default',
      render: (l) => (
        <componentInventory.Section title={l.primaryText} count={3}>
          <componentInventory.ListRow primaryText={l.secondaryText} />
        </componentInventory.Section>
      ),
    },
  ],
  MonthCalendar: [
    {
      id: 'chosen',
      render: (l) => (
        <componentInventory.MonthCalendar
          value={GALLERY_NOW - 86_400_000}
          max={GALLERY_NOW}
          now={GALLERY_NOW}
          say={() => l.primaryText}
          labels={{ choose: l.fieldPlaceholder, previous: l.back, next: l.action }}
          onChoose={() => undefined}
          testID="gallery.month"
        />
      ),
    },
  ],
  DateField: [
    {
      id: 'empty',
      render: (l) => (
        <componentInventory.DateField
          label={l.fieldLabel}
          value={null}
          onChange={() => undefined}
          now={GALLERY_NOW}
          say={() => l.primaryText}
          labels={{ choose: l.fieldPlaceholder, previous: l.back, next: l.action }}
        />
      ),
    },
    {
      id: 'chosen',
      render: (l) => (
        <componentInventory.DateField
          label={l.fieldLabel}
          value={GALLERY_NOW - 86_400_000}
          onChange={() => undefined}
          now={GALLERY_NOW}
          say={() => l.primaryText}
          labels={{ choose: l.fieldPlaceholder, previous: l.back, next: l.action }}
        />
      ),
    },
    {
      id: 'error',
      render: (l) => (
        <componentInventory.DateField
          label={l.fieldLabel}
          value={null}
          onChange={() => undefined}
          now={GALLERY_NOW}
          say={() => l.primaryText}
          labels={{ choose: l.fieldPlaceholder, previous: l.back, next: l.action }}
          errorMessage={l.fieldError}
        />
      ),
    },
  ],
  SegmentedControl: [
    {
      id: 'first-selected',
      render: (l) => (
        <componentInventory.SegmentedControl
          options={[
            { value: 'a', label: l.primaryText },
            { value: 'b', label: l.secondaryText },
            { value: 'c', label: l.title },
          ]}
          value="a"
          onChange={noop}
        />
      ),
    },
    {
      id: 'later-selected',
      render: (l) => (
        <componentInventory.SegmentedControl
          options={[
            { value: 'a', label: l.primaryText },
            { value: 'b', label: l.secondaryText },
          ]}
          value="b"
          onChange={noop}
        />
      ),
    },
    {
      id: 'compact',
      render: (l) => (
        <componentInventory.SegmentedControl
          options={[
            { value: 'a', label: l.primaryText },
            { value: 'b', label: l.secondaryText },
          ]}
          value="a"
          size="compact"
          onChange={noop}
        />
      ),
    },
  ],

  ChipWrap: [
    {
      id: 'wrapped',
      render: (l) => (
        <componentInventory.ChipWrap>
          <componentInventory.ToggleChip label={l.primaryText} selected onToggle={noop} />
          <componentInventory.ToggleChip label={l.secondaryText} selected={false} onToggle={noop} />
          <componentInventory.ToggleChip label={l.title} selected={false} onToggle={noop} />
        </componentInventory.ChipWrap>
      ),
    },
  ],

  CheckGrid: [
    {
      id: 'some-ticked',
      render: (l) => (
        <componentInventory.CheckGrid
          options={[
            { value: 'a', label: l.primaryText },
            { value: 'b', label: l.secondaryText },
            { value: 'c', label: l.title },
          ]}
          selected={['b']}
          onToggle={noop}
        />
      ),
    },
  ],

  ToggleChip: [
    {
      id: 'off',
      render: (l) => (
        <componentInventory.ToggleChip label={l.primaryText} selected={false} onToggle={noop} />
      ),
    },
    {
      id: 'on',
      render: (l) => (
        <componentInventory.ToggleChip label={l.primaryText} selected onToggle={noop} />
      ),
    },
  ],

  ChipRow: [
    {
      id: 'many',
      render: (l) => (
        <componentInventory.ChipRow>
          {Array.from({ length: 12 }, (_, i) => (
            <componentInventory.ToggleChip
              key={i}
              label={`${l.primaryText} ${i + 1}`}
              selected={i === 1}
              onToggle={noop}
            />
          ))}
        </componentInventory.ChipRow>
      ),
    },
  ],

  ActionChip: [
    {
      id: 'row',
      render: (l) => (
        <componentInventory.ChipRow>
          <componentInventory.ActionChip
            label={l.primaryText}
            icon="filter"
            onPress={noop}
            active
          />
          <componentInventory.ToggleChip label={l.primaryText} selected onToggle={noop} />
          <componentInventory.ToggleChip label={l.primaryText} selected={false} onToggle={noop} />
          <componentInventory.ActionChip label={l.primaryText} icon="settings" onPress={noop} />
        </componentInventory.ChipRow>
      ),
    },
  ],

  ChoiceChips: [
    {
      id: 'one',
      render: (l) => (
        <componentInventory.ChoiceChips
          label={l.primaryText}
          options={['Original', 'OEM', 'KW', 'Copotan']}
          value={['OEM']}
          onChange={noop}
          addLabel={l.primaryText}
        />
      ),
    },
    {
      id: 'many',
      render: (l) => (
        <componentInventory.ChoiceChips
          label={l.primaryText}
          options={Array.from({ length: 20 }, (_, i) => `${l.primaryText} ${i + 1}`)}
          value={[`${l.primaryText} 3`, `${l.primaryText} 7`]}
          onChange={noop}
          multiple
          addLabel={l.primaryText}
        />
      ),
    },
  ],

  QuantityStepper: [
    {
      id: 'one',
      render: (l) => (
        <componentInventory.QuantityStepper
          label={l.primaryText}
          value={1}
          text="1"
          min={1}
          max={10}
          onChangeText={noop}
          onBlur={noop}
          onStep={noop}
          decreaseLabel={l.primaryText}
          increaseLabel={l.primaryText}
          caption={l.hint}
        />
      ),
    },
    {
      id: 'many',
      render: (l) => (
        <componentInventory.QuantityStepper
          label={l.primaryText}
          value={1240}
          text="1240"
          min={0}
          max={1240}
          onChangeText={noop}
          onBlur={noop}
          onStep={noop}
          decreaseLabel={l.primaryText}
          increaseLabel={l.primaryText}
        />
      ),
    },
    {
      id: 'wrong',
      render: (l) => (
        <componentInventory.QuantityStepper
          label={l.primaryText}
          value={1}
          text="89912345"
          min={1}
          max={10}
          onChangeText={noop}
          onBlur={noop}
          onStep={noop}
          decreaseLabel={l.primaryText}
          increaseLabel={l.primaryText}
          problem={l.hint}
        />
      ),
    },
  ],

  AddStepper: [
    ...[0, 1, 12].map((count) => ({
      id: `count${count}`,
      render: (l: GalleryLabels) => (
        <componentInventory.AddStepper
          count={count}
          countText={String(count)}
          onAdd={noop}
          onTakeOne={noop}
          addLabel={l.primaryText}
          takeOneLabel={l.primaryText}
        />
      ),
    })),
  ],

  SwitchRow: [
    {
      id: 'on',
      render: (l) => (
        <componentInventory.SwitchRow label={l.primaryText} value onValueChange={noop} />
      ),
    },
    {
      id: 'off',
      render: (l) => (
        <componentInventory.SwitchRow
          label={l.primaryText}
          caption={l.hint}
          value={false}
          onValueChange={noop}
        />
      ),
    },
  ],

  ReorderableList: [
    {
      id: 'rows',
      render: (l) => (
        <componentInventory.ReorderableList
          items={[l.primaryText, l.title, l.hint]}
          keyOf={(item) => item}
          renderItem={(item, handle) => (
            <componentInventory.ListRow primaryText={item} trailing={handle} />
          )}
          onMove={noop}
          handleLabel={l.primaryText}
          moveUpLabel={l.primaryText}
          moveDownLabel={l.primaryText}
        />
      ),
    },
  ],

  StepHeader: [
    {
      id: 'first',
      render: (l) => (
        <componentInventory.StepHeader step={1} total={4} progressLabel={l.hint} title={l.title} />
      ),
    },
    {
      id: 'last',
      render: (l) => (
        <componentInventory.StepHeader step={4} total={4} progressLabel={l.hint} title={l.title} />
      ),
    },
  ],

  IconChoice: [
    ...([null, 'supplier'] as const).map((value) => ({
      id: value === null ? 'unanswered' : 'picked',
      render: (l: GalleryLabels) => (
        <componentInventory.IconChoice
          label={l.primaryText}
          options={[
            {
              value: 'supplier',
              icon: 'supplierFault',
              label: l.primaryText,
              hint: l.secondaryText,
            },
            { value: 'store', icon: 'storeFault', label: l.action, hint: l.secondaryText },
          ]}
          value={value}
          onChange={noop}
        />
      ),
    })),
  ],

  PhotoSlot: [
    {
      id: 'empty',
      render: (l) => (
        <componentInventory.PhotoSlot
          label={l.primaryText}
          image={null}
          actionLabel={l.action}
          onPress={noop}
        />
      ),
    },
    {
      id: 'filled',
      render: (l) => (
        <componentInventory.PhotoSlot
          label={l.primaryText}
          image={<Text>{l.secondaryText}</Text>}
          actionLabel={l.action}
          onPress={noop}
        />
      ),
    },
    {
      id: 'read-only',
      render: (l) => (
        <componentInventory.PhotoSlot
          label={l.primaryText}
          image={<Text>{l.secondaryText}</Text>}
          actionLabel={l.action}
        />
      ),
    },
  ],

  PatternLock: [
    {
      id: 'drawn',
      render: (l) => (
        <componentInventory.PatternLock
          value="14753"
          onChange={noop}
          accessibilityLabel={l.primaryText}
        />
      ),
    },
    {
      id: 'empty',
      render: (l) => (
        <componentInventory.PatternLock
          value=""
          onChange={noop}
          accessibilityLabel={l.primaryText}
        />
      ),
    },
  ],

  QrCode: [
    {
      id: 'payment',
      render: (l) => (
        <componentInventory.QrCode
          value="00020101021226670016COM.NOBUBANK.WWW01189360050300000898240214123456789012345204599953033605405150005802ID5911TOKO BOLUSI6007MANOKWARI6304ABCD"
          accessibilityLabel={l.primaryText}
          size={200}
        />
      ),
    },
  ],

  TrendChart: [
    {
      id: 'area',
      render: (l) => (
        <componentInventory.TrendChart
          kind="area"
          points={trendDemo(l, 21, true)}
          formatTick={tickText}
          accessibilityLabel={l.title}
          legend={{ value: l.primaryText, compare: l.secondaryText }}
          onSelect={noop}
          selectLabel={l.action}
        />
      ),
    },
    {
      id: 'columns',
      render: (l) => (
        <componentInventory.TrendChart
          kind="columns"
          points={trendDemo(l, 7, true)}
          formatTick={tickText}
          accessibilityLabel={l.title}
          legend={{ value: l.primaryText, compare: l.secondaryText }}
        />
      ),
    },
    {
      id: 'small',
      render: (l) => (
        <componentInventory.TrendChart
          kind="area"
          size="small"
          points={trendDemo(l, 14, false)}
          formatTick={tickText}
          accessibilityLabel={l.title}
        />
      ),
    },
    {
      id: 'empty',
      render: (l) => (
        <componentInventory.TrendChart
          kind="columns"
          points={trendDemo(l, 7, false).map((p) => ({ ...p, value: 0 }))}
          formatTick={tickText}
          accessibilityLabel={l.title}
        />
      ),
    },
  ],

  RankChart: [
    {
      id: 'ranked',
      render: (l) => (
        <componentInventory.RankChart
          onSelect={noop}
          rows={[
            { key: 'a', label: l.primaryText, value: 9, valueText: '9', detail: l.hint },
            { key: 'b', label: l.secondaryText, value: 5, valueText: '5' },
            { key: 'c', label: l.title, value: 2, valueText: '2' },
            { key: 'rest', label: l.message, value: 3, valueText: '3', rest: true },
          ]}
        />
      ),
    },
  ],

  PhotoStrip: [
    {
      id: 'several',
      render: (l) => (
        <componentInventory.PhotoStrip
          photos={[
            { key: 'a', label: l.primaryText, image: <Text>{l.secondaryText}</Text> },
            { key: 'b', label: l.secondaryText, image: <Text>{l.secondaryText}</Text> },
          ]}
          onOpen={noop}
          openLabel={l.action}
        />
      ),
    },
  ],

  PhotoViewer: [
    {
      id: 'with-share',
      render: (l) => (
        <componentInventory.PhotoViewer
          photos={[
            { key: 'a', label: l.primaryText },
            { key: 'b', label: l.secondaryText },
          ]}
          initialIndex={0}
          renderImage={() => <Text>{l.secondaryText}</Text>}
          onClose={noop}
          onShare={() => Promise.resolve('done')}
          labels={{
            close: l.cancel,
            share: l.action,
            position: () => l.hint,
            shareFailed: l.fieldError,
          }}
        />
      ),
    },
    {
      id: 'view-only',
      render: (l) => (
        <componentInventory.PhotoViewer
          photos={[{ key: 'a', label: l.primaryText }]}
          initialIndex={0}
          renderImage={() => <Text>{l.secondaryText}</Text>}
          onClose={noop}
          labels={{
            close: l.cancel,
            share: l.action,
            position: () => l.hint,
            shareFailed: l.fieldError,
          }}
        />
      ),
    },
  ],

  SearchField: [
    {
      id: 'empty',
      render: (l) => (
        <componentInventory.SearchField
          value=""
          onChangeText={noop}
          placeholder={l.fieldPlaceholder}
          accessibilityLabel={l.fieldLabel}
          clearLabel={l.cancel}
        />
      ),
    },
    {
      id: 'typed',
      render: (l) => (
        <componentInventory.SearchField
          value={l.primaryText}
          onChangeText={noop}
          placeholder={l.fieldPlaceholder}
          accessibilityLabel={l.fieldLabel}
          clearLabel={l.cancel}
        />
      ),
    },
  ],

  Sheet: [
    {
      id: 'open',
      render: (l) => (
        <componentInventory.Sheet title={l.title} closeLabel={l.cancel} onClose={noop}>
          <Text>{l.message}</Text>
        </componentInventory.Sheet>
      ),
    },
    {
      id: 'withPerson',
      render: (l) => (
        <componentInventory.Sheet
          title={l.title}
          subtitle={l.hint}
          leading={<componentInventory.Avatar userId="u-gallery" initials="AP" size="row" />}
          closeLabel={l.cancel}
          onClose={noop}
        >
          <Text>{l.message}</Text>
        </componentInventory.Sheet>
      ),
    },
  ],

  ChatComposer: [
    {
      id: 'empty',
      render: (l) => (
        <componentInventory.ChatComposer
          value=""
          onChangeText={noop}
          placeholder={l.fieldPlaceholder}
          accessibilityLabel={l.fieldLabel}
          onSend={noop}
          canSend={false}
          send={l.action}
          speak={{ label: l.action, onPress: noop }}
        />
      ),
    },
    {
      id: 'typed',
      render: (l) => (
        <componentInventory.ChatComposer
          value={l.fieldPlaceholder}
          onChangeText={noop}
          placeholder={l.fieldPlaceholder}
          accessibilityLabel={l.fieldLabel}
          onSend={noop}
          canSend
          send={l.action}
          speak={{ label: l.action, onPress: noop }}
        />
      ),
    },
    {
      id: 'stopping',
      render: (l) => (
        <componentInventory.ChatComposer
          value=""
          onChangeText={noop}
          placeholder={l.fieldPlaceholder}
          accessibilityLabel={l.fieldLabel}
          onSend={noop}
          canSend={false}
          send={l.action}
          stop={{ label: l.action, onPress: noop }}
        />
      ),
    },
  ],
  VoicePanel: [
    {
      id: 'recording',
      render: (l) => (
        <componentInventory.VoicePanel
          recording
          level={0.5}
          state="recording"
          title={l.title}
          hint={l.hint}
          cancel={{ label: l.cancel, onPress: noop }}
          done={{ label: l.action, onPress: noop }}
        />
      ),
    },
    {
      id: 'working',
      render: (l) => (
        <componentInventory.VoicePanel
          recording={false}
          level={0}
          state="writing"
          title={l.title}
          cancel={{ label: l.cancel, onPress: noop }}
          done={{ label: l.action, onPress: noop }}
        />
      ),
    },
  ],
  TextButton: [
    {
      id: 'primary',
      render: (l) => <componentInventory.TextButton label={l.action} onPress={noop} icon="edit" />,
    },
    {
      id: 'danger',
      render: (l) => (
        <componentInventory.TextButton label={l.action} onPress={noop} tone="danger" />
      ),
    },
    {
      id: 'disabled',
      render: (l) => <componentInventory.TextButton label={l.action} onPress={noop} disabled />,
    },
  ],

  Timeline: [
    {
      id: 'several',
      render: (l) => (
        <componentInventory.Timeline
          entries={[
            { key: 'b', title: l.primaryText, meta: l.hint, detail: l.message },
            { key: 'a', title: l.secondaryText, meta: l.hint },
          ]}
        />
      ),
    },
  ],

  Chip: [
    {
      id: 'neutral',
      render: (l) => <componentInventory.Chip label={l.pendingChip} icon="pending" />,
    },
    {
      id: 'warning',
      render: (l) => <componentInventory.Chip label={l.message} icon="warning" tone="warning" />,
    },
    {
      id: 'danger',
      render: (l) => (
        <componentInventory.Chip
          label={l.rejectedChip}
          icon="rejected"
          tone="danger"
          onPress={noop}
        />
      ),
    },
    {
      id: 'success',
      render: (l) => <componentInventory.Chip label={l.message} icon="success" tone="success" />,
    },
  ],

  /** §3.5 canonical sync chips. `synced` renders nothing — that IS the state. */
  SyncStatusChip: [
    {
      id: 'synced',
      render: (l) => (
        <componentInventory.SyncStatusChip
          syncStatuses={['synced']}
          pendingLabel={l.pendingChip}
          rejectedLabel={l.rejectedChip}
          onPressRejected={noop}
        />
      ),
    },
    {
      id: 'pending',
      render: (l) => (
        <componentInventory.SyncStatusChip
          syncStatuses={['local', 'synced']}
          pendingLabel={l.pendingChip}
          rejectedLabel={l.rejectedChip}
          onPressRejected={noop}
        />
      ),
    },
    {
      id: 'rejected',
      render: (l) => (
        <componentInventory.SyncStatusChip
          syncStatuses={['local', 'rejected']}
          pendingLabel={l.pendingChip}
          rejectedLabel={l.rejectedChip}
          onPressRejected={noop}
        />
      ),
    },
  ],

  Banner: [
    {
      id: 'info',
      render: (l) => (
        <componentInventory.Banner variant="info" message={l.message} onDismiss={noop} />
      ),
    },
    {
      id: 'warning',
      render: (l) => (
        <componentInventory.Banner
          variant="warning"
          message={l.message}
          onToggleCollapse={noop}
          actionLabel={l.action}
          onAction={noop}
        />
      ),
    },
    {
      id: 'warning.collapsed',
      render: (l) => (
        <componentInventory.Banner
          variant="warning"
          message={l.message}
          collapsed
          onToggleCollapse={noop}
        />
      ),
    },
    {
      id: 'danger',
      render: (l) => (
        <componentInventory.Banner
          variant="danger"
          message={l.message}
          onPress={noop}
          suppressedCount={2}
        />
      ),
    },
  ],

  BulkBar: [
    {
      id: 'ticked',
      render: (l) => (
        <componentInventory.BulkBar countLabel={l.message} clearLabel={l.cancel} onClear={noop}>
          <componentInventory.Button label={l.action} onPress={noop} />
        </componentInventory.BulkBar>
      ),
    },
  ],

  Toast: [
    {
      id: 'neutral',
      render: (l) => <componentInventory.Toast message={l.message} onHide={noop} />,
    },
    {
      id: 'success',
      render: (l) => <componentInventory.Toast message={l.message} tone="success" onHide={noop} />,
    },
    {
      id: 'danger.withAction',
      render: (l) => (
        <componentInventory.Toast
          message={l.message}
          tone="danger"
          onHide={noop}
          actionLabel={l.action}
          onAction={noop}
        />
      ),
    },
  ],

  EmptyState: [
    { id: 'noCta', render: (l) => <componentInventory.EmptyState title={l.title} hint={l.hint} /> },
    {
      id: 'withCta',
      render: (l) => (
        <componentInventory.EmptyState
          title={l.title}
          hint={l.hint}
          createLabel={l.create}
          onCreate={noop}
        />
      ),
    },
  ],

  Amount: [
    { id: 'title', render: () => <componentInventory.Amount value={12_500_000} size="title" /> },
    { id: 'signed', render: () => <componentInventory.Amount value={150_000} signed /> },
    { id: 'negative', render: () => <componentInventory.Amount value={-25_000} tone="danger" /> },
  ],

  Progress: [
    {
      id: 'partial',
      render: (l) => (
        <componentInventory.Progress done={4} total={9} unit={l.hint} label={l.title} />
      ),
    },
    {
      id: 'complete',
      render: (l) => (
        <componentInventory.Progress done={9} total={9} unit={l.hint} label={l.title} />
      ),
    },
  ],

  AmountRow: [
    {
      id: 'default',
      render: (l) => (
        <componentInventory.AmountRow
          label={l.title}
          detail={l.hint}
          value={1_250_000}
          testID="amount-row"
        />
      ),
    },
    {
      id: 'total',
      render: (l) => (
        <componentInventory.AmountRow
          label={l.title}
          value={2_750_000}
          strong
          testID="amount-row"
        />
      ),
    },
    {
      id: 'struck',
      render: (l) => (
        <componentInventory.AmountRow
          label={l.title}
          value={300_000}
          tone="struck"
          onPress={noop}
          testID="amount-row"
        />
      ),
    },
  ],

  Fact: [
    { id: 'default', render: (l) => <componentInventory.Fact label={l.title} value={l.hint} /> },
    { id: 'wide', render: (l) => <componentInventory.Fact label={l.title} value={l.hint} wide /> },
  ],

  FactGrid: [
    {
      id: 'twoUp',
      render: (l) => (
        <componentInventory.FactGrid>
          <componentInventory.Fact label={l.title} value={l.hint} />
          <componentInventory.Fact label={l.title} value={l.action} />
        </componentInventory.FactGrid>
      ),
    },
  ],

  NameLine: [
    {
      id: 'beside',
      render: (l) => <componentInventory.NameLine name={l.title} end={<Text>{l.hint}</Text>} />,
    },
    {
      id: 'under',
      render: (l) => (
        <componentInventory.NameLine name={l.title} end={<Text>{l.hint}</Text>} endAt="under">
          <Text>{l.details}</Text>
        </componentInventory.NameLine>
      ),
    },
  ],

  BottomActions: [
    {
      id: 'default',
      render: (l) => (
        <componentInventory.BottomActions
          primary={<componentInventory.Button label={l.title} onPress={() => undefined} />}
          more={
            <componentInventory.Button
              label={l.action}
              variant="secondary"
              onPress={() => undefined}
            />
          }
        />
      ),
    },
  ],

  ButtonRow: [
    {
      id: 'two',
      render: (l) => (
        <componentInventory.ButtonRow>
          <componentInventory.Button
            label={l.title}
            variant="secondary"
            size="compact"
            onPress={() => undefined}
          />
          <componentInventory.Button
            label={l.action}
            variant="secondary"
            size="compact"
            onPress={() => undefined}
          />
        </componentInventory.ButtonRow>
      ),
    },
  ],

  InlineAction: [
    {
      id: 'default',
      render: (l) => (
        <componentInventory.InlineAction
          action={
            <componentInventory.Button
              label={l.action}
              size="compact"
              variant="secondary"
              onPress={() => undefined}
            />
          }
        >
          <Text>{l.hint}</Text>
        </componentInventory.InlineAction>
      ),
    },
  ],

  // Renders nothing until a colleague's change marks the id: the resting state is the only one.
  FreshGlow: [{ id: 'resting', render: () => <componentInventory.FreshGlow id="gallery" /> }],

  RollingText: [
    {
      id: 'default',
      render: (l) => (
        <componentInventory.RollingText value={1}>{l.title}</componentInventory.RollingText>
      ),
    },
  ],

  OutcomeState: [
    {
      id: 'success',
      render: (l) => (
        <componentInventory.OutcomeState
          tone="success"
          icon="success"
          title={l.title}
          message={l.hint}
        />
      ),
    },
    {
      id: 'warning',
      render: (l) => (
        <componentInventory.OutcomeState
          tone="warning"
          icon="lock"
          title={l.title}
          message={l.hint}
        />
      ),
    },
  ],

  ErrorState: [
    {
      id: 'default',
      render: (l) => (
        <componentInventory.ErrorState
          title={l.title}
          hint={l.hint}
          errorCode={l.errorCode}
          detailsLabel={l.details}
          retryLabel={l.retry}
          onRetry={noop}
        />
      ),
    },
  ],

  UnauthorizedState: [
    {
      id: 'default',
      render: (l) => (
        <componentInventory.UnauthorizedState
          title={l.title}
          hint={l.hint}
          backLabel={l.back}
          onBack={noop}
        />
      ),
    },
  ],

  LoadingState: [
    { id: 'skeleton', render: () => <componentInventory.LoadingState variant="skeleton" /> },
    { id: 'spinner', render: () => <componentInventory.LoadingState variant="spinner" /> },
  ],

  ConfirmSheet: [
    {
      id: 'default',
      render: (l) => (
        <componentInventory.ConfirmSheet
          title={l.title}
          message={l.message}
          confirmLabel={l.confirm}
          onConfirm={noop}
          cancelLabel={l.cancel}
          onCancel={noop}
        />
      ),
    },
  ],

  Icon: [
    {
      id: 'default',
      render: () => (
        <componentInventory.Icon name="info" size={size.iconInline} color={color.text} />
      ),
    },
  ],

  // ---- §8 shell ------------------------------------------------------------------------------
  /** §8.1 SyncChip — all five states; `offline` is neutral, only `attention` is danger (§4.6). */
  SyncChip: (['synced', 'pending', 'syncing', 'offline', 'attention'] as const).map((state) => ({
    id: state,
    render: (l: GalleryLabels) => (
      <shellInventory.SyncChip
        state={state}
        pendingCount={state === 'pending' ? 3 : undefined}
        accessibilityLabels={chipLabelsFor(l.syncChip)}
        onPress={noop}
      />
    ),
  })),

  TabBar: (['first', 'second'] as const).map((selected) => ({
    id: selected,
    render: (l) => (
      <shellInventory.TabBar
        tabs={[
          { key: 'first', label: l.title, icon: 'repair' },
          { key: 'second', label: l.action, icon: 'money' },
        ]}
        selected={selected}
        onSelect={noop}
      />
    ),
  })),

  AvatarButton: [
    {
      id: 'default',
      render: (l) => (
        <shellInventory.AvatarButton
          userId="u-2"
          initials={l.initials}
          accessibilityLabel={l.avatarSwitch}
          onPress={noop}
        />
      ),
    },
  ],

  AppShell: [
    {
      id: 'root',
      render: (l) => (
        <shellInventory.AppShell
          title={l.title}
          syncChip={
            <shellInventory.SyncChip
              state="synced"
              accessibilityLabels={chipLabelsFor(l.syncChip)}
              onPress={noop}
            />
          }
          avatar={
            <shellInventory.AvatarButton
              userId="u-2"
              initials={l.initials}
              accessibilityLabel={l.avatarSwitch}
              onPress={noop}
            />
          }
        >
          {null}
        </shellInventory.AppShell>
      ),
    },
    {
      id: 'detail.withBannerAndAction',
      render: (l) => (
        <shellInventory.AppShell
          title={l.title}
          titleVariant="detail"
          onBack={noop}
          backLabel={l.back}
          syncChip={
            <shellInventory.SyncChip
              state="attention"
              accessibilityLabels={chipLabelsFor(l.syncChip)}
              onPress={noop}
            />
          }
          avatar={
            <shellInventory.AvatarButton
              userId="u-2"
              initials={l.initials}
              accessibilityLabel={l.avatarSwitch}
              onPress={noop}
            />
          }
          banner={<componentInventory.Banner variant="danger" message={l.message} onPress={noop} />}
          bottomAction={<componentInventory.Button label={l.action} onPress={noop} />}
        >
          {null}
        </shellInventory.AppShell>
      ),
    },
  ],
};
