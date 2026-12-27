// The parts page on the counter PC: the business's items with this store's stock, search first,
// with the selected item open beside it. Typing ranks every item by fuzzy match on its name, codes,
// field values, tags and the phones it fits; without text the table runs by name and loads more as
// pages, so thousands of items stay quick. Headers sort by name or stock across every page. A USB scanner types a code and presses Enter, which
// opens the item it names. Owners get the "Stok minus" and archived views to sort out.
import { t } from '@bolusi/i18n';
import type { RecordOpener } from '../../screen-kit/record-opener.js';
import {
  Banner,
  BulkBar,
  Button,
  ChoiceList,
  FilterPopover,
  Menu,
  OverflowText,
  PageHeader,
  type Crumb,
  SearchField,
  StatePanel,
  Tabs,
  type ColumnDef,
  LIST_PANE,
  listPaneGrid,
} from '@bolusi/ui-web';
import {
  Barcode,
  Ellipsis,
  FileSpreadsheet,
  Package,
  Plus,
  ShoppingCart,
  Table2,
  Tags,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ConsignedMark } from './ConsignedMark.js';
import { StockFigure } from './StockFigure.js';

import {
  refusedMessage,
  useDoneNote,
  useOnChange,
  useToast,
  useSettledValue,
  useTicked,
  type BulkRefusal,
  useToastScope,
} from '../../screen-kit/index.js';
import {
  QueryPanel,
  overlayOpen,
  typingInField,
  useScanner,
} from '../../screen-kit/desktop/index.js';
import { ChoiceFacet, TableFrame } from '../../screen-kit/desktop/table.js';
import { changeView, pageWindow, tableView, type TableView } from '../../screen-kit/table-view.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import { ti } from '../i18n.js';
import { canImportOlsera } from '../olsera-import.js';
import {
  EMPTY_VIEW_KEY,
  GOODS_OWNERS,
  GOODS_OWNER_KEY,
  NO_FILTER,
  STOCK_VIEW_KEY,
  listInput,
  RARE_STOCK_VIEW_HINT,
  RARE_STOCK_VIEWS,
  stockViews,
  type GoodsOwner,
  useFilterChoices,
  type ListFilter,
} from '../list-filter.js';
import {
  NO_CATEGORY,
  type CategoryRow,
  type ItemRow,
  type ItemSort,
  type PartFilter,
} from '../queries.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import { stockViewFacts } from '../reorder-view.js';
import { requestedFact, requestedParts } from '../transfers/request-forms.js';
import { archiveManyMessage } from '../elsewhere-view.js';
import { itemSheet } from '../sheets.js';
import { listDownload, readEveryPage, type ListDownload } from '../../screen-kit/sheet.js';
import { splitViews } from '../../shared/split-views.js';
import { PartDialog } from './dialogs.js';
import { ArchiveItemsDialog, MoveItemsDialog } from './ItemsBulk.js';
import { MAX_SHEET_ITEMS, nextToPrice, type PricedItem } from '../price-sheet.js';
import { useItemsBulk } from '../item-bulk.js';
import { PartPane } from './PartPane.js';
import { LabelDialog } from './LabelDialog.js';
import { useLabelsHere } from '../label-form.js';

const NO_CATEGORIES: readonly CategoryRow[] = [];
const ALL = 'all';

export interface PartsPageProps {
  /**
   * Where the page sits when its place has sections (Barang › Stok): the section's name as the
   * title and the place above it. Without it the page is its place's only page.
   */
  readonly place?: { readonly title: string; readonly trail: readonly Crumb[] } | undefined;
  /** The list's search, filter, sort and page, owned by the app so they survive a trip elsewhere. */
  readonly view: PartsView;
  readonly onViewChange: (view: PartsView) => void;
  /** The categories page, for whoever sets categories up. */
  readonly onOpenCategories?: (() => void) | undefined;
  /** The sheet for entering many items at once. */
  readonly onBulkAdd?: (() => void) | undefined;
  /** The page that brings a product list exported from Olsera into Barang. */
  readonly onImportOlsera?: (() => void) | undefined;
  /** The sheet of these items' sell prices; absent for whoever sets none. */
  readonly onPrices?: ((items: readonly PricedItem[], more: boolean) => void) | undefined;
  /** Items a saved price sheet held: Isi harga goes on past them. */
  readonly pricesShown: Set<string>;
  /** A part to open in the side pane; a new object opens it again. */
  readonly openPart?: { readonly itemId: string } | undefined;
  /** Opens the servisan or sale a stock movement was for. */
  readonly openRecord?: RecordOpener | undefined;
  /**
   * "Pesan semua" on Perlu dipesan: Belanja's step that drafts the supplier orders and asks the
   * Gudang. Absent for whoever may not buy.
   */
  readonly onOrderLow?: (() => void) | undefined;
}

/** The columns the parts table sorts by. */
export const PART_SORTABLE = ['name', 'stock'] as const;
export type PartsView = TableView<ListFilter, (typeof PART_SORTABLE)[number]>;

export function partsView(): PartsView {
  return tableView(NO_FILTER);
}

interface LoadedParts {
  /** The search and filter these rows answer, so rows from the last one are never acted on. */
  readonly scope: string;
  readonly rows: readonly ItemRow[];
  readonly total: number;
  readonly belowZero: number;
  /** On Perlu dipesan: what this store asked for and still waits on, by part. */
  readonly requested: ReadonlyMap<string, number>;
  /** The view's line under each name ("Pesan 12 · Cukup 4 hari lagi"), by part (reorder-view.ts). */
  readonly facts: ReadonlyMap<string, string | null>;
}

const NOTHING_REQUESTED: ReadonlyMap<string, number> = new Map();
const NO_FACTS: ReadonlyMap<string, string | null> = new Map();

export function PartsPage({
  view,
  onViewChange,
  place,
  onOpenCategories,
  onBulkAdd,
  onImportOlsera,
  onPrices,
  pricesShown,
  openPart,
  openRecord,
  onOrderLow,
}: PartsPageProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const canManage = runtime.hasPermission(INVENTORY_PERMISSION.manageItems);
  const canSetUp = runtime.hasPermission(INVENTORY_PERMISSION.manageCategories);
  const filter = view.facets;
  const text = view.text;
  const [reloadNonce, setReloadNonce] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(openPart?.itemId ?? null);
  useOnChange(() => {
    if (openPart !== undefined) setSelectedId(openPart.itemId);
  }, [openPart]);
  useToastScope(selectedId);
  const [adding, setAdding] = useState(false);
  const { note: notice, say: setNotice } = useDoneNote();
  const searchRef = useRef<HTMLInputElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const typed = text.trim();
  const settled = useSettledValue(typed);
  const searchText = typed === '' ? '' : settled;
  // A view this person may no longer pick (their grants changed) reads as the usual one, in the
  // tabs and in the query alike.
  const views = stockViews(runtime.hasPermission);
  const shownFilter: ListFilter = views.includes(filter.stock)
    ? filter
    : { ...filter, stock: NO_FILTER.stock };
  const sort: ItemSort | null =
    view.sort === null ? null : `${view.sort.column}.${view.sort.descending ? 'desc' : 'asc'}`;
  const scope = JSON.stringify([searchText, shownFilter, sort, view.page, view.pageSize]);
  const update = (patch: Partial<ListFilter>): void =>
    onViewChange(changeView(view, { facets: { ...filter, ...patch } }));
  const choices = useFilterChoices(filter.categoryId);

  const categories = useInventoryQuery<readonly CategoryRow[]>(
    async (rt) => (await rt.query('listCategories', {})).rows,
    'desk.parts.categories',
  );
  const query = useInventoryQuery<LoadedParts>(
    async (rt) => {
      const now = rt.now?.() ?? Date.now();
      const { limit, offset, ...narrowing } = listInput(
        shownFilter,
        searchText,
        pageWindow(view),
        now,
      );
      const [page, count] = await Promise.all([
        rt.query('listItems', { ...narrowing, limit, offset, sort }),
        rt.query('countItems', narrowing),
      ]);
      // Only those who sort out stock below zero see its count.
      const belowZero = canManage
        ? ((await rt.query('countBelowZero', {})).rows[0]?.count ?? 0)
        : 0;
      const low = shownFilter.stock === 'low';
      const requested = low ? await requestedParts(rt) : NOTHING_REQUESTED;
      const facts = await stockViewFacts(rt, shownFilter.stock, page.rows, now);
      return {
        scope,
        rows: page.rows,
        total: count.rows[0]?.count ?? 0,
        belowZero,
        requested,
        facts,
      };
    },
    `desk.parts:${scope}:${String(reloadNonce)}`,
  );
  const loaded = query.status === 'ready' ? query.data : null;
  const tabs = splitViews(
    views.map((value) => {
      const hint = RARE_STOCK_VIEW_HINT[value];
      return {
        value,
        label: ti(STOCK_VIEW_KEY[value]),
        ...(hint === undefined ? {} : { detail: ti(hint) }),
        ...(value === 'belowZero' && (loaded?.belowZero ?? 0) > 0
          ? { count: loaded!.belowZero }
          : {}),
      };
    }),
    RARE_STOCK_VIEWS,
    shownFilter.stock,
  );
  const stale = loaded !== null && loaded.scope !== scope;

  // Ticked items for a bulk step, for whoever manages the list or prints labels; cleared whenever the list shown
  // changes, so nothing off screen is ever acted on.
  const ticked = useTicked();
  const [manyTask, setManyTask] = useState<'move' | 'archive' | null>(null);
  // Cetak label, at a Gudang: the parts it starts with (ticked ones, or none).
  const labels = useLabelsHere();
  const toast = useToast();
  const [labelling, setLabelling] = useState<readonly { id: string; name: string }[] | null>(null);
  const [refused, setRefused] = useState<readonly BulkRefusal[]>([]);
  const clearTicks = ticked.clear;
  useOnChange(() => {
    clearTicks();
    setRefused([]);
  }, [scope, clearTicks]);
  const tickedItems = (loaded?.rows ?? []).filter((row) => ticked.ids.has(row.id));
  const tickedRows = tickedItems.map((row) => ({ id: row.id, name: row.name }));
  // An archived item is no longer sold and a Jasa has nothing to stick one on: neither gets a label.
  const printsLabels = labels !== null && shownFilter.stock !== 'archived';
  const labelRows = tickedItems
    .filter((row) => !row.service)
    .map((row) => ({ id: row.id, name: row.name }));
  const many = useItemsBulk((outcome) => {
    setManyTask(null);
    setRefused(outcome.refused);
    // What the server refused stays ticked, so it can be looked at or tried again.
    ticked.set(new Set(outcome.refused.map((row) => row.id)));
  });
  const archivedView = shownFilter.stock === 'archived';
  // On the slow view and Tidak dipesan lagi, whether the parts are ordered is a step of its own.
  const orderingView =
    shownFilter.stock === 'slow' || shownFilter.stock === 'notOrdered' ? shownFilter.stock : null;
  const shownCategories = categories.status === 'ready' ? categories.data : NO_CATEGORIES;

  const closePane = (): void => {
    setSelectedId(null);
    setNotice(null);
    tableRef.current?.focus();
  };
  const open = (itemId: string): void => {
    setNotice(null);
    setSelectedId(itemId);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (overlayOpen()) return;
      if (event.key === 'F2' && canManage) {
        event.preventDefault();
        setAdding(true);
      } else if (event.key === 'Escape' && selectedId !== null && !typingInField(event.target)) {
        closePane();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [canManage, selectedId]);

  /** A scanned or typed code that names one item opens it; otherwise the search shows near ones. */
  const openCode = async (code: string): Promise<void> => {
    if (code === '') return;
    const found = await runtime
      .query('findByCode', { code })
      .then((page) => page.rows)
      .catch(() => []);
    if (found.length === 1 && found[0] !== undefined) open(found[0].id);
  };
  // A scanned code takes the place of what was searched before, and the next one takes its place.
  const [scans, setScans] = useState(0);
  useEffect(() => {
    if (scans > 0) searchRef.current?.select();
  }, [scans]);
  const enterCode = (code: string): void => {
    setScans((count) => count + 1);
    void openCode(code);
  };
  useScanner({
    page: searchRef,
    search: searchRef,
    onScan: (code) => {
      onViewChange(changeView(view, { text: code }));
      enterCode(code);
    },
  });

  const categoryName = useMemo(() => {
    const names = new Map(shownCategories.map((c) => [c.id, c.name]));
    return (id: string) => names.get(id);
  }, [shownCategories]);
  const requested = loaded?.requested ?? NOTHING_REQUESTED;
  const facts = loaded?.facts ?? NO_FACTS;
  const columns = useMemo(
    () => partColumns(categoryName, requested, facts),
    [categoryName, requested, facts],
  );
  // On Perlu dipesan, ordering is the step to take: it leads, and adding a part steps back.
  const ordersLow =
    onOrderLow !== undefined && shownFilter.stock === 'low' && (loaded?.rows.length ?? 0) > 0;
  // On Belum ada harga, filling the prices in is the step to take, for every item on its pages.
  const fillsPrices =
    onPrices !== undefined && shownFilter.stock === 'unpriced' && (loaded?.rows.length ?? 0) > 0;
  const fillPrices = async (): Promise<void> => {
    const now = runtime.now?.() ?? Date.now();
    const { items, more } = await nextToPrice(
      (window) =>
        runtime.query('listItems', { ...listInput(shownFilter, searchText, window, now), sort }),
      MAX_SHEET_ITEMS,
      pricesShown,
    );
    onPrices?.(items, more);
  };
  const leads = ordersLow || fillsPrices;
  // Every item the view lets through, on all pages.
  const download: ListDownload = listDownload(
    itemSheet(
      shownFilter.stock === 'active' ? null : ti(STOCK_VIEW_KEY[shownFilter.stock]),
      categoryName,
    ),
    () => {
      const now = runtime.now?.() ?? Date.now();
      return readEveryPage(
        async (window) =>
          (
            await runtime.query('listItems', {
              ...listInput(shownFilter, searchText, window, now),
              sort,
            })
          ).rows,
      );
    },
  );
  const fieldsNarrowed =
    filter.tags.length > 0 || Object.values(filter.values).some((v) => v.length > 0);
  const resetFilters = (): void => update({ categoryId: null, owner: null, tags: [], values: {} });
  const problem =
    query.status === 'unauthorized' || query.status === 'error' ? (
      <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
        {() => null}
      </QueryPanel>
    ) : undefined;
  const empty =
    shownFilter.stock !== 'active' ? (
      <StatePanel icon={Package} title={ti(EMPTY_VIEW_KEY[shownFilter.stock])} />
    ) : (
      <StatePanel
        icon={Package}
        title={ti('inventory.list.emptyTitle')}
        hint={ti(EMPTY_VIEW_KEY.active)}
        action={
          // Adding one by one is the page's main button, above.
          canImportOlsera(runtime) && onImportOlsera !== undefined ? (
            <Button
              label={ti('inventory.olsera.open')}
              variant="secondary"
              icon={FileSpreadsheet}
              onClick={onImportOlsera}
              data-testid="inventory.desk.empty.olsera"
            />
          ) : undefined
        }
      />
    );

  const categoryOptions = [
    { value: ALL, label: ti('inventory.list.allCategories') },
    ...shownCategories.map((c) => ({ value: c.id, label: c.name })),
    { value: NO_CATEGORY, label: ti('inventory.list.noCategory') },
  ];
  const facetFilters = (
    <>
      {shownCategories.length === 0 ? null : (
        <FilterPopover
          label={ti('inventory.desk.filter.category')}
          summary={
            filter.categoryId === null
              ? null
              : (categoryOptions.find((o) => o.value === filter.categoryId)?.label ?? null)
          }
          clearLabel={t('core.table.filter.clear')}
          onClear={() => update({ categoryId: null, values: {} })}
          testId="inventory.desk.filter.category"
        >
          <ChoiceList
            options={categoryOptions}
            value={filter.categoryId ?? ALL}
            // Field values belong to a category's fields, so they go with it.
            onChange={(value) => update({ categoryId: value === ALL ? null : value, values: {} })}
            label={ti('inventory.desk.filter.category')}
            testId="inventory.desk.filter.category.list"
          />
        </FilterPopover>
      )}
      <FilterPopover
        label={ti('inventory.filterStep.owner')}
        summary={filter.owner == null ? null : ti(GOODS_OWNER_KEY[filter.owner])}
        clearLabel={t('core.table.filter.clear')}
        onClear={() => update({ owner: null })}
        testId="inventory.desk.filter.owner"
      >
        <ChoiceList
          options={[
            { value: ALL, label: ti('inventory.filter.allGoods') },
            ...GOODS_OWNERS.map((value) => ({ value, label: ti(GOODS_OWNER_KEY[value]) })),
          ]}
          value={filter.owner ?? ALL}
          onChange={(value) => update({ owner: value === ALL ? null : (value as GoodsOwner) })}
          label={ti('inventory.filterStep.owner')}
          testId="inventory.desk.filter.owner.list"
        />
      </FilterPopover>
      {choices.fields.map(({ field, values }) => (
        <ChoiceFacet
          key={field.id}
          label={field.label}
          options={values.map((value) => ({ value, label: value }))}
          selected={filter.values[field.id] ?? []}
          onChange={(selected) => update({ values: { ...filter.values, [field.id]: selected } })}
          testId={`inventory.desk.filter.field.${field.id}`}
        />
      ))}
      {choices.tags.length === 0 ? null : (
        <ChoiceFacet
          label={ti('inventory.filterStep.tags')}
          options={choices.tags.map((value) => ({ value, label: value }))}
          selected={filter.tags}
          onChange={(tags) => update({ tags })}
          testId="inventory.desk.filter.tags"
        />
      )}
    </>
  );

  const secondary = [
    ...(canSetUp && onOpenCategories !== undefined
      ? [
          {
            key: 'categories',
            label: ti('inventory.list.manageCategories'),
            icon: Tags,
            onSelect: onOpenCategories,
            testId: 'inventory.desk.categories',
          },
        ]
      : []),
    ...(canManage && onBulkAdd !== undefined
      ? [
          {
            key: 'bulk',
            label: ti('inventory.bulk.open'),
            icon: Table2,
            onSelect: onBulkAdd,
            testId: 'inventory.desk.bulk',
          },
        ]
      : []),
    ...(canImportOlsera(runtime) && onImportOlsera !== undefined
      ? [
          {
            key: 'olsera',
            label: ti('inventory.olsera.open'),
            icon: FileSpreadsheet,
            onSelect: onImportOlsera,
            testId: 'inventory.desk.olsera',
          },
        ]
      : []),
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="inventory.desk.parts">
      <PageHeader
        title={place?.title ?? ti('inventory.list.title')}
        trail={place?.trail}
        trailLabel={t('core.nav.trail')}
        actions={
          canManage || canSetUp || labels !== null || leads ? (
            <>
              {/* At a Gudang, Cetak label is the everyday step: it stays out, the setup folds. */}
              {labels === null || fillsPrices ? null : (
                <Button
                  label={ti('inventory.label.action')}
                  icon={Barcode}
                  onClick={() => setLabelling([])}
                  data-testid="inventory.desk.labelsOpen"
                />
              )}
              {/* Below 1280 px the setup buttons fold into one menu, so the search keeps its room. */}
              {secondary.length === 0 ? null : (
                <>
                  <div className={labels === null ? 'hidden items-center gap-2 xl:flex' : 'hidden'}>
                    {secondary.map((item) => (
                      <Button
                        key={item.key}
                        label={item.label}
                        icon={item.icon}
                        onClick={item.onSelect}
                        data-testid={item.testId}
                      />
                    ))}
                  </div>
                  <div className={labels === null ? 'xl:hidden' : undefined}>
                    <Menu
                      align="end"
                      trigger={
                        <Button
                          label={ti('inventory.list.more')}
                          icon={Ellipsis}
                          data-testid="inventory.desk.more"
                        />
                      }
                      items={secondary}
                    />
                  </div>
                </>
              )}
              {canManage ? (
                <Button
                  label={ti('inventory.action.add')}
                  variant={leads ? 'secondary' : 'primary'}
                  icon={Plus}
                  // Beside "Isi harga" the key's hint leaves the search box its words at 1024.
                  shortcut={fillsPrices ? undefined : 'F2'}
                  onClick={() => setAdding(true)}
                  data-testid="inventory.desk.add"
                />
              ) : null}
              {ordersLow ? (
                <Button
                  label={ti('inventory.reorder.orderAll')}
                  variant="primary"
                  icon={ShoppingCart}
                  onClick={onOrderLow}
                  data-testid="inventory.desk.orderLow"
                />
              ) : null}
              {fillsPrices ? (
                <Button
                  label={ti('inventory.priceSheet.fill')}
                  variant="primary"
                  icon={Tags}
                  onClick={() => void fillPrices()}
                  data-testid="inventory.desk.fillPrices"
                />
              ) : null}
            </>
          ) : undefined
        }
      >
        <form
          className="w-full max-w-[520px]"
          onSubmit={(event) => {
            event.preventDefault();
            enterCode(typed);
          }}
        >
          <SearchField
            ref={searchRef}
            value={text}
            onChange={(next) => onViewChange(changeView(view, { text: next }))}
            placeholder={ti('inventory.list.searchHint')}
            label={t('core.action.search')}
            clearLabel={ti('inventory.list.clearSearch')}
            shortcut="/"
            testId="inventory.desk.search"
          />
        </form>
      </PageHeader>

      <div className="flex min-h-0 flex-1 flex-col @container">
        <div className={listPaneGrid(selectedId !== null)}>
          <div className="flex min-h-0 min-w-0 flex-col">
            {/* The views stay while searching: a search looks within the view that is open. */}
            <div className="px-6">
              <Tabs<PartFilter>
                items={tabs.shown}
                more={
                  tabs.more.length === 0
                    ? undefined
                    : { label: ti('inventory.list.moreViews'), items: tabs.more }
                }
                value={shownFilter.stock}
                onChange={(stock) => update({ stock })}
                label={ti('inventory.list.title')}
                testId="inventory.desk.views"
              />
            </div>
            <TableFrame
              view={view}
              onViewChange={onViewChange}
              rows={loaded?.rows ?? []}
              total={loaded?.total ?? null}
              stale={stale}
              loading={query.status === 'loading'}
              columns={columns}
              lockedColumns={LOCKED_COLUMNS}
              getRowId={(row) => row.id}
              filters={facetFilters}
              filtered={filter.categoryId !== null || filter.owner != null || fieldsNarrowed}
              download={download}
              onResetFilters={resetFilters}
              selectedId={selectedId}
              onSelect={(row) => open(row.id)}
              onActivate={() => paneRef.current?.querySelector<HTMLElement>('section')?.focus()}
              bodyRef={tableRef}
              empty={empty}
              problem={problem}
              label={ti('inventory.list.title')}
              testId="inventory.desk.table"
              checks={
                (canManage || printsLabels || (onPrices !== undefined && !archivedView)) && !stale
                  ? {
                      ids: ticked.ids,
                      onChange: ticked.set,
                      rowLabel: (row) => t('core.bulk.checkRow', { name: row.name }),
                      allLabel: t('core.bulk.checkAll'),
                    }
                  : undefined
              }
            />
            {refused.length === 0 ? null : (
              <Banner
                tone="danger"
                message={refusedMessage(refused)}
                onDismiss={() => setRefused([])}
                dismissLabel={t('core.action.close')}
                className="mx-6 my-2"
              />
            )}
            <BulkBar
              count={tickedRows.length}
              countLabel={t('core.bulk.selected', { count: tickedRows.length })}
              actions={
                <>
                  {!printsLabels || labelRows.length === 0 ? null : (
                    <Button
                      label={ti('inventory.label.action')}
                      size="sm"
                      onClick={() => setLabelling(labelRows)}
                      data-testid="inventory.desk.many.labels"
                    />
                  )}
                  {onPrices === undefined || archivedView ? null : (
                    <Button
                      label={ti('inventory.priceSheet.open')}
                      size="sm"
                      disabled={many.bulk.busy}
                      onClick={() => onPrices(tickedItems, false)}
                      data-testid="inventory.desk.many.prices"
                    />
                  )}
                  {!canManage || orderingView === null ? null : (
                    <Button
                      label={ti(
                        orderingView === 'slow' ? 'inventory.many.never' : 'inventory.many.again',
                      )}
                      size="sm"
                      disabled={many.bulk.busy}
                      onClick={() => many.setNeverOrdered(tickedRows, orderingView === 'slow')}
                      data-testid={`inventory.desk.many.${orderingView === 'slow' ? 'never' : 'again'}`}
                    />
                  )}
                  {!canManage ? null : (
                    <Button
                      label={ti('inventory.many.move')}
                      size="sm"
                      disabled={many.bulk.busy}
                      onClick={() => setManyTask('move')}
                      data-testid="inventory.desk.many.moveOpen"
                    />
                  )}
                  {!canManage ? null : archivedView ? (
                    <Button
                      label={ti('inventory.action.restore')}
                      size="sm"
                      disabled={many.bulk.busy}
                      onClick={() => many.setArchived(tickedRows, false)}
                      data-testid="inventory.desk.many.restore"
                    />
                  ) : (
                    <Button
                      label={ti('inventory.action.archive')}
                      variant="dangerText"
                      size="sm"
                      disabled={many.bulk.busy}
                      onClick={() => setManyTask('archive')}
                      data-testid="inventory.desk.many.archiveOpen"
                    />
                  )}
                </>
              }
              clearLabel={t('core.bulk.clear')}
              onClear={ticked.clear}
              testId="inventory.desk.many"
            />
          </div>
          {selectedId === null ? null : (
            <div ref={paneRef} className={LIST_PANE}>
              <PartPane
                // A fresh pane per item: nothing said about the last one carries over.
                key={selectedId}
                itemId={selectedId}
                onClose={closePane}
                notice={notice}
                onClearNotice={() => setNotice(null)}
                openRecord={openRecord}
                onOpenPart={(itemId, done) => {
                  setSelectedId(itemId);
                  setNotice(done ?? null);
                }}
              />
            </div>
          )}
        </div>
      </div>
      {manyTask === 'move' ? (
        <MoveItemsDialog
          many={many}
          items={tickedRows}
          onClose={() => {
            many.cancelMove();
            setManyTask(null);
          }}
        />
      ) : manyTask === 'archive' ? (
        <ArchiveItemsDialog
          many={many}
          items={tickedRows}
          message={archiveManyMessage(tickedItems)}
          onClose={() => setManyTask(null)}
        />
      ) : null}
      {labelling !== null && labels !== null ? (
        <LabelDialog
          printer={labels}
          start={labelling}
          onClose={() => setLabelling(null)}
          onDone={(message) => {
            setLabelling(null);
            toast?.({ message, tone: 'success' });
          }}
        />
      ) : null}
      {adding ? (
        <PartDialog
          categoryId={
            filter.categoryId === null || filter.categoryId === NO_CATEGORY
              ? null
              : filter.categoryId
          }
          onClose={() => setAdding(false)}
          onDone={(itemId) => {
            setAdding(false);
            setSelectedId(itemId);
            setNotice(ti('inventory.done.added'));
          }}
        />
      ) : null}
    </div>
  );
}

/** Which item it is: never hidden. */
const LOCKED_COLUMNS: readonly string[] = ['name'];

type Column = ColumnDef<ItemRow, unknown>;

function partColumns(
  categoryName: (id: string) => string | undefined,
  requested: ReadonlyMap<string, number>,
  facts: ReadonlyMap<string, string | null>,
): Column[] {
  return [
    {
      id: 'name',
      accessorFn: (row) => row.name,
      header: ti('inventory.desk.col.name'),
      meta: { track: 'minmax(240px, 2fr)' },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col">
          <OverflowText text={row.name} className="text-body font-semibold text-text" />
          {row.code === null ? null : (
            <OverflowText text={row.code} className="tabular text-small text-text-muted" />
          )}
          {row.consignedBy === null ? null : (
            <ConsignedMark testId={`inventory.desk.table.consigned.${row.id}`} />
          )}
          {(facts.get(row.id) ?? null) === null ? null : (
            <span
              className="text-small font-semibold text-text"
              data-testid={`inventory.desk.table.fact.${row.id}`}
            >
              {facts.get(row.id)}
            </span>
          )}
          {(requested.get(row.id) ?? 0) > 0 ? (
            <span
              className="text-small font-medium text-info"
              data-testid={`inventory.desk.table.requested.${row.id}`}
            >
              {requestedFact(requested.get(row.id) ?? 0)}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'category',
      accessorFn: (row) => (row.categoryId === null ? '' : (categoryName(row.categoryId) ?? '')),
      header: ti('inventory.desk.col.category'),
      meta: { track: '160px', fold: 2 },
      enableSorting: false,
      cell: ({ getValue }) => (
        <span className="text-body text-text">{String(getValue()) || '–'}</span>
      ),
    },
    {
      id: 'fits',
      accessorFn: (row) => row.fits ?? '',
      header: ti('inventory.desk.col.fits'),
      meta: { track: 'minmax(240px, 3fr)', fold: 1 },
      enableSorting: false,
      cell: ({ row: { original: row } }) =>
        row.fits === null ? (
          <span className="text-body text-text-muted">–</span>
        ) : (
          <OverflowText text={row.fits} className="text-body text-text" />
        ),
    },
    {
      id: 'stock',
      accessorFn: (row) => row.onHand,
      header: ti('inventory.desk.col.stock'),
      meta: { track: '96px', align: 'end' },
      cell: ({ row: { original: row } }) =>
        row.service ? (
          // Jasa keeps no stock to show.
          <span
            className="text-body text-text-muted"
            data-testid={`inventory.desk.table.stock.${row.id}`}
          >
            {ti('inventory.category.service')}
          </span>
        ) : (
          <StockFigure onHand={row.onHand} testId={`inventory.desk.table.stock.${row.id}`} />
        ),
    },
  ];
}
