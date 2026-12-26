/**
 * PartList — the business's items with this store's stock, search first. Typing ranks every item by
 * fuzzy match on its name, codes, field values, tags and the phones it fits; without text the list
 * runs by name, a page at a time, so thousands of items stay quick. A scanned barcode or QR code
 * opens its item, and one row of chips narrows the list: the filters, then the categories. Stock
 * below zero is flagged, and owners get a chip for just those to sort out.
 */
import { t, translateErrorCode } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  BulkBar,
  Button,
  color,
  ConfirmSheet,
  Icon,
  List,
  type ListState,
  numeric,
  size,
  space,
  Text,
  TextButton,
  touch,
  type,
  ValueText,
} from '@bolusi/ui';
import { memo, useCallback, useMemo, useRef, useState } from 'react';

import { ConsignedMark } from './ConsignedMark.js';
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
import { archiveManyMessage } from '../elsewhere-view.js';
import { stockText } from '../labels.js';
import { ti } from '../i18n.js';
import {
  EMPTY_VIEW_KEY,
  filterCount,
  listInput,
  STOCK_VIEW_KEY,
  phoneFilterCount,
  type ListFilter,
} from '../list-filter.js';
import { ListSearchBar, type ListNarrowing } from '../../screen-kit/screens/list-tools.js';
import type { ItemRow } from '../queries.js';
import { itemSheet } from '../sheets.js';
import { listDownload, readEveryPage, type ListDownload } from '../../screen-kit/sheet.js';
import { nextToPrice, type PricedItem } from '../price-sheet.js';
import { PHONE_SHEET_ITEMS } from './PriceSheetStep.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import { stockViewFacts } from '../reorder-view.js';
import { requestedFact, requestedParts } from '../transfers/request-forms.js';

const PAGE = 50;

export interface PartListProps {
  readonly chrome: ScreenChrome;
  readonly filter: ListFilter;
  readonly onOpenFilters: () => void;
  /** The Barang place's title and the switch to its other sections. */
  readonly place: PlaceHeader;
  /** The words typed and choices picked, kept while a record opened from here is on screen. */
  readonly narrowing: ListNarrowing;
  readonly onOpenPart: (itemId: string) => void;
  readonly onAddPart: () => void;
  /** Brings in the product list exported from Olsera, offered while there is no item yet. */
  readonly onImportOlsera?: (() => void) | undefined;
  /**
   * "Pesan semua" on Perlu dipesan: one step that drafts the supplier orders and asks the Gudang
   * (Belanja's restock step). Absent for whoever may not buy.
   */
  readonly onOrderLow?: (() => void) | undefined;
  /** The step that fills in these items' sell prices; absent for whoever sets none. */
  readonly onPrices?: ((items: readonly PricedItem[], more: boolean) => void) | undefined;
  /** Items a saved price sheet held: Isi harga goes on past them. */
  readonly pricesShown: Set<string>;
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
  /** "Jangan dipesan lagi" (`never`), or "Pesan lagi" on the parts no longer ordered. */
  readonly onNeverOrdered: (items: readonly BulkRow[], never: boolean) => void;
  /** Cetak label for these; absent where labels do not print, or for whoever may not print them. */
  readonly onLabels?: ((items: readonly BulkRow[]) => void) | undefined;
  /** True while a bulk step runs. */
  readonly busy: boolean;
}

const NOTHING_REQUESTED: ReadonlyMap<string, number> = new Map();
const NO_FACTS: ReadonlyMap<string, string | null> = new Map();

interface LoadedParts {
  readonly rows: readonly ItemRow[];
  readonly hasMore: boolean;
  /** On Perlu dipesan: what this store asked for and still waits on, by part. */
  readonly requested: ReadonlyMap<string, number>;
  /** The view's line under each name ("Pesan 12 · Cukup 4 hari lagi"), by part (reorder-view.ts). */
  readonly facts: ReadonlyMap<string, string | null>;
}

export function PartList({
  chrome,
  filter,
  onOpenFilters,
  place,
  onOpenPart,
  onAddPart,
  onImportOlsera,
  onOrderLow,
  onPrices,
  pricesShown,
  narrowing,
  selectedId = null,
  ticks,
  testID = 'inventory.list',
}: PartListProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const canManage = runtime.hasPermission(INVENTORY_PERMISSION.manageItems);
  const { text, setText } = narrowing;
  // Pages scrolled to, for this search and filter; a new one starts from the first page.
  const [paging, setPaging] = useState({ key: '', pages: 1 });
  const [reloadNonce, setReloadNonce] = useState(0);
  const typed = text.trim();
  const settledText = useSettledValue(typed);
  const searchText = typed === '' ? '' : settledText;
  const searching = searchText !== '';
  const filterKey = JSON.stringify(filter);
  const scope = `${searchText}:${filterKey}`;
  const pages = paging.key === scope ? paging.pages : 1;
  const narrowed = filterCount(filter) > 0 || filter.categoryId !== null;

  const query = useInventoryQuery<LoadedParts>(
    async (rt) => {
      // Every page scrolled to, re-read on each refresh so the live list stays whole.
      let rows: ItemRow[] = [];
      let next: string | null = '0';
      const now = rt.now?.() ?? Date.now();
      for (let n = 0; n < pages && next !== null; n += 1) {
        const page: { readonly rows: readonly ItemRow[]; readonly nextCursor: string | null } =
          await rt.query(
            'listItems',
            listInput(filter, searchText, { limit: PAGE, offset: Number(next) }, now),
          );
        rows = [...rows, ...page.rows];
        next = page.nextCursor;
      }
      return {
        rows,
        hasMore: next !== null,
        requested: filter.stock === 'low' ? await requestedParts(rt) : NOTHING_REQUESTED,
        facts: await stockViewFacts(rt, filter.stock, rows, now),
      };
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
                ? {
                    title: ti('inventory.list.emptyTitle'),
                    hint: ti(EMPTY_VIEW_KEY.active),
                    ...(onImportOlsera === undefined
                      ? {}
                      : {
                          createLabel: ti('inventory.olsera.open'),
                          onCreate: onImportOlsera,
                          // Adding an item is the page's main button.
                          ctaVariant: 'secondary' as const,
                        }),
                  }
                : onlyStock
                  ? { title: ti(EMPTY_VIEW_KEY[filter.stock]) }
                  : { title: ti('inventory.list.noFilterMatches') },
          };
        }
        return { kind: 'ready', items: query.data.rows };
    }
  }, [query, searching, narrowed, filter, place.onOpenSyncStatus, onImportOlsera]);

  const loaded = query.status === 'ready' ? query.data : null;
  const requested = loaded?.requested ?? NOTHING_REQUESTED;
  const facts = loaded?.facts ?? NO_FACTS;
  // "Unduh Excel": every item the search and filters let through, its category by name.
  const categories = useInventoryQuery(
    async (rt) => (await rt.query('listCategories', { includeArchived: true })).rows,
    'parts.categories',
  );
  const categoryNames = new Map(
    (categories.status === 'ready' ? categories.data : []).map((row) => [row.id, row.name]),
  );
  // Offered once the categories are read, so the file never has an empty category column.
  const download: ListDownload | null =
    categories.status !== 'ready'
      ? null
      : listDownload(
          itemSheet(filter.stock === 'active' ? null : ti(STOCK_VIEW_KEY[filter.stock]), (id) =>
            categoryNames.get(id),
          ),
          () => {
            const now = runtime.now?.() ?? Date.now();
            return readEveryPage(
              async (window) =>
                (await runtime.query('listItems', listInput(filter, searchText, window, now))).rows,
            );
          },
        );
  const archivedView = filter.stock === 'archived';
  // An archived item is no longer sold, so it gets no label.
  const printsLabels = ticks?.onLabels !== undefined && !archivedView;
  const pricesTicked = onPrices !== undefined && !archivedView;
  /** Isi harga: the first items on Belum ada harga, a step's worth at a time. */
  const fillPrices = async (): Promise<void> => {
    const now = runtime.now?.() ?? Date.now();
    const { items, more } = await nextToPrice(
      (window) => runtime.query('listItems', listInput(filter, searchText, window, now)),
      PHONE_SHEET_ITEMS,
      pricesShown,
    );
    onPrices?.(items, more);
  };
  const ticking = useListTicking(ticks, {
    enabled: canManage || printsLabels || pricesTicked,
    rows: loaded?.rows ?? null,
    scope: `${searchText}:${filterKey}`,
    idOf: (row) => row.id,
    nameOf: (row) => row.name,
  });
  const { tickedRows, selecting, tickOf, toggle: toggleTick } = ticking;
  // Nor does a Jasa, which has nothing to stick one on.
  const services = new Set((loaded?.rows ?? []).filter((r) => r.service).map((r) => r.id));
  const labelRows = tickedRows.filter((row) => !services.has(row.id));
  // On the slow view and Tidak dipesan lagi, ordering is the step to take, in place of a move.
  const orderingView =
    filter.stock === 'slow' || filter.stock === 'notOrdered' ? filter.stock : null;
  const [askingArchive, setAskingArchive] = useState(false);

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
        requested={requested.get(row.id) ?? 0}
        fact={facts.get(row.id) ?? null}
        onTick={toggleTick}
        onOpen={open}
        testID={`${testID}.row.${row.id}`}
      />
    ),
    [open, selectedId, tickOf, toggleTick, testID, requested, facts],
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
              {canManage && archivedView ? (
                <View style={styles.manyAction}>
                  <Button
                    label={ti('inventory.action.restore')}
                    variant="secondary"
                    busy={ticks.busy}
                    onPress={() => ticks.onArchive(tickedRows, false)}
                    fill
                    testID={`${testID}.many.restore`}
                  />
                </View>
              ) : null}
              {printsLabels && labelRows.length > 0 ? (
                <View style={styles.manyAction}>
                  <Button
                    label={ti('inventory.label.action')}
                    variant={canManage ? 'secondary' : 'primary'}
                    disabled={ticks.busy}
                    onPress={() => ticks.onLabels?.(labelRows)}
                    fill
                    testID={`${testID}.many.labels`}
                  />
                </View>
              ) : null}
              {pricesTicked ? (
                <View style={styles.manyAction}>
                  <Button
                    label={ti('inventory.priceSheet.open')}
                    variant={canManage ? 'secondary' : 'primary'}
                    disabled={ticks.busy}
                    onPress={() =>
                      onPrices(
                        (loaded?.rows ?? []).filter((row) =>
                          tickedRows.some((one) => one.id === row.id),
                        ),
                        false,
                      )
                    }
                    fill
                    testID={`${testID}.many.prices`}
                  />
                </View>
              ) : null}
              {canManage ? (
                <View style={styles.manyAction}>
                  {orderingView === null ? (
                    <Button
                      label={ti('inventory.many.move')}
                      disabled={ticks.busy}
                      onPress={() => ticks.onMove(tickedRows)}
                      fill
                      testID={`${testID}.many.move`}
                    />
                  ) : (
                    <Button
                      label={ti(
                        orderingView === 'slow' ? 'inventory.many.never' : 'inventory.many.again',
                      )}
                      disabled={ticks.busy}
                      onPress={() => ticks.onNeverOrdered(tickedRows, orderingView === 'slow')}
                      fill
                      testID={`${testID}.many.${orderingView === 'slow' ? 'never' : 'again'}`}
                    />
                  )}
                </View>
              ) : null}
            </View>
            {canManage && !archivedView ? (
              <View style={styles.manyArchive}>
                <TextButton
                  label={ti('inventory.action.archive')}
                  tone="danger"
                  disabled={ticks.busy}
                  onPress={() => setAskingArchive(true)}
                  testID={`${testID}.many.archive`}
                />
              </View>
            ) : null}
          </BulkBar>
        ) : onOrderLow !== undefined && filter.stock === 'low' && (loaded?.rows.length ?? 0) > 0 ? (
          <Button
            label={ti('inventory.reorder.orderAll')}
            onPress={onOrderLow}
            testID={`${testID}.orderLow`}
          />
        ) : onPrices !== undefined &&
          filter.stock === 'unpriced' &&
          (loaded?.rows.length ?? 0) > 0 ? (
          <Button
            label={ti('inventory.priceSheet.fill')}
            onPress={() => void fillPrices()}
            testID={`${testID}.fillPrices`}
          />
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
            message={archiveManyMessage(
              (loaded?.rows ?? []).filter((row) => tickedRows.some((one) => one.id === row.id)),
            )}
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
      <View style={styles.tools}>
        <ListSearchBar
          value={text}
          onChangeText={setText}
          placeholder={ti('inventory.list.searchShort')}
          clearLabel={ti('inventory.list.clearSearch')}
          actions={[
            ...(runtime.scanCode === undefined
              ? []
              : [
                  {
                    icon: 'scan' as const,
                    label: ti('inventory.list.scan'),
                    onPress: () => void scan(),
                    testID: `${testID}.scan`,
                  },
                ]),
            {
              icon: 'filter' as const,
              label: ti('inventory.list.filter'),
              onPress: onOpenFilters,
              badge: phoneFilterCount(filter),
              testID: `${testID}.filter`,
            },
          ]}
          download={download}
          narrowed={narrowed || searching}
          testID={testID}
        />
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
        onEndReached={
          loaded?.hasMore === true ? () => setPaging({ key: scope, pages: pages + 1 }) : undefined
        }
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
  /** Asked of another store and still waited on ("2 sudah diminta"), or 0. */
  readonly requested: number;
  /** The view's line: "Pesan 12 · Cukup 4 hari lagi", "Tidak keluar sejak 3 Sep"; or null. */
  readonly fact: string | null;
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
    requested,
    fact,
    onTick,
    onOpen,
    testID,
  }: PartListRowProps): React.JSX.Element {
    const details = [row.code, row.fits].filter((s) => s !== null && s !== '').join(' · ');
    // Its own line: a long list of phones the part fits never cuts it off.
    const asked = requested > 0 ? requestedFact(requested) : null;
    const below = row.onHand < 0;
    const label = [
      row.name,
      details,
      fact ?? '',
      asked ?? '',
      row.consignedBy === null ? '' : ti('inventory.consignment.label'),
      row.service
        ? ti('inventory.category.service')
        : ti('inventory.list.stockCount', { count: stockText(row.onHand) }),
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
          <ValueText lines={3} style={styles.name}>
            {row.name}
          </ValueText>
          {details === '' ? null : (
            <ValueText lines={1} style={styles.details}>
              {details}
            </ValueText>
          )}
          {row.consignedBy === null ? null : <ConsignedMark testID={`${testID}.consigned`} />}
          {fact === null ? null : (
            <Text style={styles.fact} testID={`${testID}.fact`}>
              {fact}
            </Text>
          )}
          {asked === null ? null : (
            <Text style={styles.requested} testID={`${testID}.requested`}>
              {asked}
            </Text>
          )}
        </View>
        {row.service ? (
          // Jasa keeps no stock to show.
          <View style={styles.stock}>
            <Text style={styles.stockLabel} testID={`${testID}.stock`}>
              {ti('inventory.category.service')}
            </Text>
          </View>
        ) : (
          <View style={styles.stock}>
            {/* Below zero is a mistake to look into: a warning mark, not the colour alone. */}
            <View style={styles.countLine}>
              {below ? <Icon name="warning" size={size.iconChip} color={color.danger} /> : null}
              <Text
                style={[styles.count, below ? styles.countBelow : null]}
                testID={`${testID}.stock`}
              >
                {stockText(row.onHand)}
              </Text>
            </View>
            <Text style={styles.stockLabel}>{ti('inventory.list.stock')}</Text>
          </View>
        )}
      </Pressable>
    );
  },
  (prev, next) =>
    prev.selected === next.selected &&
    prev.tick === next.tick &&
    prev.requested === next.requested &&
    prev.fact === next.fact &&
    prev.onTick === next.onTick &&
    prev.onOpen === next.onOpen &&
    prev.testID === next.testID &&
    (Object.keys(next.row) as (keyof ItemRow)[]).every((key) =>
      Object.is(prev.row[key], next.row[key]),
    ),
);

const styles = StyleSheet.create({
  tools: { marginBottom: space.sm },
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
  // Each as tall as its neighbour, whose label may wrap at a large font.
  manyArchive: { alignItems: 'center' },
  manyAction: { flexGrow: 1, flexBasis: 140 },
  name: { ...type.bodyBold, color: color.text },
  details: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  // What to do about the part, or why it is in the view: the line read first after its name.
  fact: { ...type.bodySm, color: color.text, fontWeight: '600', marginTop: space.xs },
  // A status, not a description: the info tone sets it apart from the code and fits line.
  requested: { ...type.bodySm, color: color.info, fontWeight: '600', marginTop: space.xs },
  stock: { alignItems: 'flex-end', flexShrink: 0 },
  countLine: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  count: { ...type.heading, color: color.text, ...numeric },
  countBelow: { color: color.danger },
  stockLabel: { ...type.caption, color: color.textMuted },
});
