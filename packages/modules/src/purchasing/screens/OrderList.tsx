/**
 * OrderList — Belanja's list: this store's orders to suppliers, the ones still running (drafts, and
 * orders waiting on parts) or the ones done, the suppliers' bills, the returns, and the suppliers.
 * Each order row says who it is from, how far it has arrived and its stage.
 */
import {
  formatDay,
  formatMoney,
  formatPhone,
  keepNumbersWhole,
  t,
  translateErrorCode,
} from '@bolusi/i18n';
import {
  Amount,
  AppShell,
  Button,
  List,
  type ListState,
  RowDivider,
  SegmentedControl,
  TextButton,
  space,
} from '@bolusi/ui';
import { Fragment, memo, useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { pickedDayBounds, widestPreset } from '../../screen-kit/days.js';
import { notHere } from '../../screen-kit/live.js';
import {
  dayFilterGroup,
  ListFilterStep,
  ListSearchBar,
  type ListNarrowing,
  type OnFilterStep,
  pickedCount,
  useFilterStep,
} from '../../screen-kit/screens/list-tools.js';
import { listDownload } from '../../screen-kit/sheet.js';
import { billSheet, orderSheet, returnSheet } from '../sheets.js';
import type { PlaceHeader, ScreenChrome } from '../../screen-kit/screens/views.js';
import { RecordRow } from '../../screen-kit/screens/record-row.js';
import {
  buysParts,
  opensBills,
  orderStagesOf,
  sendsReturns,
  type OrderStage,
} from '../constants.js';
import { tp } from '../i18n.js';
import { orderChip } from '../order-form.js';
import type { OrderRow, SupplierRow } from '../queries.js';
import { notaText, supplierBillText, type BelanjaTab } from '../bills/bill-form.js';
import type { BillListFilter, BillRow } from '../bills/queries.js';
import { dayStart } from '../../money/kas.js';
import {
  BILL_FILTER_EMPTY,
  BILL_VIEW_LABEL,
  BILL_VIEW_SHORT,
  type BelanjaView,
  BILL_LIST_FILTERS,
  billChipIn,
  billRowLines,
} from '../payments/pay-form.js';
import { wholeParts } from '../../shared/whole-parts.js';
import type { ReturnRow } from '../returns/queries.js';
import { ClaimsSection } from './ClaimScreens.js';
import { returnChip, returnProgress, returnWhen } from '../returns/return-form.js';
import { useConsignmentDebts } from '../consignment-page.js';
import { gudangStandingText, useGudangAccounts } from '../gudang/account.js';
import type { GudangAccountRow } from '../gudang/queries.js';
import type { GudangChoice } from '../runtime.js';
import {
  FIND_ALL,
  type ListFind,
  loadBillPages,
  loadOrderPages,
  loadReturnPages,
  usePurchasingQuery,
  usePurchasingRuntime,
} from '../runtime.js';

const PAGE = 50;

export interface OrderListProps {
  readonly chrome: ScreenChrome;
  readonly filter: BelanjaTab;
  readonly onFilter: (filter: BelanjaTab) => void;
  /** Which bills Tagihan lists, owned by the surface so it survives opening one. */
  readonly billFilter: BillListFilter;
  readonly onBillFilter: (filter: BillListFilter) => void;
  /** The Barang place's title and the switch to its other sections. */
  readonly place: PlaceHeader;
  readonly onOpenOrder: (orderId: string) => void;
  readonly onNewOrder: () => void;
  /** "Buat pesanan dari Perlu dipesan": order drafts from the parts running low. */
  readonly onRestock?: (() => void) | undefined;
  /** The words typed and choices picked, kept while a record opened from here is on screen. */
  readonly narrowing: ListNarrowing;
  readonly onOpenBill: (billId: string) => void;
  readonly onNewBill: () => void;
  /** Open what the store owes a Gudang (Bayar ke Gudang), shown above the bills. */
  readonly onOpenGudang?: ((gudang: GudangChoice) => void) | undefined;
  /** A supplier from the Supplier view, opened on their page. */
  readonly onOpenSupplier: (supplierId: string) => void;
  readonly onAddSupplier: () => void;
  readonly onOpenReturn: (returnId: string) => void;
  readonly onNewReturn: () => void;
  /** Opens one supplier's parts ready to claim ("Siap diklaim"). */
  readonly onOpenClaims: (groupKey: string) => void;
  /** Opens every supplier with parts ready to claim. */
  readonly onOpenAllClaims: () => void;
  /**
   * The order open beside the list on a wide screen: its row is marked, and a new order steps back
   * to an outlined button so the open order's next step is the one filled action on screen.
   */
  readonly selectedId?: string | null | undefined;
  /** Told while the filter step is open, so back closes it and the place hides its tabs. */
  readonly onFilterStep?: OnFilterStep | undefined;
  readonly testID?: string | undefined;
}

export function OrderList({
  chrome,
  filter,
  onFilter,
  billFilter,
  onBillFilter,
  place,
  onOpenOrder,
  onNewOrder,
  onRestock,
  onOpenBill,
  onNewBill,
  onOpenGudang,
  onOpenSupplier,
  onAddSupplier,
  onOpenReturn,
  onNewReturn,
  onOpenClaims,
  onOpenAllClaims,
  selectedId = null,
  onFilterStep,
  narrowing,
  testID = 'purchasing.orders',
}: OrderListProps): React.JSX.Element {
  const runtime = usePurchasingRuntime();
  const bills = opensBills(runtime) && filter === 'bills';
  const returns = filter === 'returns';
  // Someone who only counts deliveries in neither orders nor keeps suppliers.
  const buys = buysParts(runtime);
  const keepsSuppliers = buys && filter === 'suppliers';
  const [archived, setArchived] = useState(false);
  const gudangs = useGudangAccounts();
  const debts = useConsignmentDebts();
  const [pages, setPages] = useState(1);
  // One search, one choice of suppliers and of days across the views: switching view keeps what is looked for.
  const { text, setText, picked, setPicked } = narrowing;
  const { open: filtering, show: showFilter, close: closeFilter } = useFilterStep(onFilterStep);
  // The day the list was read on: overdue counts from its start.
  const today = dayStart(Date.now());
  const made = pickedDayBounds(picked.made, today);
  const find: ListFind = {
    text: text.trim(),
    supplierIds: picked.suppliers ?? [],
    stages: (picked.stages ?? []) as readonly OrderStage[],
    from: made.from ?? null,
    before: made.before ?? null,
  };
  const findKey = JSON.stringify(find);
  const suppliers = usePurchasingQuery(
    async (rt) => (await rt.query('listSuppliers', { text: '', includeArchived: false })).rows,
    'suppliers',
  );
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = usePurchasingQuery(
    async (rt): Promise<{ readonly rows: readonly ListedRow[]; readonly hasMore: boolean }> => {
      if (keepsSuppliers) {
        const page = await rt.query('listSuppliers', {
          text: find.text,
          includeArchived: archived,
        });
        return {
          rows: page.rows
            .filter((row) => row.archived === archived)
            .map((row) => ({ kind: 'supplier' as const, row })),
          hasMore: false,
        };
      }
      if (bills) {
        const page = await loadBillPages(rt, billFilter, today, pages, PAGE, find);
        return {
          rows: page.rows.map((row) => ({ kind: 'bill' as const, row })),
          hasMore: page.hasMore,
        };
      }
      if (returns) {
        const page = await loadReturnPages(rt, pages, PAGE, find);
        return {
          rows: page.rows.map((row) => ({ kind: 'return' as const, row })),
          hasMore: page.hasMore,
        };
      }
      const page = await loadOrderPages(rt, filter === 'done' ? 'done' : 'open', pages, PAGE, find);
      return {
        rows: page.rows.map((row) => ({ kind: 'order' as const, row })),
        hasMore: page.hasMore,
      };
    },
    `orders:${filter}:${String(bills)}:${String(keepsSuppliers && archived)}:${billFilter}:${String(today)}:${String(pages)}:${findKey}:${String(reloadNonce)}`,
  );

  const searching = findKey !== JSON.stringify(FIND_ALL);
  // "Unduh Excel": every row of the view open, as searched and filtered.
  const download = keepsSuppliers
    ? null
    : bills
      ? listDownload(
          billSheet(`${tp('purchasing.bill.tab')} - ${tp(BILL_VIEW_SHORT[billFilter])}`, today),
          async () => (await loadBillPages(runtime, billFilter, today, Infinity, 100, find)).rows,
        )
      : returns
        ? listDownload(
            returnSheet(tp('purchasing.view.returns')),
            async () => (await loadReturnPages(runtime, Infinity, 100, find)).rows,
          )
        : listDownload(
            orderSheet(
              `${tp('purchasing.list.title')} - ${tp(filter === 'done' ? 'purchasing.list.done' : 'purchasing.list.open')}`,
            ),
            async () =>
              (
                await loadOrderPages(
                  runtime,
                  filter === 'done' ? 'done' : 'open',
                  Infinity,
                  100,
                  find,
                )
              ).rows,
          );
  const listState = useMemo((): ListState<ListedRow> => {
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
            onRetry: () => setReloadNonce((n) => n + 1),
          },
        };
      case 'ready':
        return query.data.rows.length === 0
          ? {
              kind: 'empty',
              empty: {
                title: searching
                  ? t('core.status.noMatches')
                  : tp(
                      keepsSuppliers
                        ? archived
                          ? 'purchasing.supplier.noArchived'
                          : 'purchasing.supplier.empty'
                        : bills
                          ? BILL_FILTER_EMPTY[billFilter]
                          : returns
                            ? 'purchasing.return.emptyAll'
                            : filter === 'done'
                              ? 'purchasing.list.emptyDone'
                              : 'purchasing.list.emptyOpen',
                    ),
              },
            }
          : { kind: 'ready', items: query.data.rows };
    }
  }, [
    query,
    filter,
    bills,
    returns,
    keepsSuppliers,
    archived,
    billFilter,
    searching,
    place.onOpenSyncStatus,
  ]);

  const openRef = useRef(onOpenOrder);
  openRef.current = onOpenOrder;
  const open = useCallback((id: string) => openRef.current(id), []);
  const openBillRef = useRef(onOpenBill);
  openBillRef.current = onOpenBill;
  const openBill = useCallback((id: string) => openBillRef.current(id), []);
  const openReturnRef = useRef(onOpenReturn);
  openReturnRef.current = onOpenReturn;
  const openReturn = useCallback((id: string) => openReturnRef.current(id), []);
  const openSupplierRef = useRef(onOpenSupplier);
  openSupplierRef.current = onOpenSupplier;
  const openSupplier = useCallback((id: string) => openSupplierRef.current(id), []);
  const renderRow = useCallback(
    (listed: ListedRow) =>
      listed.kind === 'order' ? (
        <OrderListRow
          row={listed.row}
          selected={listed.row.id === selectedId}
          onOpen={open}
          testID={`${testID}.row.${listed.row.id}`}
        />
      ) : listed.kind === 'supplier' ? (
        <SupplierListRow
          row={listed.row}
          selected={listed.row.id === selectedId}
          onOpen={openSupplier}
          testID={`${testID}.supplier.${listed.row.id}`}
        />
      ) : listed.kind === 'return' ? (
        <ReturnListRow
          row={listed.row}
          selected={listed.row.id === selectedId}
          onOpen={openReturn}
          testID={`${testID}.return.${listed.row.id}`}
        />
      ) : (
        <BillListRow
          row={listed.row}
          view={billFilter}
          selected={listed.row.id === selectedId}
          today={today}
          onOpen={openBill}
          testID={`${testID}.bill.${listed.row.id}`}
        />
      ),
    [billFilter, open, openBill, openReturn, openSupplier, selectedId, testID, today],
  );
  const pick = (next: BelanjaTab): void => {
    setPages(1);
    // A stage the other view cannot hold is dropped, so no hidden filter empties it.
    setPicked({ ...picked, stages: [] });
    onFilter(next);
  };

  if (filtering) {
    return (
      <ListFilterStep
        chrome={chrome}
        groups={[
          {
            key: 'suppliers',
            label: tp('purchasing.supplier.listTitle'),
            options:
              suppliers.status === 'ready'
                ? suppliers.data.map((supplier) => ({ value: supplier.id, label: supplier.name }))
                : [],
          },
          ...(bills || returns
            ? []
            : [
                {
                  key: 'stages',
                  label: tp('purchasing.desk.filter.stage'),
                  options: orderStagesOf(filter === 'done' ? 'done' : 'open').map((stage) => ({
                    value: stage,
                    label: tp(`purchasing.stage.${stage}`),
                  })),
                },
              ]),
          dayFilterGroup(
            'made',
            tp(
              bills
                ? 'purchasing.desk.filter.billed'
                : returns
                  ? 'purchasing.desk.filter.sent'
                  : 'purchasing.desk.filter.ordered',
            ),
          ),
        ]}
        picked={picked}
        onApply={(next) => {
          const days = widestPreset(next.made ?? []);
          setPicked({ ...next, made: days === null ? [] : [days] });
          setPages(1);
          closeFilter();
        }}
        onCancel={() => closeFilter()}
        testID={`${testID}.filterStep`}
      />
    );
  }

  return (
    <AppShell
      title={place.title}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        // With the orders not on this device, a new one could not pick a supplier either.
        notHere(query) ? undefined : keepsSuppliers ? (
          <Button
            label={tp('purchasing.supplier.add')}
            variant={selectedId === null ? 'primary' : 'secondary'}
            onPress={onAddSupplier}
            testID={`${testID}.addSupplier`}
          />
        ) : returns ? (
          sendsReturns(runtime) ? (
            <Button
              label={tp('purchasing.return.new')}
              variant={selectedId === null ? 'primary' : 'secondary'}
              onPress={onNewReturn}
              testID={`${testID}.newReturn`}
            />
          ) : undefined
        ) : !bills && !buys ? undefined : (
          <Button
            label={tp(bills ? 'purchasing.bill.new' : 'purchasing.list.new')}
            variant={selectedId === null ? 'primary' : 'secondary'}
            onPress={bills ? onNewBill : onNewOrder}
            testID={bills ? `${testID}.newBill` : `${testID}.new`}
          />
        )
      }
      testID={testID}
    >
      {place.sections}
      <ListSearchBar
        value={text}
        onChangeText={(next) => {
          setText(next);
          setPages(1);
        }}
        placeholder={tp(
          keepsSuppliers ? 'purchasing.supplier.searchHint' : 'purchasing.desk.searchHint',
        )}
        shortPlaceholder={keepsSuppliers ? undefined : tp('purchasing.list.searchShort')}
        clearLabel={t('core.action.clearSearch')}
        actions={
          // The suppliers are what the filter picks from: nothing to narrow them by.
          keepsSuppliers
            ? []
            : [
                {
                  icon: 'filter',
                  label: t('core.list.filter'),
                  onPress: () => showFilter(),
                  badge: pickedCount(picked),
                  testID: `${testID}.filterOpen`,
                },
              ]
        }
        download={download}
        narrowed={searching}
        testID={testID}
      />
      {/* One row of views that scrolls sideways: the orders' two, the bills' three, the returns. */}
      <View style={styles.views}>
        <SegmentedControl<BelanjaView>
          options={[
            { value: 'open', label: tp('purchasing.list.open') },
            { value: 'done', label: tp('purchasing.list.done') },
            ...(opensBills(runtime)
              ? BILL_LIST_FILTERS.map((value) => ({
                  value,
                  label: tp(BILL_VIEW_LABEL[value]),
                }))
              : []),
            { value: 'returns', label: tp('purchasing.view.returns') },
            ...(buys
              ? [{ value: 'suppliers' as const, label: tp('purchasing.supplier.listTitle') }]
              : []),
          ]}
          value={
            bills
              ? billFilter
              : returns
                ? 'returns'
                : keepsSuppliers
                  ? 'suppliers'
                  : filter === 'done'
                    ? 'done'
                    : 'open'
          }
          onChange={(next) => {
            if (next === 'open' || next === 'done' || next === 'returns' || next === 'suppliers') {
              pick(next);
              return;
            }
            setPages(1);
            onBillFilter(next);
            if (!bills) pick('bills');
          }}
          size="compact"
          layout="scroll"
          bleed
          testID={`${testID}.filter`}
        />
      </View>
      {/* Order what runs low: a labelled line above the running orders, never a bare icon. */}
      {onRestock !== undefined && filter === 'open' && buys && !notHere(query) ? (
        <View style={styles.restock}>
          <TextButton
            label={tp('purchasing.restock.action')}
            onPress={onRestock}
            edge="start"
            testID={`${testID}.restock`}
          />
        </View>
      ) : null}
      {/* The archived suppliers are a line away, as the PC's Aktif and Diarsipkan. */}
      {keepsSuppliers ? (
        <View style={styles.restock}>
          <TextButton
            label={tp(
              archived ? 'purchasing.supplier.showActive' : 'purchasing.supplier.showArchived',
            )}
            onPress={() => setArchived((shown) => !shown)}
            edge="start"
            testID={`${testID}.archivedToggle`}
          />
        </View>
      ) : null}
      {/* What the store owes for Titip jual or to its Gudang has no bill and sits above the suppliers' bills, in every bills view. */}
      {bills && !searching
        ? debts.map((debt) => (
            <Fragment key={debt.supplierId}>
              <RecordRow
                title={tp('purchasing.consignment.debt', { supplier: debt.supplierName })}
                trailing={<Amount value={debt.owed} />}
                spoken={tp('purchasing.consignment.openDebt', {
                  supplier: debt.supplierName,
                  amount: formatMoney(debt.owed),
                })}
                chip={null}
                details={null}
                meta={tp('purchasing.consignment.owed')}
                selected={false}
                onPress={() => onOpenSupplier(debt.supplierId)}
                testID={`${testID}.titip.${debt.supplierId}`}
              />
              <RowDivider edgeToEdge />
            </Fragment>
          ))
        : null}
      {bills && !searching
        ? gudangs.map(({ gudang, account }) => (
            <Fragment key={gudang.id}>
              <GudangRow
                gudang={gudang}
                account={account}
                onOpen={() => onOpenGudang?.(gudang)}
                testID={`${testID}.gudang.${gudang.id}`}
              />
              <RowDivider edgeToEdge />
            </Fragment>
          ))
        : null}
      <List
        key={
          bills
            ? `bills:${billFilter}`
            : keepsSuppliers
              ? `suppliers:${String(archived)}`
              : returns
                ? 'returns'
                : filter
        }
        state={listState}
        keyExtractor={(listed) => listed.row.id}
        onEndReached={
          query.status === 'ready' && query.data.hasMore ? () => setPages((n) => n + 1) : undefined
        }
        renderRow={renderRow}
        edgeToEdge
        // What can still be claimed from a supplier scrolls with the returns already sent, above them.
        header={
          returns && buys && !searching && !notHere(query) ? (
            <ClaimsSection
              onOpen={onOpenClaims}
              onOpenAll={onOpenAllClaims}
              selectedKey={selectedId}
              testID={`${testID}.claims`}
            />
          ) : null
        }
        testID={`${testID}.list`}
      />
    </AppShell>
  );
}

type ListedRow =
  | { readonly kind: 'order'; readonly row: OrderRow }
  | { readonly kind: 'supplier'; readonly row: SupplierRow }
  | { readonly kind: 'bill'; readonly row: BillRow }
  | { readonly kind: 'return'; readonly row: ReturnRow };

/** "4 dari 9 diterima" once anything has arrived; before that an order has no progress to show. */
function receivedText(row: OrderRow): string | null {
  if (row.stage === 'draft' || row.stage === 'ordered') return null;
  return tp('purchasing.list.progress', { received: row.receivedQty, ordered: row.orderedQty });
}

/** A supplier in the Supplier view: their name, with their WhatsApp number and note when kept. */
const SupplierListRow = memo(function SupplierListRow({
  row,
  selected,
  onOpen,
  testID,
}: {
  readonly row: SupplierRow;
  readonly selected: boolean;
  readonly onOpen: (supplierId: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <RecordRow
      title={row.name}
      chip={null}
      meta={wholeParts([
        row.phone === null ? null : keepNumbersWhole(formatPhone(row.phone)),
        row.note,
      ])}
      selected={selected}
      onPress={() => onOpen(row.id)}
      testID={testID}
    />
  );
});

interface OrderListRowProps {
  readonly row: OrderRow;
  /** On a supplier's own page: what the record holds leads, as the supplier is the page. */
  readonly bySupplier?: boolean | undefined;
  /** Open beside the list on a wide screen. */
  readonly selected: boolean;
  readonly onOpen: (orderId: string) => void;
  readonly testID: string;
}

export const OrderListRow = memo(function OrderListRow({
  row,
  bySupplier = false,
  selected,
  onOpen,
  testID,
}: OrderListRowProps): React.JSX.Element {
  const date = formatDay(row.orderedAt ?? row.createdAt, Date.now());
  const parts = tp('purchasing.list.parts', { count: row.lineCount });
  const received = receivedText(row);
  return (
    <RecordRow
      title={bySupplier ? parts : row.supplierName}
      chip={orderChip(row)}
      details={bySupplier ? null : parts}
      progress={
        received === null
          ? null
          : {
              done: row.receivedQty,
              total: row.orderedQty,
              unit: tp('purchasing.list.progressUnit'),
              label: received,
            }
      }
      meta={`${row.orderNumber} · ${date}`}
      selected={selected}
      onPress={() => onOpen(row.id)}
      testID={testID}
    />
  );
});

interface BillListRowProps {
  readonly row: BillRow;
  readonly bySupplier?: boolean | undefined;
  /** The view it is listed in: its chip is left out where the view already says it. */
  readonly view: BillListFilter;
  readonly selected: boolean;
  /** The start of today, which a due date has passed when it is before. */
  readonly today: number;
  readonly onOpen: (billId: string) => void;
  readonly testID: string;
}

/** A bill in the list: whose, its total, what is left to pay and by when, and its nota. */
export const BillListRow = memo(function BillListRow({
  row,
  bySupplier = false,
  view,
  selected,
  today,
  onOpen,
  testID,
}: BillListRowProps): React.JSX.Element {
  const voided = row.status === 'void';
  const chip = billChipIn(row, today, view);
  const { amount, spoken, details, meta } = billRowLines(row, notaText(row), today);
  const own = supplierBillText(row);
  return (
    <RecordRow
      title={bySupplier ? own.title : row.supplierName}
      trailing={
        <Amount value={amount} tone={voided ? 'struck' : row.balance === 0 ? 'muted' : 'text'} />
      }
      spoken={spoken}
      chip={chip === null ? null : { label: tp(chip.key), icon: chip.icon, tone: chip.tone }}
      details={details}
      meta={bySupplier ? own.meta : meta}
      selected={selected}
      onPress={() => onOpen(row.id)}
      testID={testID}
    />
  );
});

/** A Gudang's account above the bills: what is still owed it, and how that came about. */
function GudangRow({
  gudang,
  account,
  onOpen,
  testID,
}: {
  readonly gudang: GudangChoice;
  readonly account: GudangAccountRow;
  readonly onOpen: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <RecordRow
      title={gudang.name}
      trailing={
        <Amount value={Math.max(0, account.owed)} tone={account.owed > 0 ? 'text' : 'muted'} />
      }
      spoken={gudangStandingText(account)}
      chip={null}
      details={account.owed > 0 ? null : gudangStandingText(account)}
      meta={wholeParts([
        `${tp('purchasing.gudang.received')} ${formatMoney(account.received)}`,
        account.returned === 0
          ? null
          : `${tp('purchasing.gudang.returned')} ${formatMoney(account.returned)}`,
        `${tp('purchasing.gudang.paid')} ${formatMoney(account.paid)}`,
      ])}
      selected={false}
      onPress={onOpen}
      testID={testID}
    />
  );
}

interface ReturnListRowProps {
  readonly row: ReturnRow;
  readonly bySupplier?: boolean | undefined;
  readonly selected: boolean;
  readonly onOpen: (returnId: string) => void;
  readonly testID: string;
}

/** A return in the list: to whom, whether parts are still with the supplier, and when it went. */
export const ReturnListRow = memo(function ReturnListRow({
  row,
  bySupplier = false,
  selected,
  onOpen,
  testID,
}: ReturnListRowProps): React.JSX.Element {
  const chip = returnChip(row);
  return (
    <RecordRow
      title={bySupplier ? returnProgress(row) : row.supplierName}
      chip={{ label: tp(chip.key), icon: chip.icon, tone: chip.tone }}
      details={bySupplier ? null : returnProgress(row)}
      meta={wholeParts([row.returnNumber, returnWhen(row)])}
      selected={selected}
      onPress={() => onOpen(row.id)}
      testID={testID}
    />
  );
});

const styles = StyleSheet.create({
  restock: { alignItems: 'flex-start', marginBottom: space.xs },
  // The filters across the width, the suppliers' list under them at the start.
  views: { marginTop: space.sm, marginBottom: space.sm },
});
