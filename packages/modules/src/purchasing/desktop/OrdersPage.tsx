// Belanja on the counter PC: this store's orders to suppliers, the ones still running first, with
// the selected order open beside them, and for whoever reads them the suppliers' bills. A new order
// (or bill, on Tagihan, return, on Retur, or supplier, on Supplier) is F2. Each table
// searches by supplier and number, filters by supplier and date, sorts from its headers and pages
// in the shared frame.
import {
  notHere,
  useDoneNote,
  useToast,
  useToastScope,
  type RecordOpener,
} from '../../screen-kit/index.js';
import { RestockDialog } from './RestockDialog.js';
import { formatDay, t } from '@bolusi/i18n';
import {
  Button,
  Chip,
  OverflowText,
  PageHeader,
  SearchField,
  StatePanel,
  Tabs,
  Segmented,
  type ColumnDef,
  type Crumb,
  LIST_PANE,
  listPaneGrid,
  Progress,
  RecordNumber,
} from '@bolusi/ui-web';
import { Plus, ShoppingCart } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { QueryPanel, overlayOpen, typingInField } from '../../screen-kit/desktop/index.js';
import { ChoiceFacet, DayFacet, TableFrame } from '../../screen-kit/desktop/table.js';
import { dayRangeBounds, type DayRange } from '../../screen-kit/days.js';
import {
  changeView,
  pageWindow,
  tableView,
  useTableView,
  type ColumnSort,
  type TableView,
} from '../../screen-kit/table-view.js';
import { buysParts, opensBills, sendsReturns as maySendReturns } from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { EMPTY_ORDER, orderChip, type OrderDraft } from '../order-form.js';
import {
  ORDER_COLUMNS,
  ORDER_FILTERS,
  type OrderColumn,
  type OrderFilter,
  type OrderRow,
} from '../queries.js';
import { orderStagesOf, type OrderStage } from '../constants.js';
import { EMPTY_BILL, type BelanjaTab } from '../bills/bill-form.js';
import {
  BILL_COLUMNS,
  type BillColumn,
  type BillListFilter,
  type BillRow,
} from '../bills/queries.js';
import { RETURN_COLUMNS, type ReturnColumn, type ReturnRow } from '../returns/queries.js';
import { dayStart } from '../../money/kas.js';
import { BILL_FILTER_EMPTY, BILL_LIST_FILTERS, BILL_VIEW_SHORT } from '../payments/pay-form.js';
import { usePurchasingQuery, usePurchasingRuntime, type PurchasingRuntime } from '../runtime.js';
import { billSheet, orderSheet, returnSheet } from '../sheets.js';
import { listDownload, readEveryPage, type PageWindow } from '../../screen-kit/sheet.js';
import { BillDialog, BillPane, billColumns } from './bills.js';
import { ConsignmentDebtLines, GudangLines, GudangPane } from './gudang.js';
import { useConsignmentDebts } from '../consignment-page.js';
import { useGudangAccounts } from '../gudang/account.js';

/** The pane's id for a Gudang's account, beside the bills' own ids. */
const GUDANG_PANE = 'gudang:';
import { OrderDialog } from './dialogs.js';
import {
  NO_SUPPLIER_FACETS,
  SupplierStandingDialog,
  SuppliersPanel,
  type SupplierRecord,
  type SuppliersView,
} from './supplier.js';
import { SupplierDialog } from './dialogs.js';
import { OrderPane } from './OrderPane.js';
import { ClaimsPanel } from './claims.js';
import type { ReturnDraft } from '../returns/return-form.js';
import { ReturnDialog, ReturnPane, returnColumns } from './returns.js';
import { CHIP_ICON } from '../../screen-kit/desktop/chip-icon.js';

interface Facets {
  readonly suppliers: readonly string[];
  readonly stages: readonly OrderStage[];
  readonly on: DayRange | null;
}

const NO_FACETS: Facets = { suppliers: [], stages: [], on: null };

const facetCount = (facets: Facets): number =>
  facets.suppliers.length + facets.stages.length + (facets.on === null ? 0 : 1);

/** A table's search, sort and page as its query reads them, with the facets as the query names them. */
function queryInput<C extends string>(view: TableView<Facets>) {
  const { from, before } =
    view.facets.on === null
      ? { from: undefined, before: undefined }
      : dayRangeBounds(view.facets.on);
  return {
    text: view.text.trim(),
    // The headers only offer the query's own columns, and a remembered sort is checked against them.
    sort: view.sort as ColumnSort<C> | null,
    supplierIds: [...view.facets.suppliers],
    from: from ?? null,
    before: before ?? null,
  };
}

export interface OrdersPageProps {
  /**
   * Where the page sits when its place has sections (Barang › Stok): the section's name as the
   * title and the place above it. Without it the page is its place's only page.
   */
  readonly place?: { readonly title: string; readonly trail: readonly Crumb[] } | undefined;
  /** Running, done, the bills or the returns, owned by the app so it survives a trip to another page. */
  readonly filter: BelanjaTab;
  readonly onFilterChange: (filter: BelanjaTab) => void;
  /** The order to open beside the list (Perlu dicek: a delivery that came in over the order). */
  readonly openOrderId?: string | undefined;
  /** A new order filled in by Tanya AI: the order form opens on it, to check and place. */
  readonly newOrder?: OrderDraft | undefined;
  /** A supplier's parts ready to claim to open on Retur, by `ClaimGroup.key` (Perlu dicek). */
  readonly openClaimsOf?: string | undefined;
  /** A return to a supplier to open beside Retur (an item's stock history). */
  readonly openReturnId?: string | undefined;
  /** A supplier's bill to open beside Tagihan (a card in the chat). */
  readonly openBillId?: string | undefined;
  /** A supplier to open on their page, over the Supplier tab (from the search across places). */
  readonly openSupplierId?: string | undefined;
  /** "Pesan semua" on Barang's Perlu dipesan: the restock dialog opens over the orders. */
  readonly restock?: boolean | undefined;
  /** What a claimable part's source opens (the repair or the sale it came back from). */
  readonly openRecord?: RecordOpener | undefined;
}

export function OrdersPage({
  filter,
  onFilterChange,
  place,
  openOrderId,
  newOrder,
  openSupplierId,
  openClaimsOf,
  openReturnId,
  openBillId,
  restock = false,
  openRecord: openClaimRecord,
}: OrdersPageProps): React.JSX.Element {
  const [ordersView, setOrdersView] = useTableView(
    'purchasing.orders',
    () => tableView(NO_FACETS),
    {
      sortable: ORDER_COLUMNS,
    },
  );
  const [billsView, setBillsView] = useTableView('purchasing.bills', () => tableView(NO_FACETS), {
    sortable: BILL_COLUMNS,
  });
  const [returnsView, setReturnsView] = useTableView(
    'purchasing.returns',
    () => tableView(NO_FACETS),
    { sortable: RETURN_COLUMNS },
  );
  const [suppliersView, setSuppliersView] = useTableView<SuppliersView>(
    'purchasing.suppliers',
    () => tableView(NO_SUPPLIER_FACETS),
    { sortable: ['name', 'phone'] },
  );
  const [reloadNonce, setReloadNonce] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(
    openOrderId ?? openReturnId ?? openBillId ?? null,
  );
  useToastScope(selectedId);
  const [task, setTask] = useState<
    'none' | 'new' | 'newBill' | 'newReturn' | 'newSupplier' | 'restock'
  >(newOrder !== undefined ? 'new' : restock ? 'restock' : 'none');
  const [billFilter, setBillFilter] = useState<BillListFilter>(
    openBillId === undefined ? 'unpaid' : 'all',
  );
  // The order the form starts from: Tanya AI's, or one to a supplier picked on their page.
  const [orderStart, setOrderStart] = useState<OrderDraft | undefined>(newOrder);
  // The return the form starts from: a supplier's claimable parts, already filled in.
  const [returnStart, setReturnStart] = useState<ReturnDraft | undefined>(undefined);
  // The order just read from a nota, which opens on Terima barang.
  const [receivingId, setReceivingId] = useState<string | null>(null);
  /** The order just placed here, which the supplier is told of next. */
  const [placedId, setPlacedId] = useState<string | null>(null);
  // The day the list was read on: overdue counts from its start.
  const today = dayStart(Date.now());
  const runtime = usePurchasingRuntime();
  const readsBills = opensBills(runtime);
  const bills = readsBills && filter === 'bills';
  const returns = filter === 'returns';
  const sendsReturns = maySendReturns(runtime);
  // Someone who only counts deliveries in (a Kasir) neither orders nor keeps the suppliers.
  const buys = buysParts(runtime);
  const keepsSuppliers = buys && filter === 'suppliers';
  const { note: notice, say: setNotice } = useDoneNote<PurchasingKey>((key) => tp(key));
  const toast = useToast();
  const tableRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const testId = 'purchasing.desk';

  const view = bills ? billsView : returns ? returnsView : ordersView;
  const setView = bills ? setBillsView : returns ? setReturnsView : setOrdersView;
  const tab = filter === 'done' ? 'done' : 'open';
  const orderScope = JSON.stringify([tab, ordersView]);
  // Each list's read, for a page or (Unduh Excel) for every page.
  const readOrders = (rt: PurchasingRuntime, window: PageWindow) => {
    const { from, before, ...input } = queryInput<OrderColumn>(ordersView);
    return rt.query('listOrders', {
      ...input,
      ...window,
      filter: tab,
      now: Date.now(),
      stages: [...ordersView.facets.stages],
      orderedFrom: from,
      orderedBefore: before,
    });
  };
  const readBills = (rt: PurchasingRuntime, window: PageWindow) => {
    const { from, before, ...input } = queryInput<BillColumn>(billsView);
    return rt.query('listBills', {
      ...input,
      ...window,
      filter: billFilter,
      today,
      orderId: null,
      billedFrom: from,
      billedBefore: before,
    });
  };
  const readReturns = (rt: PurchasingRuntime, window: PageWindow) => {
    const { from, before, ...input } = queryInput<ReturnColumn>(returnsView);
    return rt.query('listReturns', {
      ...input,
      ...window,
      filter: 'all',
      sentFrom: from,
      sentBefore: before,
    });
  };
  const query = usePurchasingQuery(
    async (rt) => {
      const page = await readOrders(rt, pageWindow(ordersView));
      return { scope: orderScope, rows: page.rows, total: page.total };
    },
    `desk.orders:${orderScope}:${String(reloadNonce)}`,
  );
  const billScope = JSON.stringify([bills, billFilter, today, billsView]);
  const billQuery = usePurchasingQuery(
    async (rt) => {
      if (!bills) return { scope: billScope, rows: [] as readonly BillRow[], total: 0 };
      const page = await readBills(rt, pageWindow(billsView));
      return { scope: billScope, rows: page.rows, total: page.total };
    },
    `desk.bills:${billScope}:${String(reloadNonce)}`,
  );
  const loadedBills = billQuery.status === 'ready' ? billQuery.data : null;
  const returnScope = JSON.stringify([returns, returnsView]);
  const returnQuery = usePurchasingQuery(
    async (rt) => {
      if (!returns) return { scope: returnScope, rows: [] as readonly ReturnRow[], total: 0 };
      const page = await readReturns(rt, pageWindow(returnsView));
      return { scope: returnScope, rows: page.rows, total: page.total };
    },
    `desk.returns:${returnScope}:${String(reloadNonce)}`,
  );
  const loadedReturns = returnQuery.status === 'ready' ? returnQuery.data : null;
  const loaded = query.status === 'ready' ? query.data : null;
  // The orders not on this PC (offline, or the PIN not taken): nothing to add to or pick from.
  const missing = notHere(query);
  const shown = bills ? loadedBills : returns ? loadedReturns : loaded;
  const stale =
    shown !== null && shown.scope !== (bills ? billScope : returns ? returnScope : orderScope);
  const suppliers = usePurchasingQuery(
    async (rt) => (await rt.query('listSuppliers', { text: '', includeArchived: true })).rows,
    `desk.orders.suppliers:${String(reloadNonce)}`,
  );

  // A Gudang's account opens in the pane as a bill does, under its own kind of id.
  const gudangs = useGudangAccounts();
  const debts = useConsignmentDebts();
  /** The supplier opened from what the store owes them for Titip jual. */
  const [owedSupplier, setOwedSupplier] = useState<string | null>(null);
  const gudangOpen =
    selectedId !== null && selectedId.startsWith(GUDANG_PANE)
      ? selectedId.slice(GUDANG_PANE.length)
      : null;
  const gudangOpenRow = gudangs.find((row) => row.gudang.id === gudangOpen);
  const closePane = (): void => {
    setSelectedId(null);
    setNotice(null);
    tableRef.current?.focus();
  };
  const open = (orderId: string): void => {
    setNotice(null);
    setSelectedId(orderId);
  };
  // A record from a supplier's page: a bill on Tagihan (the unpaid ones), a return on Retur, an
  // order on Berjalan, open beside the table.
  const orderFrom = (supplierId: string): void => {
    setOrderStart({ ...EMPTY_ORDER, supplierId });
    setTask('new');
  };
  const openRecord = (record: SupplierRecord): void => {
    if (record.kind === 'bill') setBillFilter('unpaid');
    onFilterChange(
      record.kind === 'bill' ? 'bills' : record.kind === 'return' ? 'returns' : 'open',
    );
    open(record.id);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (overlayOpen()) return;
      if (event.key === 'F2') {
        event.preventDefault();
        if (keepsSuppliers) {
          setTask('newSupplier');
        } else if (returns) {
          if (sendsReturns) setTask('newReturn');
        } else if (bills) {
          if (!missing) setTask('newBill');
        } else if (!missing && buys) setTask('new');
      } else if (event.key === 'Escape' && selectedId !== null && !typingInField(event.target)) {
        closePane();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [selectedId, missing, bills, returns, keepsSuppliers, sendsReturns, buys]);

  const columns = useMemo(orderColumns, []);
  const columnsOfBills = useMemo(() => billColumns(today), [today]);
  const columnsOfReturns = useMemo(returnColumns, []);
  const shownQuery = bills ? billQuery : returns ? returnQuery : query;
  const problem =
    shownQuery.status === 'unauthorized' || shownQuery.status === 'error' ? (
      <QueryPanel query={shownQuery} onRetry={() => setReloadNonce((n) => n + 1)}>
        {() => null}
      </QueryPanel>
    ) : undefined;
  const facets = view.facets;
  const setFacets = (patch: Partial<Facets>): void =>
    setView(changeView(view, { facets: { ...facets, ...patch } }));
  const stageOptions = orderStagesOf(tab);
  const facetFilters = (
    <>
      <ChoiceFacet
        label={tp('purchasing.desk.filter.supplier')}
        options={(suppliers.status === 'ready' ? suppliers.data : []).map((supplier) => ({
          value: supplier.id,
          label: supplier.name,
        }))}
        selected={facets.suppliers}
        onChange={(chosen) => setFacets({ suppliers: chosen })}
        testId={`${testId}.filter.supplier`}
      />
      {bills || returns ? null : (
        <ChoiceFacet
          label={tp('purchasing.desk.filter.stage')}
          options={stageOptions.map((stage) => ({
            value: stage,
            label: tp(`purchasing.stage.${stage}`),
          }))}
          selected={facets.stages.filter((stage) => stageOptions.includes(stage))}
          onChange={(chosen) => setFacets({ stages: chosen as OrderStage[] })}
          testId={`${testId}.filter.stage`}
        />
      )}
      <DayFacet
        label={tp(
          bills
            ? 'purchasing.desk.filter.billed'
            : returns
              ? 'purchasing.desk.filter.sent'
              : 'purchasing.desk.filter.ordered',
        )}
        value={facets.on}
        onChange={(on) => setFacets({ on })}
        now={Date.now()}
        testId={`${testId}.filter.on`}
      />
    </>
  );
  const empty = bills ? (
    <StatePanel icon={ShoppingCart} title={tp(BILL_FILTER_EMPTY[billFilter])} />
  ) : returns ? (
    <StatePanel icon={ShoppingCart} title={tp('purchasing.return.emptyAll')} />
  ) : filter === 'done' ? (
    <StatePanel icon={ShoppingCart} title={tp('purchasing.list.emptyDone')} />
  ) : (
    <StatePanel
      icon={ShoppingCart}
      title={tp('purchasing.list.emptyOpen')}
      action={
        buys ? (
          <Button
            label={tp('purchasing.list.new')}
            variant="secondary"
            icon={Plus}
            onClick={() => setTask('new')}
          />
        ) : undefined
      }
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={`${testId}.orders`}>
      <PageHeader
        title={place?.title ?? tp('purchasing.list.title')}
        trail={place?.trail}
        trailLabel={t('core.nav.trail')}
        actions={
          <>
            {buys && !returns && !bills && !keepsSuppliers ? (
              <Button
                label={tp('purchasing.restock.button')}
                icon={ShoppingCart}
                onClick={() => setTask('restock')}
                disabled={missing}
                data-testid={`${testId}.restock`}
              />
            ) : null}
            {keepsSuppliers ? (
              <Button
                label={tp('purchasing.supplier.add')}
                variant="primary"
                icon={Plus}
                shortcut="F2"
                onClick={() => setTask('newSupplier')}
                data-testid={`${testId}.suppliers.add`}
              />
            ) : returns ? (
              sendsReturns ? (
                <Button
                  label={tp('purchasing.return.new')}
                  variant={selectedId === null ? 'primary' : 'secondary'}
                  icon={Plus}
                  shortcut="F2"
                  onClick={() => setTask('newReturn')}
                  data-testid={`${testId}.newReturn`}
                />
              ) : null
            ) : bills ? (
              <Button
                label={tp('purchasing.bill.new')}
                variant={selectedId === null ? 'primary' : 'secondary'}
                icon={Plus}
                shortcut="F2"
                onClick={() => setTask('newBill')}
                data-testid={`${testId}.newBill`}
              />
            ) : buys ? (
              <Button
                label={tp('purchasing.list.new')}
                variant={selectedId === null ? 'primary' : 'secondary'}
                icon={Plus}
                shortcut="F2"
                onClick={() => setTask('new')}
                disabled={missing}
                data-testid={`${testId}.new`}
              />
            ) : null}
          </>
        }
      >
        <SearchField
          value={keepsSuppliers ? suppliersView.text : view.text}
          onChange={(text) =>
            keepsSuppliers
              ? setSuppliersView(changeView(suppliersView, { text }))
              : setView(changeView(view, { text }))
          }
          placeholder={tp(
            keepsSuppliers ? 'purchasing.supplier.searchHint' : 'purchasing.desk.searchHint',
          )}
          label={t('core.action.search')}
          clearLabel={t('core.table.clearSearch')}
          shortcut="/"
          className="w-full max-w-[520px]"
          testId={`${testId}.search`}
        />
      </PageHeader>

      <div className="flex min-h-0 flex-1 flex-col @container">
        <div className={listPaneGrid(selectedId !== null)}>
          <div className="flex min-h-0 min-w-0 flex-col">
            {/* The views; which bills sits first in the table's filter row. */}
            <div className="flex items-center gap-6 px-6 shadow-[inset_0_-1px_0_var(--b-border)]">
              <div className="min-w-0">
                <Tabs<BelanjaPart>
                  items={[
                    { value: 'orders', label: tp('purchasing.view.orders') },
                    ...(readsBills
                      ? [{ value: 'bills' as const, label: tp('purchasing.bill.tab') }]
                      : []),
                    { value: 'returns' as const, label: tp('purchasing.view.returns') },
                    ...(buys
                      ? [
                          {
                            value: 'suppliers' as const,
                            label: tp('purchasing.supplier.listTitle'),
                          },
                        ]
                      : []),
                  ]}
                  value={
                    bills ? 'bills' : returns ? 'returns' : keepsSuppliers ? 'suppliers' : 'orders'
                  }
                  onChange={(next) => {
                    setSelectedId(null);
                    onFilterChange(next === 'orders' ? 'open' : next);
                  }}
                  label={tp('purchasing.list.title')}
                  testId={`${testId}.views`}
                />
              </div>
            </div>
            {keepsSuppliers ? (
              <SuppliersPanel
                view={suppliersView}
                onViewChange={setSuppliersView}
                openSupplierId={openSupplierId}
                onOpenRecord={openRecord}
                onNewOrder={orderFrom}
                label={tp('purchasing.supplier.listTitle')}
              />
            ) : returns ? (
              <>
                {buys ? (
                  <ClaimsPanel
                    key={reloadNonce}
                    openRecord={openClaimRecord}
                    openGroup={openClaimsOf}
                    onMakeReturn={(draft) => {
                      setReturnStart(draft);
                      setTask('newReturn');
                    }}
                  />
                ) : null}
                <TableFrame
                  key="returns"
                  view={returnsView}
                  onViewChange={setReturnsView}
                  rows={loadedReturns?.rows ?? []}
                  total={loadedReturns?.total ?? null}
                  stale={stale}
                  loading={returnQuery.status === 'loading'}
                  columns={columnsOfReturns}
                  lockedColumns={['supplier']}
                  getRowId={(row) => row.id}
                  filters={facetFilters}
                  filtered={facetCount(returnsView.facets) > 0}
                  download={listDownload(returnSheet(tp('purchasing.view.returns')), () =>
                    readEveryPage(async (w) => (await readReturns(runtime, w)).rows),
                  )}
                  onResetFilters={() =>
                    setReturnsView(changeView(returnsView, { facets: NO_FACETS }))
                  }
                  selectedId={selectedId}
                  onSelect={(row) => open(row.id)}
                  onActivate={() => paneRef.current?.querySelector<HTMLElement>('section')?.focus()}
                  bodyRef={tableRef}
                  empty={empty}
                  problem={problem}
                  label={tp('purchasing.view.returns')}
                  testId={`${testId}.returns`}
                />
              </>
            ) : bills ? (
              <>
                <ConsignmentDebtLines
                  debts={billsView.text.trim() === '' ? debts : []}
                  onOpen={setOwedSupplier}
                  testId={testId}
                />
                {owedSupplier === null ? null : (
                  <SupplierStandingDialog
                    supplierId={owedSupplier}
                    onClose={() => setOwedSupplier(null)}
                    onOpenRecord={(record) => {
                      setOwedSupplier(null);
                      openRecord(record);
                    }}
                    onNewOrder={orderFrom}
                    onArchived={(notice) => {
                      setOwedSupplier(null);
                      toast?.({ message: notice });
                    }}
                  />
                )}
                <GudangLines
                  gudangs={billsView.text.trim() === '' ? gudangs : []}
                  openId={gudangOpen}
                  onOpen={(gudang) => {
                    setNotice(null);
                    setSelectedId(`${GUDANG_PANE}${gudang.id}`);
                  }}
                  testId={testId}
                />
                <TableFrame
                  key="bills"
                  // Which bills, first in the filter row: it scrolls there when a bill is open beside it.
                  lead={
                    <Segmented
                      label={tp('purchasing.bill.tab')}
                      size="sm"
                      keepWidth
                      options={BILL_LIST_FILTERS.map((value) => ({
                        value,
                        label: tp(BILL_VIEW_SHORT[value]),
                      }))}
                      value={billFilter}
                      onChange={(value) => {
                        setBillsView(changeView(billsView, { page: 1 }));
                        setBillFilter(value);
                      }}
                      testId={`${testId}.billFilter`}
                    />
                  }
                  view={billsView}
                  onViewChange={setBillsView}
                  rows={loadedBills?.rows ?? []}
                  total={loadedBills?.total ?? null}
                  stale={stale}
                  loading={billQuery.status === 'loading'}
                  columns={columnsOfBills}
                  lockedColumns={['supplier']}
                  getRowId={(row) => row.id}
                  filters={facetFilters}
                  filtered={facetCount(billsView.facets) > 0}
                  download={listDownload(
                    billSheet(
                      `${tp('purchasing.bill.tab')} - ${tp(BILL_VIEW_SHORT[billFilter])}`,
                      today,
                    ),
                    () => readEveryPage(async (w) => (await readBills(runtime, w)).rows),
                  )}
                  onResetFilters={() => setBillsView(changeView(billsView, { facets: NO_FACETS }))}
                  selectedId={selectedId}
                  onSelect={(row) => open(row.id)}
                  onActivate={() => paneRef.current?.querySelector<HTMLElement>('section')?.focus()}
                  bodyRef={tableRef}
                  empty={empty}
                  problem={problem}
                  label={tp('purchasing.bill.tab')}
                  testId={`${testId}.bills`}
                />
              </>
            ) : (
              <TableFrame
                key="orders"
                // Running or done, first in the filter row as Tagihan's which bills.
                lead={
                  <Segmented<OrderFilter>
                    label={tp('purchasing.view.orders')}
                    size="sm"
                    keepWidth
                    options={ORDER_FILTERS.map((value) => ({
                      value,
                      label: tp(value === 'open' ? 'purchasing.list.open' : 'purchasing.list.done'),
                    }))}
                    value={tab}
                    onChange={(next) => {
                      setSelectedId(null);
                      // A stage the other view cannot hold is dropped, so no hidden filter empties it.
                      setOrdersView(
                        changeView(ordersView, { facets: { ...ordersView.facets, stages: [] } }),
                      );
                      onFilterChange(next);
                    }}
                    testId={`${testId}.orderFilter`}
                  />
                }
                view={ordersView}
                onViewChange={setOrdersView}
                rows={loaded?.rows ?? []}
                total={loaded?.total ?? null}
                stale={stale}
                loading={query.status === 'loading'}
                columns={columns}
                lockedColumns={['supplier']}
                getRowId={(row) => row.id}
                filters={facetFilters}
                filtered={facetCount(ordersView.facets) > 0}
                download={listDownload(
                  orderSheet(
                    `${tp('purchasing.list.title')} - ${tp(tab === 'open' ? 'purchasing.list.open' : 'purchasing.list.done')}`,
                  ),
                  () => readEveryPage(async (w) => (await readOrders(runtime, w)).rows),
                )}
                onResetFilters={() => setOrdersView(changeView(ordersView, { facets: NO_FACETS }))}
                selectedId={selectedId}
                onSelect={(row) => open(row.id)}
                onActivate={() => paneRef.current?.querySelector<HTMLElement>('section')?.focus()}
                bodyRef={tableRef}
                empty={empty}
                problem={problem}
                label={tp('purchasing.list.title')}
                testId={`${testId}.table`}
              />
            )}
          </div>
          {selectedId === null || keepsSuppliers ? null : (
            <div ref={paneRef} className={LIST_PANE}>
              {returns ? (
                <ReturnPane
                  key={selectedId}
                  returnId={selectedId}
                  onClose={closePane}
                  notice={notice}
                  onClearNotice={() => setNotice(null)}
                />
              ) : bills && gudangOpenRow !== undefined ? (
                <GudangPane key={selectedId} gudang={gudangOpenRow.gudang} onClose={closePane} />
              ) : bills ? (
                <BillPane
                  key={selectedId}
                  billId={selectedId}
                  onClose={closePane}
                  notice={notice}
                  onClearNotice={() => setNotice(null)}
                />
              ) : (
                <OrderPane
                  // A fresh pane per order: nothing said about the last one carries over.
                  key={selectedId}
                  orderId={selectedId}
                  onClose={closePane}
                  onOpenBill={(billId) => {
                    setNotice(null);
                    onFilterChange('bills');
                    setSelectedId(billId);
                  }}
                  notice={notice}
                  onClearNotice={() => setNotice(null)}
                  receiving={receivingId === selectedId}
                  justPlaced={placedId === selectedId}
                />
              )}
            </div>
          )}
        </div>
      </div>
      {task === 'new' ? (
        <OrderDialog
          start={orderStart}
          onClose={() => {
            setOrderStart(undefined);
            setTask('none');
          }}
          onDone={(orderId, placed, receive) => {
            setOrderStart(undefined);
            setTask('none');
            // A new order is a running one: show it there, open beside the list.
            onFilterChange('open');
            setSelectedId(orderId);
            setReceivingId(receive ? orderId : null);
            setPlacedId(placed && !receive ? orderId : null);
            setNotice(
              receive ? null : placed ? 'purchasing.done.placed' : 'purchasing.done.drafted',
            );
          }}
        />
      ) : task === 'newBill' ? (
        <BillDialog
          start={EMPTY_BILL}
          onClose={() => setTask('none')}
          onDone={(billId) => {
            setTask('none');
            setSelectedId(billId);
            setNotice('purchasing.done.billRecorded');
          }}
          onOpenBill={(billId) => {
            setTask('none');
            setSelectedId(billId);
          }}
        />
      ) : task === 'newReturn' ? (
        <ReturnDialog
          initial={returnStart}
          onClose={() => {
            setReturnStart(undefined);
            setTask('none');
          }}
          onDone={(returnId) => {
            setReturnStart(undefined);
            setTask('none');
            setReloadNonce((n) => n + 1);
            setSelectedId(returnId);
            setNotice('purchasing.return.done.sent');
          }}
        />
      ) : task === 'newSupplier' ? (
        <SupplierDialog
          onClose={() => setTask('none')}
          onDone={(_supplierId, done) => {
            setTask('none');
            toast?.({ message: done });
          }}
        />
      ) : task === 'restock' ? (
        <RestockDialog
          onClose={() => setTask('none')}
          onDone={(done) => {
            setTask('none');
            // The drafts wait among the running orders, to check and send.
            onFilterChange('open');
            toast?.({ message: done });
          }}
        />
      ) : null}
    </div>
  );
}

/** Belanja's tabs: the orders (running or done, chosen in the table's filter row) and the rest. */
type BelanjaPart = 'orders' | Exclude<BelanjaTab, OrderFilter>;

type Column = ColumnDef<OrderRow, unknown>;

function orderColumns(): Column[] {
  return [
    {
      id: 'supplier',
      accessorFn: (row) => row.supplierName,
      header: tp('purchasing.desk.col.supplier'),
      meta: { track: 'minmax(160px, 3fr)' },
      cell: ({ row: { original: row } }) => (
        <OverflowText text={row.supplierName} className="text-body font-semibold text-text" />
      ),
    },
    {
      id: 'order',
      accessorFn: (row) => row.orderNumber,
      header: tp('purchasing.desk.col.order'),
      meta: { track: 'minmax(150px, 1fr)' },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col">
          <RecordNumber value={row.orderNumber} />
          <span className="tabular text-small text-text-muted">
            {formatDay(row.orderedAt ?? row.createdAt, Date.now())}
          </span>
        </span>
      ),
    },
    {
      id: 'parts',
      accessorFn: (row) => row.lineCount,
      header: tp('purchasing.desk.col.parts'),
      meta: { track: 'minmax(180px, 2fr)', fold: 1 },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-body text-text">
            {tp('purchasing.list.parts', { count: row.lineCount })}
          </span>
          {row.receivedQty > 0 ? (
            <Progress
              done={row.receivedQty}
              total={row.orderedQty}
              unit={tp('purchasing.list.progressUnit')}
              label={tp('purchasing.list.progress', {
                received: row.receivedQty,
                ordered: row.orderedQty,
              })}
            />
          ) : null}
        </span>
      ),
    },
    {
      id: 'stage',
      accessorFn: (row) => row.stage,
      header: tp('purchasing.desk.col.stage'),
      // Room for the longest chip ("Belum datang 12 hari"): a wider one would shift its own row.
      meta: { track: 'minmax(196px, auto)' },
      enableSorting: false,
      cell: ({ row: { original: row } }) => {
        const chip = orderChip(row);
        return (
          <span data-testid={`purchasing.desk.table.stage.${row.id}`}>
            <Chip label={chip.label} icon={CHIP_ICON[chip.icon]} tone={chip.tone} />
          </span>
        );
      },
    },
  ];
}
