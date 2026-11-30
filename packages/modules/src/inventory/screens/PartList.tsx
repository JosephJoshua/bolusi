/**
 * PartList — the business's items with this store's stock, search first. Typing ranks every item by
 * fuzzy match on its name, codes, field values, tags and the phones it fits; without text the list
 * runs by name, a page at a time, so thousands of items stay quick. A scanned barcode or QR code
 * opens its item, and one row of chips narrows the list: the filters, then the categories. Stock
 * below zero is flagged, and owners get a chip for just those to sort out.
 */
import { t, translateErrorCode } from '@bolusi/i18n';
import {
  ActionChip,
  AppShell,
  Banner,
  BulkBar,
  Button,
  ChipRow,
  color,
  ConfirmSheet,
  List,
  type ListState,
  numeric,
  SearchField,
  space,
  Text,
  ToggleChip,
  touch,
  type,
  ValueText,
} from '@bolusi/ui';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { refusedMessage, useSettledValue, type BulkRow } from '../../screen-kit/index.js';
import {
  TickMark,
  tickPressProps,
  useListTicking,
  type ListTicks,
  type RowTick,
} from '../../screen-kit/screens/ticking.js';
import type { PlaceHeader, ScreenChrome } from '../../screen-kit/screens/views.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import { stockText } from '../labels.js';
import { ti } from '../i18n.js';
import { EMPTY_VIEW_KEY, filterCount, listInput, type ListFilter } from '../list-filter.js';
import { NO_CATEGORY, type CategoryRow, type ItemRow } from '../queries.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';

const PAGE = 50;

export interface PartListProps {
  readonly chrome: ScreenChrome;
  readonly filter: ListFilter;
  readonly onFilter: (filter: ListFilter) => void;
  readonly onOpenFilters: () => void;
  /** The Barang place's title and the switch to its other sections. */
  readonly place: PlaceHeader;
  readonly onOpenPart: (itemId: string) => void;
  readonly onAddPart: () => void;
  /**
   * The part open beside the list on a wide screen: its row is marked, and adding one steps back to
   * an outlined button so the open part's next step is the one filled action on screen.
   */
  readonly selectedId?: string | null | undefined;
  /**
   * Ticking items (a long press) to move or archive many at once, for whoever manages the list.
   * Held by the screen above, so the ticks outlive the step that acts on them.
   */
  readonly ticks?: ItemTicks | undefined;
  readonly testID?: string | undefined;
}

export interface ItemTicks extends ListTicks {
  readonly onMove: (items: readonly BulkRow[]) => void;
  readonly onArchive: (items: readonly BulkRow[], archived: boolean) => void;
  /** True while a bulk step runs. */
  readonly busy: boolean;
}

interface LoadedParts {
  readonly rows: readonly ItemRow[];
  readonly hasMore: boolean;
  readonly belowZero: number;
}

export function PartList({
  chrome,
  filter,
  onFilter,
  onOpenFilters,
  place,
  onOpenPart,
  onAddPart,
  selectedId = null,
  ticks,
  testID = 'inventory.list',
}: PartListProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const canManage = runtime.hasPermission(INVENTORY_PERMISSION.manageItems);
  const [text, setText] = useState('');
  const [pages, setPages] = useState(1);
  const [reloadNonce, setReloadNonce] = useState(0);
  const typed = text.trim();
  const settledText = useSettledValue(typed);
  const searchText = typed === '' ? '' : settledText;
  const searching = searchText !== '';
  const filterKey = JSON.stringify(filter);
  const narrowed = filterCount(filter) > 0 || filter.categoryId !== null;

  const categories = useInventoryQuery<readonly CategoryRow[]>(
    async (rt) => (await rt.query('listCategories', {})).rows,
    'listCategories',
  );
  const query = useInventoryQuery<LoadedParts>(
    async (rt) => {
      // Every page scrolled to, re-read on each refresh so the live list stays whole.
      let rows: ItemRow[] = [];
      let next: string | null = '0';
      for (let n = 0; n < pages && next !== null; n += 1) {
        const page: { readonly rows: readonly ItemRow[]; readonly nextCursor: string | null } =
          await rt.query(
            'listItems',
            listInput(filter, searchText, { limit: PAGE, offset: Number(next) }),
          );
        rows = [...rows, ...page.rows];
        next = page.nextCursor;
      }
      const belowZero = (await rt.query('countBelowZero', {})).rows[0]?.count ?? 0;
      return { rows, hasMore: next !== null, belowZero };
    },
    `parts:${searchText}:${filterKey}:${String(pages)}:${String(reloadNonce)}`,
  );

  const listState = useMemo((): ListState<ItemRow> => {
    switch (query.status) {
      case 'loading':
        return { kind: 'loading' };
      case 'unauthorized':
        return {
          kind: 'unauthorized',
          unauthorized: {
            title: t('core.errors.PERMISSION_DENIED'),
            hint: t('core.unauthorized.askOwner'),
            // A new grant arrives by sync, so the way forward is checking this device is current.
            backLabel: t('sync.status.screenTitle'),
            onBack: place.onOpenSyncStatus,
          },
        };
      case 'error':
        return {
          kind: 'error',
          error: {
            title: translateErrorCode(query.code),
            errorCode: query.code,
            detailsLabel: t('core.status.supportDetails'),
            retryLabel: t('core.action.retry'),
            onRetry: () => setReloadNonce((current) => current + 1),
          },
        };
      case 'ready':
        if (query.data.rows.length === 0) {
          // Only a stock view picked: say what that view lacks.
          const onlyStock =
            filter.stock !== 'active' && filterCount(filter) === 1 && filter.categoryId === null;
          return {
            kind: 'empty',
            empty: searching
              ? { title: ti('inventory.list.noMatches') }
              : !narrowed
                ? { title: t('core.status.empty'), hint: ti(EMPTY_VIEW_KEY.active) }
                : onlyStock
                  ? { title: ti(EMPTY_VIEW_KEY[filter.stock]) }
                  : { title: ti('inventory.list.noFilterMatches') },
          };
        }
        return { kind: 'ready', items: query.data.rows };
    }
  }, [query, searching, narrowed, filter, place.onOpenSyncStatus]);

  const loaded = query.status === 'ready' ? query.data : null;
  const belowZero = loaded?.belowZero ?? 0;
  const ticking = useListTicking(ticks, {
    enabled: canManage,
    rows: loaded?.rows ?? null,
    scope: `${searchText}:${filterKey}`,
    idOf: (row) => row.id,
    nameOf: (row) => row.name,
  });
  const { tickedRows, selecting, tickOf, toggle: toggleTick } = ticking;
  const archivedView = filter.stock === 'archived';
  const [askingArchive, setAskingArchive] = useState(false);
  const shownCategories = categories.status === 'ready' ? categories.data : [];
  const count = filterCount(filter);
  const update = (patch: Partial<ListFilter>): void => {
    setPages(1);
    onFilter({ ...filter, ...patch });
  };
  // Field values belong to a category's fields, so they go with it.
  const pickCategory = (categoryId: string | null): void => update({ categoryId, values: {} });

  // The categories as chips: all, each one, and none. The one picked comes first, beside the
  // filter, so a narrowed list always shows what it is narrowed to.
  const categoryChips: readonly { readonly id: string | null; readonly label: string }[] =
    shownCategories.length === 0
      ? []
      : [
          { id: null, label: ti('inventory.list.allCategories') },
          ...shownCategories.map((category) => ({ id: category.id, label: category.name })),
          { id: NO_CATEGORY, label: ti('inventory.list.noCategory') },
        ];
  const pickedChip =
    filter.categoryId === null
      ? undefined
      : categoryChips.find((chip) => chip.id === filter.categoryId);
  const categoryChip = (chip: (typeof categoryChips)[number]): React.JSX.Element => (
    <ToggleChip
      key={chip.id ?? 'all'}
      label={chip.label}
      selected={filter.categoryId === chip.id}
      onToggle={() => pickCategory(filter.categoryId === chip.id ? null : chip.id)}
      testID={`${testID}.category.${chip.id ?? 'all'}`}
    />
  );

  /** A code names one item: open it. Several, or none: search for it, which also shows near ones. */
  const scan = async (): Promise<void> => {
    const code = await runtime.scanCode?.();
    if (code === null || code === undefined || code.trim() === '') return;
    const found = await runtime
      .query('findByCode', { code })
      .then((page) => page.rows)
      .catch(() => []);
    if (found.length === 1 && found[0] !== undefined) onOpenPart(found[0].id);
    else setText(code.trim());
  };

  const openRef = useRef(onOpenPart);
  openRef.current = onOpenPart;
  const open = useCallback((id: string) => openRef.current(id), []);
  const renderRow = useCallback(
    (row: ItemRow) => (
      <PartListRow
        row={row}
        selected={row.id === selectedId}
        tick={tickOf(row.id)}
        onTick={toggleTick}
        onOpen={open}
        testID={`${testID}.row.${row.id}`}
      />
    ),
    [open, selectedId, tickOf, toggleTick, testID],
  );

  return (
    <AppShell
      title={place.title}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        selecting && ticks !== undefined ? (
          <BulkBar
            countLabel={t('core.bulk.selected', { count: tickedRows.length })}
            clearLabel={t('core.bulk.clear')}
            onClear={ticking.clear}
            testID={`${testID}.many`}
          >
            <View style={styles.manyActions}>
              <View style={styles.manyAction}>
                <Button
                  label={ti(archivedView ? 'inventory.action.restore' : 'inventory.action.archive')}
                  variant="secondary"
                  busy={ticks.busy}
                  onPress={() =>
                    archivedView ? ticks.onArchive(tickedRows, false) : setAskingArchive(true)
                  }
                  testID={`${testID}.many.${archivedView ? 'restore' : 'archive'}`}
                />
              </View>
              <View style={styles.manyAction}>
                <Button
                  label={ti('inventory.many.move')}
                  disabled={ticks.busy}
                  onPress={() => ticks.onMove(tickedRows)}
                  testID={`${testID}.many.move`}
                />
              </View>
            </View>
          </BulkBar>
        ) : canManage ? (
          <Button
            label={ti('inventory.action.add')}
            variant={selectedId === null ? 'primary' : 'secondary'}
            onPress={onAddPart}
            testID={`${testID}.add`}
          />
        ) : undefined
      }
      overlay={
        askingArchive && ticks !== undefined ? (
          <ConfirmSheet
            title={ti('inventory.many.archiveTitle', { count: tickedRows.length })}
            message={ti('inventory.archive.message')}
            confirmLabel={ti('inventory.action.archive')}
            tone="destructive"
            onConfirm={() => {
              setAskingArchive(false);
              ticks.onArchive(tickedRows, true);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setAskingArchive(false)}
            testID={`${testID}.many.archiveConfirm`}
          />
        ) : undefined
      }
      testID={testID}
    >
      {place.sections}
      <View style={styles.search}>
        <View style={styles.searchField}>
          <SearchField
            placeholder={ti('inventory.list.searchHint')}
            accessibilityLabel={t('core.action.search')}
            clearLabel={ti('inventory.list.clearSearch')}
            value={text}
            onChangeText={setText}
            testID={`${testID}.search`}
          />
        </View>
        {runtime.scanCode === undefined ? null : (
          // A chip holds to its row's top; this centres it on the search field.
          <View>
            <ActionChip
              label={ti('inventory.list.scan')}
              icon="scan"
              onPress={() => void scan()}
              testID={`${testID}.scan`}
            />
          </View>
        )}
      </View>
      <View style={styles.chips}>
        <ChipRow testID={`${testID}.chips`}>
          <ActionChip
            label={
              count === 0
                ? ti('inventory.list.filter')
                : ti('inventory.list.filterCount', { count: String(count) })
            }
            icon="filter"
            active={count > 0}
            onPress={onOpenFilters}
            testID={`${testID}.filter`}
          />
          {pickedChip === undefined ? null : categoryChip(pickedChip)}
          {canManage && (belowZero > 0 || filter.stock === 'belowZero') ? (
            <ToggleChip
              label={`${ti('inventory.filter.belowZero')} (${String(belowZero)})`}
              selected={filter.stock === 'belowZero'}
              onToggle={() =>
                update({ stock: filter.stock === 'belowZero' ? 'active' : 'belowZero' })
              }
              testID={`${testID}.belowZero`}
            />
          ) : null}
          {categoryChips.filter((chip) => chip !== pickedChip).map(categoryChip)}
        </ChipRow>
      </View>
      {ticks === undefined || ticks.refused.length === 0 ? null : (
        <View style={styles.refused}>
          <Banner
            variant="danger"
            message={refusedMessage(ticks.refused)}
            actionLabel={t('core.action.close')}
            onAction={ticks.onClearRefused}
            testID={`${testID}.many.refused`}
          />
        </View>
      )}
      <List
        key={`${searchText}:${filterKey}`}
        state={listState}
        keyExtractor={(row) => row.id}
        onEndReached={loaded?.hasMore === true ? () => setPages((n) => n + 1) : undefined}
        renderRow={renderRow}
        edgeToEdge
        testID={`${testID}.items`}
      />
    </AppShell>
  );
}

interface PartListRowProps {
  readonly row: ItemRow;
  /** Open beside the list on a wide screen. */
  readonly selected: boolean;
  readonly tick: RowTick;
  readonly onTick: (itemId: string) => void;
  readonly onOpen: (itemId: string) => void;
  readonly testID: string;
}

/** One item: its name, what it fits, and the store's stock on the right, flagged below zero. */
const PartListRow = memo(
  function PartListRow({
    row,
    selected,
    tick,
    onTick,
    onOpen,
    testID,
  }: PartListRowProps): React.JSX.Element {
    const details = [row.code, row.fits].filter((s) => s !== null && s !== '').join(' · ');
    const below = row.onHand < 0;
    const label = [
      row.name,
      details,
      ti('inventory.list.stockCount', { count: stockText(row.onHand) }),
      below ? ti('inventory.list.belowZero') : '',
      row.archived ? ti('inventory.list.archived') : '',
    ]
      .filter((s) => s !== '')
      .join(', ');
    return (
      <Pressable
        testID={testID}
        accessibilityLabel={label}
        {...tickPressProps(
          tick,
          row.name,
          () => onTick(row.id),
          () => onOpen(row.id),
          selected,
        )}
        android_ripple={{ color: color.surfaceAlt }}
        style={({ pressed }) => [
          styles.row,
          {
            backgroundColor: pressed
              ? color.surfaceAlt
              : selected || tick === 'on'
                ? color.infoBg
                : color.surface,
          },
        ]}
      >
        <TickMark tick={tick} testID={`${testID}.tick`} />
        <View style={styles.rowText}>
          <ValueText lines={2} style={styles.name}>
            {row.name}
          </ValueText>
          {details === '' ? null : (
            <ValueText lines={1} style={styles.details}>
              {details}
            </ValueText>
          )}
        </View>
        <View style={styles.stock}>
          <Text style={[styles.count, below ? styles.countBelow : null]} testID={`${testID}.stock`}>
            {stockText(row.onHand)}
          </Text>
          <Text style={styles.stockLabel}>{ti('inventory.list.stock')}</Text>
        </View>
      </Pressable>
    );
  },
  (prev, next) =>
    prev.selected === next.selected &&
    prev.tick === next.tick &&
    prev.onTick === next.onTick &&
    prev.onOpen === next.onOpen &&
    prev.testID === next.testID &&
    (Object.keys(next.row) as (keyof ItemRow)[]).every((key) =>
      Object.is(prev.row[key], next.row[key]),
    ),
);

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.sm },
  searchField: { flex: 1 },
  chips: { marginBottom: space.xs },
  row: {
    minHeight: touch.rowMin,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
  },
  rowText: { flex: 1 },
  refused: { marginBottom: space.sm },
  manyActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  manyAction: { flexGrow: 1, flexBasis: 140 },
  name: { ...type.bodyBold, color: color.text },
  details: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  stock: { alignItems: 'flex-end', flexShrink: 0 },
  count: { ...type.heading, color: color.text, ...numeric },
  countBelow: { color: color.danger },
  stockLabel: { ...type.caption, color: color.textMuted },
});
