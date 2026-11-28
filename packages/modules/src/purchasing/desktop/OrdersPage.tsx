// Belanja on the counter PC: this store's orders to suppliers, the ones still running first, with
// the selected order open beside them, and for whoever reads them the suppliers' bills. A new order
// (or bill, on Tagihan) is F2; the suppliers are a dialog away.
import { useDoneNote } from '../../screen-kit/index.js';
import { formatDate, t } from '@bolusi/i18n';
import {
  Button,
  Chip,
  DataTable,
  OverflowText,
  PageHeader,
  StatePanel,
  Tabs,
  ToggleChip,
  type ColumnDef,
  type Crumb,
} from '@bolusi/ui-web';
import { Plus, ShoppingCart, Store } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { QueryPanel, overlayOpen, typingInField } from '../../screen-kit/desktop/index.js';
import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import { opensBills } from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { STAGE_CHIP } from '../order-form.js';
import { ORDER_FILTERS, type OrderRow } from '../queries.js';
import { EMPTY_BILL, type BelanjaTab } from '../bills/bill-form.js';
import type { BillListFilter, BillRow } from '../bills/queries.js';
import type { ReturnRow } from '../returns/queries.js';
import { dayStart } from '../../money/kas.js';
import { BILL_FILTER_EMPTY, BILL_FILTER_LABEL, BILL_LIST_FILTERS } from '../payments/pay-form.js';
import {
  loadBillPages,
  loadOrderPages,
  loadReturnPages,
  usePurchasingQuery,
  usePurchasingRuntime,
} from '../runtime.js';
import { BillDialog, BillPane, billColumns } from './bills.js';
import { OrderDialog, SuppliersDialog } from './dialogs.js';
import { OrderPane } from './OrderPane.js';
import { ReturnDialog, ReturnPane, returnColumns } from './returns.js';
import { STAGE_ICON } from './stage.js';

const PAGE = 100;

export interface OrdersPageProps {
  /**
   * Where the page sits when its place has sections (Barang › Stok): the section's name as the
   * title and the place above it. Without it the page is its place's only page.
   */
  readonly place?: { readonly title: string; readonly trail: readonly Crumb[] } | undefined;
  /** Running, done, the bills or the returns, owned by the app so it survives a trip to another page. */
  readonly filter: BelanjaTab;
  readonly onFilterChange: (filter: BelanjaTab) => void;
}

export function OrdersPage({ filter, onFilterChange, place }: OrdersPageProps): React.JSX.Element {
  const [pages, setPages] = useState(1);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [task, setTask] = useState<'none' | 'new' | 'newBill' | 'newReturn' | 'suppliers'>('none');
  const [billFilter, setBillFilter] = useState<BillListFilter>('unpaid');
  // The day the list was read on: overdue counts from its start.
  const today = dayStart(Date.now());
  const runtime = usePurchasingRuntime();
  const readsBills = opensBills(runtime);
  const bills = readsBills && filter === 'bills';
  const returns = filter === 'returns';
  const sendsReturns = runtime.hasPermission(INVENTORY_PERMISSION.returnParts);
  const { note: notice, say: setNotice } = useDoneNote<PurchasingKey>((key) => tp(key));
  const tableRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const testId = 'purchasing.desk';

  const query = usePurchasingQuery(
    async (rt) => {
      return {
        filter,
        ...(await loadOrderPages(rt, filter === 'done' ? 'done' : 'open', pages, PAGE)),
      };
    },
    `desk.orders:${filter}:${String(pages)}:${String(reloadNonce)}`,
  );
  const billQuery = usePurchasingQuery(
    async (rt) => {
      if (!bills) return { rows: [] as readonly BillRow[], hasMore: false };
      return loadBillPages(rt, billFilter, today, pages, PAGE);
    },
    `desk.bills:${String(bills)}:${billFilter}:${String(today)}:${String(pages)}:${String(reloadNonce)}`,
  );
  const loadedBills = billQuery.status === 'ready' ? billQuery.data : null;
  const returnQuery = usePurchasingQuery(
    async (rt) => {
      if (!returns) return { rows: [] as readonly ReturnRow[], hasMore: false };
      return loadReturnPages(rt, pages, PAGE);
    },
    `desk.returns:${String(returns)}:${String(pages)}:${String(reloadNonce)}`,
  );
  const loadedReturns = returnQuery.status === 'ready' ? returnQuery.data : null;
  const loaded = query.status === 'ready' ? query.data : null;
  // Offline with the orders not on this PC: nothing to add to or pick from.
  const notHere = query.status === 'error' && query.code === 'NOT_ON_DEVICE';
  const stale = loaded !== null && loaded.filter !== filter;

  const closePane = (): void => {
    setSelectedId(null);
    setNotice(null);
    tableRef.current?.focus();
  };
  const open = (orderId: string): void => {
    setNotice(null);
    setSelectedId(orderId);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (overlayOpen()) return;
      if (event.key === 'F2') {
        event.preventDefault();
        if (!notHere) {
          if (returns) {
            if (sendsReturns) setTask('newReturn');
          } else setTask(bills ? 'newBill' : 'new');
        }
      } else if (event.key === 'Escape' && selectedId !== null && !typingInField(event.target)) {
        closePane();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [selectedId, notHere, bills, returns, sendsReturns]);

  const columns = useMemo(orderColumns, []);
  const columnsOfBills = useMemo(() => billColumns(today), [today]);
  const columnsOfReturns = useMemo(returnColumns, []);
  const empty =
    query.status === 'unauthorized' || query.status === 'error' ? (
      <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
        {() => null}
      </QueryPanel>
    ) : bills ? (
      <StatePanel icon={ShoppingCart} title={tp(BILL_FILTER_EMPTY[billFilter])} />
    ) : returns ? (
      <StatePanel icon={ShoppingCart} title={tp('purchasing.return.emptyAll')} />
    ) : filter === 'done' ? (
      <StatePanel icon={ShoppingCart} title={tp('purchasing.list.emptyDone')} />
    ) : (
      <StatePanel
        icon={ShoppingCart}
        title={tp('purchasing.list.emptyOpen')}
        hint={tp('purchasing.desk.emptyHint')}
        action={
          <Button
            label={tp('purchasing.list.new')}
            variant="primary"
            icon={Plus}
            onClick={() => setTask('new')}
          />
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
            <Button
              label={tp('purchasing.supplier.listTitle')}
              icon={Store}
              onClick={() => setTask('suppliers')}
              disabled={notHere}
              data-testid={`${testId}.openSuppliers`}
            />
            {returns ? (
              sendsReturns ? (
                <Button
                  label={tp('purchasing.return.new')}
                  variant={selectedId === null ? 'primary' : 'secondary'}
                  icon={Plus}
                  shortcut="F2"
                  onClick={() => setTask('newReturn')}
                  disabled={notHere}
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
            ) : (
              <Button
                label={tp('purchasing.list.new')}
                variant={selectedId === null ? 'primary' : 'secondary'}
                icon={Plus}
                shortcut="F2"
                onClick={() => setTask('new')}
                disabled={notHere}
                data-testid={`${testId}.new`}
              />
            )}
          </>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col @container">
        <div
          className={
            selectedId === null
              ? 'relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]'
              : 'relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] @[960px]:grid-cols-[minmax(0,1fr)_clamp(400px,38%,560px)]'
          }
        >
          <div className="flex min-h-0 min-w-0 flex-col">
            <div className="px-6">
              <Tabs<BelanjaTab>
                items={[
                  ...ORDER_FILTERS.map((value) => ({
                    value,
                    label: tp(value === 'open' ? 'purchasing.list.open' : 'purchasing.list.done'),
                  })),
                  ...(readsBills
                    ? [{ value: 'bills' as const, label: tp('purchasing.bill.tab') }]
                    : []),
                  { value: 'returns' as const, label: tp('purchasing.view.returns') },
                ]}
                value={bills ? 'bills' : filter === 'bills' ? 'open' : filter}
                onChange={(next) => {
                  setPages(1);
                  setSelectedId(null);
                  onFilterChange(next);
                }}
                label={tp('purchasing.list.title')}
                testId={`${testId}.views`}
              />
            </div>
            {bills ? (
              <div
                role="group"
                aria-label={tp('purchasing.bill.tab')}
                className="flex flex-wrap gap-2 px-6 pb-2 pt-3"
              >
                {BILL_LIST_FILTERS.map((value) => (
                  <ToggleChip
                    key={value}
                    label={tp(BILL_FILTER_LABEL[value])}
                    selected={billFilter === value}
                    onToggle={() => {
                      setPages(1);
                      setBillFilter(value);
                    }}
                    testId={`${testId}.billFilter.${value}`}
                  />
                ))}
              </div>
            ) : null}
            {returns ? (
              <DataTable
                rows={loadedReturns?.rows ?? []}
                columns={columnsOfReturns}
                getRowId={(row) => row.id}
                selectedId={selectedId}
                onSelect={(row) => open(row.id)}
                onActivate={() => paneRef.current?.querySelector<HTMLElement>('section')?.focus()}
                bodyRef={tableRef}
                sortable={false}
                scrollKey="returns"
                onEndReached={() => {
                  if (loadedReturns?.hasMore === true) setPages((n) => n + 1);
                }}
                loading={returnQuery.status === 'loading'}
                empty={
                  returnQuery.status === 'unauthorized' || returnQuery.status === 'error' ? (
                    <QueryPanel query={returnQuery} onRetry={() => setReloadNonce((n) => n + 1)}>
                      {() => null}
                    </QueryPanel>
                  ) : (
                    empty
                  )
                }
                label={tp('purchasing.view.returns')}
                testId={`${testId}.returns`}
              />
            ) : bills ? (
              <DataTable
                rows={loadedBills?.rows ?? []}
                columns={columnsOfBills}
                getRowId={(row) => row.id}
                selectedId={selectedId}
                onSelect={(row) => open(row.id)}
                onActivate={() => paneRef.current?.querySelector<HTMLElement>('section')?.focus()}
                bodyRef={tableRef}
                sortable={false}
                scrollKey={`bills:${billFilter}`}
                onEndReached={() => {
                  if (loadedBills?.hasMore === true) setPages((n) => n + 1);
                }}
                loading={billQuery.status === 'loading'}
                empty={
                  billQuery.status === 'unauthorized' || billQuery.status === 'error' ? (
                    <QueryPanel query={billQuery} onRetry={() => setReloadNonce((n) => n + 1)}>
                      {() => null}
                    </QueryPanel>
                  ) : (
                    empty
                  )
                }
                label={tp('purchasing.bill.tab')}
                testId={`${testId}.bills`}
              />
            ) : (
              <DataTable
                rows={stale ? [] : (loaded?.rows ?? [])}
                columns={columns}
                getRowId={(row) => row.id}
                selectedId={selectedId}
                onSelect={(row) => open(row.id)}
                onActivate={() => paneRef.current?.querySelector<HTMLElement>('section')?.focus()}
                bodyRef={tableRef}
                // Pages load as the table scrolls, so the headers do not sort what is loaded so far.
                sortable={false}
                scrollKey={filter}
                onEndReached={() => {
                  if (loaded?.hasMore === true && !stale) setPages((n) => n + 1);
                }}
                loading={query.status === 'loading'}
                empty={empty}
                label={tp('purchasing.list.title')}
                testId={`${testId}.table`}
              />
            )}
          </div>
          {selectedId === null ? null : (
            <div
              ref={paneRef}
              className="absolute inset-y-0 right-0 z-10 flex w-[min(440px,100%)] animate-pane-in flex-col shadow-2xl @[960px]:static @[960px]:w-auto @[960px]:shadow-none"
            >
              {returns ? (
                <ReturnPane
                  key={selectedId}
                  returnId={selectedId}
                  onClose={closePane}
                  notice={notice}
                  onClearNotice={() => setNotice(null)}
                />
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
                    setPages(1);
                    setNotice(null);
                    onFilterChange('bills');
                    setSelectedId(billId);
                  }}
                  notice={notice}
                  onClearNotice={() => setNotice(null)}
                />
              )}
            </div>
          )}
        </div>
      </div>
      {task === 'new' ? (
        <OrderDialog
          onClose={() => setTask('none')}
          onDone={(orderId, placed) => {
            setTask('none');
            // A new order is a running one: show it there, open beside the list.
            onFilterChange('open');
            setSelectedId(orderId);
            setNotice(placed ? 'purchasing.done.placed' : 'purchasing.done.drafted');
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
        />
      ) : task === 'newReturn' ? (
        <ReturnDialog
          onClose={() => setTask('none')}
          onDone={(returnId) => {
            setTask('none');
            setSelectedId(returnId);
            setNotice('purchasing.return.done.sent');
          }}
        />
      ) : task === 'suppliers' ? (
        <SuppliersDialog onClose={() => setTask('none')} />
      ) : null}
    </div>
  );
}

type Column = ColumnDef<OrderRow, unknown>;

function orderColumns(): Column[] {
  return [
    {
      id: 'supplier',
      accessorFn: (row) => row.supplierName,
      header: tp('purchasing.desk.col.supplier'),
      meta: { track: 'minmax(220px, 3fr)' },
      cell: ({ row: { original: row } }) => (
        <OverflowText text={row.supplierName} className="text-body font-semibold text-text" />
      ),
    },
    {
      id: 'order',
      accessorFn: (row) => row.orderNumber,
      header: tp('purchasing.desk.col.order'),
      meta: { track: 'minmax(150px, 1fr)', fold: 1 },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col">
          <span className="tabular whitespace-nowrap text-body text-text">{row.orderNumber}</span>
          <span className="tabular text-small text-text-muted">
            {formatDate(row.orderedAt ?? row.createdAt)}
          </span>
        </span>
      ),
    },
    {
      id: 'parts',
      accessorFn: (row) => row.lineCount,
      header: tp('purchasing.desk.col.parts'),
      meta: { track: 'minmax(180px, 2fr)', fold: 2 },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col">
          <span className="tabular whitespace-nowrap text-body text-text">
            {tp('purchasing.list.parts', { count: row.lineCount })}
          </span>
          {row.receivedQty > 0 ? (
            <span className="tabular whitespace-nowrap text-small text-text-muted">
              {tp('purchasing.list.progress', {
                received: row.receivedQty,
                ordered: row.orderedQty,
              })}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'stage',
      accessorFn: (row) => row.stage,
      header: tp('purchasing.desk.col.stage'),
      meta: { track: 'minmax(170px, auto)' },
      cell: ({ row: { original: row } }) => {
        const chip = STAGE_CHIP[row.stage];
        return (
          <span data-testid={`purchasing.desk.table.stage.${row.id}`}>
            <Chip
              label={tp(`purchasing.stage.${row.stage}`)}
              icon={STAGE_ICON[chip.icon]}
              tone={chip.tone}
            />
          </span>
        );
      },
    },
  ];
}
