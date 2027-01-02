// The tools every phone list shares: one row with the search and the list's icon actions (a filter
// with how many filters are on, a scan), the filter step those open, and loading more rows as the
// list scrolls. The phone has no column picker: a row says what matters on its own.
import { t } from '@bolusi/i18n';
import {
  ChoiceChips,
  Icon,
  SearchField,
  SegmentedControl,
  Text,
  TextButton,
  border,
  color,
  radius,
  size,
  space,
  touch,
  type,
  type IconName,
} from '@bolusi/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { NESTED_DAY_PRESETS } from '../days.js';
import { useListDownload } from '../download.js';
import type { ListDownload } from '../sheet.js';
import { FlowScreen, type ScreenChrome } from './views.js';

export {
  useFilterStep,
  useListFilterStep,
  useListNarrowing,
  type ListNarrowing,
  type OnFilterStep,
} from '../filter-step.js';

/** The quick day choices of a phone's filter step, as one group; `pickedDayBounds` reads the answer. */
export const dayFilterGroup = (key: string, label: string): FilterGroup => ({
  key,
  label,
  options: NESTED_DAY_PRESETS.map((preset) => ({
    value: preset,
    label: t(`core.table.filter.${preset}`),
  })),
});

export { pickedCount } from '../table-view.js';

export interface ListAction {
  readonly icon: IconName;
  /** Already-localized: what the button does, read out and shown nowhere else. */
  readonly label: string;
  readonly onPress: () => void;
  /** How many filters it holds; shown on the button when above zero. */
  readonly badge?: number | undefined;
  /** Working (a file being made): a spinner in place of the icon, and pressing waits for it. */
  readonly busy?: boolean | undefined;
  /** Another way in than typing (a scan): it steps aside while something is typed, which needs the room. */
  readonly insteadOfTyping?: boolean | undefined;
  readonly testID: string;
}

/** For a list whose only action is its download. */
export const NO_ACTIONS: readonly ListAction[] = [];

/** The list's own actions, with "Unduh Excel" last for whoever may download. */
function useListActions(
  own: readonly ListAction[],
  download: ListDownload | null,
  narrowed: boolean,
  testID: string,
): readonly ListAction[] {
  const downloader = useListDownload(download, narrowed);
  return downloader === null
    ? own
    : [
        ...own,
        {
          icon: 'download',
          label: downloader.label,
          onPress: downloader.start,
          busy: downloader.busy,
          testID: `${testID}.download`,
        },
      ];
}

function ListActionButtons({
  actions,
  small = false,
}: {
  /** Alone beside a title or a row of pills, not a search field: as tall as those. */
  readonly small?: boolean;
  readonly actions: readonly ListAction[];
}): React.JSX.Element {
  const buttons = actions.map((action) => {
    const on = (action.badge ?? 0) > 0;
    return (
      <Pressable
        key={action.testID}
        accessibilityRole="button"
        accessibilityLabel={on ? `${action.label}, ${String(action.badge)}` : action.label}
        accessibilityState={{ busy: action.busy === true }}
        disabled={action.busy === true}
        onPress={action.onPress}
        style={({ pressed }) => [
          styles.action,
          small ? styles.actionSmall : null,
          on ? styles.actionOn : null,
          pressed ? styles.pressed : null,
        ]}
        hitSlop={small ? (touch.min - size.control) / 2 : space.xs}
        testID={action.testID}
      >
        {action.busy === true ? (
          <ActivityIndicator size="small" color={color.primary} />
        ) : (
          <Icon name={action.icon} size={size.iconInline} color={on ? color.primary : color.text} />
        )}
        {on ? (
          <View style={styles.badge} testID={`${action.testID}.badge`}>
            <Text style={styles.badgeText} maxFontSizeMultiplier={1.3}>
              {String(action.badge)}
            </Text>
          </View>
        ) : null}
      </Pressable>
    );
  });
  return <>{buttons}</>;
}

/** "Unduh Excel" as an icon, beside what already heads the list; nothing for whoever may not. */
export function ListDownloadButton({
  download,
  narrowed,
  testID,
}: {
  readonly download: ListDownload | null;
  readonly narrowed: boolean;
  /** The list's own: the button is `${testID}.download`. */
  readonly testID: string;
}): React.JSX.Element {
  return (
    <ListActionButtons actions={useListActions(NO_ACTIONS, download, narrowed, testID)} small />
  );
}

/** "Unduh Excel" in words under a page of sections; nothing for whoever may not. */
export function ListDownloadLink({
  download,
  narrowed,
  testID,
}: {
  readonly download: ListDownload | null;
  readonly narrowed: boolean;
  /** The page's own: the button is `${testID}.download`. */
  readonly testID: string;
}): React.JSX.Element | null {
  const downloader = useListDownload(download, narrowed);
  if (downloader === null) return null;
  return (
    <View style={styles.download}>
      <TextButton
        label={downloader.label}
        onPress={downloader.start}
        disabled={downloader.busy}
        edge="start"
        testID={`${testID}.download`}
      />
    </View>
  );
}

/**
 * A list's icon actions on one row with a line saying what it shows, for a list read a page at a
 * time from the server, which a typed search would only half cover.
 */
export function ListToolsBar({
  lead,
  actions: own,
  download,
  narrowed,
  testID,
}: {
  /** Already-localized: what the list shows now. */
  readonly lead: string;
  readonly actions: readonly ListAction[];
  readonly download: ListDownload | null;
  readonly narrowed: boolean;
  readonly testID: string;
}): React.JSX.Element {
  const actions = useListActions(own, download, narrowed, testID);
  return (
    <View style={styles.bar} testID={`${testID}.tools`}>
      <Text style={styles.lead} testID={`${testID}.shown`}>
        {lead}
      </Text>
      <ListActionButtons actions={actions} />
    </View>
  );
}

/** The search field's own width around its placeholder: padding, magnifier, end padding, border. */
const FIELD_CHROME = space.md + size.iconInline + space.sm + space.lg + 2;

/**
 * The search and the list's icon actions on one row, so the first row of the list sits high. Where
 * the actions would leave the field too narrow for its placeholder on one line (a large font), the
 * field says only "Cari": a row of its own for the icons would cost a whole line of height.
 */
export function ListSearchBar({
  value,
  onChangeText,
  placeholder,
  shortPlaceholder,
  clearLabel,
  onSubmit,
  actions: own,
  download,
  narrowed,
  testID,
}: {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  /** Already-localized: what can be searched. */
  readonly placeholder: string;
  /** Already-localized: what can be searched without the verb, for a field too narrow for the full one. */
  readonly shortPlaceholder?: string | undefined;
  readonly clearLabel: string;
  /** The keyboard's search key, or Enter. */
  readonly onSubmit?: (() => void) | undefined;
  readonly actions: readonly ListAction[];
  /**
   * "Unduh Excel" for the owners, last on the row: the list's sheet and every row its search and
   * filters let through. Null only for a list that is not a record of the business.
   */
  readonly download: ListDownload | null;
  /** A search or a filter leaves rows out (the file says so). */
  readonly narrowed: boolean;
  /** The list's own: the search is `${testID}.search`, the row `${testID}.tools`. */
  readonly testID: string;
}): React.JSX.Element {
  const actions = useListActions(own, download, narrowed, testID);
  const [barWidth, setBarWidth] = useState(0);
  // The placeholder's width on one line at the person's text size, measured off screen.
  const [hintWidth, setHintWidth] = useState(0);
  const [shortWidth, setShortWidth] = useState(0);
  // Scanning finds what typing would: it stands in the field, and the field keeps the width.
  const scan = actions.find((action) => action.icon === 'scan');
  const outside = scan === undefined ? actions : actions.filter((action) => action !== scan);
  const field = barWidth - outside.length * (touch.min + space.sm);
  const chrome = FIELD_CHROME + (scan === undefined ? 0 : touch.min - space.lg);
  const fits = (width: number) => width > 0 && field >= width + chrome;
  // Until the row is measured the field says "Cari", which is always one line: a longer text that
  // wrapped for a moment pushed the list down and back up, under a finger already on its way.
  const shown =
    actions.length === 0 || (barWidth > 0 && fits(hintWidth))
      ? placeholder
      : shortPlaceholder !== undefined && fits(shortWidth)
        ? shortPlaceholder
        : t('core.action.search');
  const beside =
    value === '' ? outside : outside.filter((action) => action.insteadOfTyping !== true);
  const buttons = <ListActionButtons actions={beside} />;
  return (
    <View
      style={styles.bar}
      onLayout={(event) => setBarWidth(event.nativeEvent.layout.width)}
      testID={`${testID}.tools`}
    >
      <Text
        style={styles.hint}
        aria-hidden
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        onLayout={(event) => setHintWidth(event.nativeEvent.layout.width)}
      >
        {placeholder}
      </Text>
      {shortPlaceholder === undefined ? null : (
        <Text
          style={styles.hint}
          aria-hidden
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          onLayout={(event) => setShortWidth(event.nativeEvent.layout.width)}
        >
          {shortPlaceholder}
        </Text>
      )}
      <View style={styles.search}>
        <SearchField
          value={value}
          onChangeText={onChangeText}
          placeholder={shown}
          accessibilityLabel={t('core.action.search')}
          clearLabel={clearLabel}
          onSubmit={onSubmit}
          trailing={
            scan === undefined ? undefined : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={scan.label}
                onPress={scan.onPress}
                style={({ pressed }) => [styles.scan, pressed ? styles.pressed : null]}
                testID={scan.testID}
              >
                <Icon name="scan" size={size.iconInline} color={color.primary} />
              </Pressable>
            )
          }
          testID={`${testID}.search`}
        />
      </View>
      {buttons}
    </View>
  );
}

export interface FacetOption {
  readonly value: string;
  /** Already-localized. */
  readonly label: string;
}

/** One group of choices in a filter step; several may be picked, each finding more. */
export function FacetChips({
  label,
  options,
  value,
  onChange,
  testID,
}: {
  readonly label: string;
  readonly options: readonly FacetOption[];
  readonly value: readonly string[];
  readonly onChange: (value: readonly string[]) => void;
  readonly testID: string;
}): React.JSX.Element | null {
  if (options.length === 0) return null;
  const byLabel = new Map(options.map((option) => [option.label, option.value]));
  const labelOf = new Map(options.map((option) => [option.value, option.label]));
  return (
    <ChoiceChips
      label={label}
      options={options.map((option) => option.label)}
      value={value.flatMap((picked) => {
        const shown = labelOf.get(picked);
        return shown === undefined ? [] : [shown];
      })}
      onChange={(labels) => onChange(labels.flatMap((shown) => byLabel.get(shown) ?? []))}
      multiple
      wrap
      testID={testID}
    />
  );
}

/** The order a list is shown in, as its filter step offers it. */
export function SortChoice<S extends string>({
  options,
  value,
  onChange,
  testID,
}: {
  readonly options: readonly { readonly value: S; readonly label: string }[];
  readonly value: S;
  readonly onChange: (value: S) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View>
      <Text style={styles.label}>{t('core.list.sort')}</Text>
      <SegmentedControl
        options={options}
        value={value}
        onChange={onChange}
        size="compact"
        // One row of pills that scrolls sideways: a choice this small does not take a grid of rows.
        layout="scroll"
        testID={testID}
      />
    </View>
  );
}

export interface FilterGroup {
  readonly key: string;
  readonly label: string;
  readonly options: readonly FacetOption[];
}

/**
 * The filter step of a list: its groups of choices and its order, applied together with
 * "Tampilkan", or all cleared. What the list holds decides the choices, so none finds nothing.
 */
export function ListFilterStep<S extends string>({
  chrome,
  groups,
  picked,
  sorts,
  sort,
  defaultSort,
  onApply,
  onCancel,
  children,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly groups: readonly FilterGroup[];
  readonly picked: Readonly<Record<string, readonly string[]>>;
  readonly sorts?: readonly { readonly value: S; readonly label: string }[] | undefined;
  readonly sort?: S | undefined;
  /** The order "Hapus filter" goes back to. */
  readonly defaultSort?: S | undefined;
  readonly onApply: (
    picked: Readonly<Record<string, readonly string[]>>,
    sort: S | undefined,
  ) => void;
  readonly onCancel: () => void;
  /** More of the list's own choices, above its groups. */
  readonly children?: ReactNode;
  readonly testID: string;
}): React.JSX.Element {
  const [draft, setDraft] = useState(picked);
  const [order, setOrder] = useState<S | undefined>(sort);
  return (
    <FlowScreen
      chrome={chrome}
      title={t('core.list.filterTitle')}
      dirty={false}
      onBack={onCancel}
      primaryLabel={t('core.list.show')}
      onPrimary={() => onApply(draft, order)}
      secondary={{
        label: t('core.list.clearFilters'),
        onPress: () => onApply({}, defaultSort),
        testID: `${testID}.clear`,
      }}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <View style={styles.groups}>
        {sorts === undefined || order === undefined ? null : (
          <SortChoice options={sorts} value={order} onChange={setOrder} testID={`${testID}.sort`} />
        )}
        {children}
        {groups.map((group) => (
          <FacetChips
            key={group.key}
            label={group.label}
            options={group.options}
            value={draft[group.key] ?? []}
            onChange={(value) => setDraft((current) => ({ ...current, [group.key]: value }))}
            testID={`${testID}.${group.key}`}
          />
        ))}
      </View>
    </FlowScreen>
  );
}

/** Rows shown at first, and added each time the list reaches its end. */
export const ROWS_STEP = 50;

/**
 * How many of a list held whole to show: one step at first, one more each time it scrolls to the
 * end, and back to one step when `resetKey` (the search and filters) changes.
 */
export function useRowsShown(resetKey: string): {
  readonly limit: number;
  readonly more: () => void;
} {
  const [shown, setShown] = useState({ key: resetKey, limit: ROWS_STEP });
  useEffect(() => {
    if (shown.key !== resetKey) setShown({ key: resetKey, limit: ROWS_STEP });
  }, [resetKey, shown.key]);
  const limit = shown.key === resetKey ? shown.limit : ROWS_STEP;
  return {
    limit,
    more: () => setShown({ key: resetKey, limit: limit + ROWS_STEP }),
  };
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  // Off screen: only its width is read (it wraps only past the whole bar, which moves the actions).
  hint: { ...type.bodySm, position: 'absolute', left: -10_000, top: 0, opacity: 0 },
  search: { flex: 1, minWidth: 0 },
  lead: { ...type.bodySm, flex: 1, minWidth: 0, color: color.textMuted },
  action: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.full,
    backgroundColor: color.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The field's own height holds its outline too, so the target gives that back.
  scan: {
    width: touch.min,
    height: touch.min,
    marginVertical: -border.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionSmall: { width: size.control, height: size.control },
  actionOn: { backgroundColor: color.infoBg },
  pressed: { opacity: 0.7 },
  badge: {
    position: 'absolute',
    top: 0,
    right: 0,
    minWidth: 20,
    height: 20,
    paddingHorizontal: space.xs,
    borderRadius: radius.full,
    backgroundColor: color.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { ...type.caption, lineHeight: 16, color: color.onPrimary, fontWeight: '600' },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  groups: { gap: space.lg },
  download: { marginTop: space.xl, alignItems: 'flex-start' },
});
