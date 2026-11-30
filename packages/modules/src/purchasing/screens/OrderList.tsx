/**
 * OrderList — this store's orders to suppliers: the ones still running (drafts, and orders waiting
 * on parts) or the ones done. Each row says who it is from, how far it has arrived and its stage.
 */
import { formatDate, t, translateErrorCode } from '@bolusi/i18n';
import {
  Amount,
  AppShell,
  BottomActions,
  Button,
  Chip,
  color,
  List,
  type ListState,
  SegmentedControl,
  space,
  Text,
  touch,
  type,
  ValueText,
} from '@bolusi/ui';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  ListFilterStep,
  ListSearchBar,
  type OnFilterStep,
  pickedCount,
  useFilterStep,
} from '../../screen-kit/screens/list-tools.js';
import type { PlaceHeader, ScreenChrome } from '../../screen-kit/screens/views.js';
import { opensBills } from '../constants.js';
import { tp } from '../i18n.js';
import { STAGE_CHIP } from '../order-form.js';
import type { OrderRow } from '../queries.js';
import { notaText, type BelanjaTab } from '../bills/bill-form.js';
import type { BillListFilter, BillRow } from '../bills/queries.js';
import { dayStart } from '../../money/kas.js';
import {
  BILL_FILTER_EMPTY,
  BILL_VIEW_LABEL,
  type BelanjaView,
  BILL_LIST_FILTERS,
  billChipIn,
  billRowLines,
  wholeParts,
} from '../payments/pay-form.js';
import type { ReturnRow } from '../returns/queries.js';
import { returnChip, returnProgress } from '../returns/return-form.js';
import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import {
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
  readonly onOpenBill: (billId: string) => void;
  readonly onNewBill: () => void;
  readonly onOpenSuppliers: () => void;
  readonly onOpenReturn: (returnId: string) => void;
  readonly onNewReturn: () => void;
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
  onOpenBill,
  onNewBill,
  onOpenSuppliers,
  onOpenReturn,
  onNewReturn,
  selectedId = null,
  onFilterStep,
  testID = 'purchasing.orders',
}: OrderListProps): React.JSX.Element {
  const runtime = usePurchasingRuntime();
  const bills = opensBills(runtime) && filter === 'bills';
  const returns = filter === 'returns';
  const [pages, setPages] = useState(1);
  // One search and one choice of suppliers across the views: switching view keeps what is looked for.
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<Readonly<Record<string, readonly string[]>>>({});
  const { open: filtering, show: showFilter, close: closeFilter } = useFilterStep(onFilterStep);
  const find: ListFind = { text: text.trim(), supplierIds: picked.suppliers ?? [] };
  const findKey = `${find.text}:${find.supplierIds.join(',')}`;
  const suppliers = usePurchasingQuery(
    async (rt) => (await rt.query('listSuppliers', { text: '', includeArchived: false })).rows,
    'suppliers',
  );
  const [reloadNonce, setReloadNonce] = useState(0);
  // The day the list was read on: overdue counts from its start.
  const today = dayStart(Date.now());
  const query = usePurchasingQuery(
    async (rt): Promise<{ readonly rows: readonly ListedRow[]; readonly hasMore: boolean }> => {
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
    `orders:${filter}:${String(bills)}:${billFilter}:${String(today)}:${String(pages)}:${findKey}:${String(reloadNonce)}`,
  );

  const searching = findKey !== ':';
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
                      bills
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
  }, [query, filter, bills, returns, billFilter, searching, place.onOpenSyncStatus]);

  const openRef = useRef(onOpenOrder);
  openRef.current = onOpenOrder;
  const open = useCallback((id: string) => openRef.current(id), []);
  const openBillRef = useRef(onOpenBill);
  openBillRef.current = onOpenBill;
  const openBill = useCallback((id: string) => openBillRef.current(id), []);
  const openReturnRef = useRef(onOpenReturn);
  openReturnRef.current = onOpenReturn;
  const openReturn = useCallback((id: string) => openReturnRef.current(id), []);
  const renderRow = useCallback(
    (listed: ListedRow) =>
      listed.kind === 'order' ? (
        <OrderListRow
          row={listed.row}
          selected={listed.row.id === selectedId}
          onOpen={open}
          testID={`${testID}.row.${listed.row.id}`}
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
    [billFilter, open, openBill, openReturn, selectedId, testID, today],
  );
  const pick = (next: BelanjaTab): void => {
    setPages(1);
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
        ]}
        picked={picked}
        onApply={(next) => {
          setPicked(next);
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
        // Offline with the orders not on this device, a new one could not pick a supplier either.
        query.status === 'error' && query.code === 'NOT_ON_DEVICE' ? undefined : returns ? (
          runtime.hasPermission(INVENTORY_PERMISSION.returnParts) ? (
            <Button
              label={tp('purchasing.return.new')}
              variant={selectedId === null ? 'primary' : 'secondary'}
              onPress={onNewReturn}
              testID={`${testID}.newReturn`}
            />
          ) : undefined
        ) : (
          // The suppliers' list beside the new order: no row of the list spent on it.
          <BottomActions
            primary={
              <Button
                label={tp(bills ? 'purchasing.bill.new' : 'purchasing.list.new')}
                variant={selectedId === null ? 'primary' : 'secondary'}
                onPress={bills ? onNewBill : onNewOrder}
                testID={bills ? `${testID}.newBill` : `${testID}.new`}
              />
            }
            more={
              bills ? null : (
                <Button
                  label={tp('purchasing.supplier.listTitle')}
                  variant="secondary"
                  onPress={onOpenSuppliers}
                  testID={`${testID}.suppliers`}
                />
              )
            }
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
        placeholder={tp('purchasing.list.searchShort')}
        clearLabel={t('core.action.clearSearch')}
        actions={[
          {
            icon: 'filter',
            label: t('core.list.filter'),
            onPress: () => showFilter(),
            badge: pickedCount(picked),
            testID: `${testID}.filterOpen`,
          },
        ]}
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
          ]}
          value={bills ? billFilter : returns ? 'returns' : filter === 'done' ? 'done' : 'open'}
          onChange={(next) => {
            if (next === 'open' || next === 'done' || next === 'returns') {
              pick(next);
              return;
            }
            setPages(1);
            onBillFilter(next);
            if (!bills) onFilter('bills');
          }}
          size="compact"
          layout="scroll"
          bleed
          testID={`${testID}.filter`}
        />
      </View>
      <List
        key={bills ? `bills:${billFilter}` : returns ? 'returns' : filter}
        state={listState}
        keyExtractor={(listed) => listed.row.id}
        onEndReached={
          query.status === 'ready' && query.data.hasMore ? () => setPages((n) => n + 1) : undefined
        }
        renderRow={renderRow}
        edgeToEdge
        testID={`${testID}.list`}
      />
    </AppShell>
  );
}

type ListedRow =
  | { readonly kind: 'order'; readonly row: OrderRow }
  | { readonly kind: 'bill'; readonly row: BillRow }
  | { readonly kind: 'return'; readonly row: ReturnRow };

/** "Dipesan · 2 dari 5 diterima": how far an order has come, in one line. */
export function orderProgress(row: OrderRow): string {
  const parts = tp('purchasing.list.parts', { count: row.lineCount });
  if (row.stage === 'draft' || row.stage === 'ordered') return parts;
  return `${parts} · ${tp('purchasing.list.progress', { received: row.receivedQty, ordered: row.orderedQty })}`;
}

interface OrderListRowProps {
  readonly row: OrderRow;
  /** Open beside the list on a wide screen. */
  readonly selected: boolean;
  readonly onOpen: (orderId: string) => void;
  readonly testID: string;
}

const OrderListRow = memo(function OrderListRow({
  row,
  selected,
  onOpen,
  testID,
}: OrderListRowProps): React.JSX.Element {
  const stage = STAGE_CHIP[row.stage];
  const meta = `${row.orderNumber} · ${formatDate(row.orderedAt ?? row.createdAt)}`;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[
        row.supplierName,
        tp(`purchasing.stage.${row.stage}`),
        orderProgress(row),
        meta,
      ].join(', ')}
      accessibilityState={{ selected }}
      onPress={() => onOpen(row.id)}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? color.surfaceAlt : selected ? color.infoBg : color.surface },
      ]}
    >
      <View style={styles.rowTop}>
        <ValueText lines={2} style={styles.name}>
          {row.supplierName}
        </ValueText>
        <Chip label={tp(`purchasing.stage.${row.stage}`)} icon={stage.icon} tone={stage.tone} />
      </View>
      <Text style={styles.details}>{orderProgress(row)}</Text>
      <Text style={styles.meta}>{meta}</Text>
    </Pressable>
  );
});

interface BillListRowProps {
  readonly row: BillRow;
  /** The view it is listed in: its chip is left out where the view already says it. */
  readonly view: BillListFilter;
  readonly selected: boolean;
  /** The start of today, which a due date has passed when it is before. */
  readonly today: number;
  readonly onOpen: (billId: string) => void;
  readonly testID: string;
}

/** A bill in the list: whose, its total, what is left to pay and by when, and its nota. */
const BillListRow = memo(function BillListRow({
  row,
  view,
  selected,
  today,
  onOpen,
  testID,
}: BillListRowProps): React.JSX.Element {
  const voided = row.status === 'void';
  const chip = billChipIn(row, today, view);
  const { amount, spoken, meta } = billRowLines(row, notaText(row), today);
  // One layout for every bill: the supplier and what is left, where it stands, then its details.
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[row.supplierName, spoken, chip === null ? null : tp(chip.key), meta]
        .filter((part) => part !== null)
        .join(', ')}
      accessibilityState={{ selected }}
      onPress={() => onOpen(row.id)}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? color.surfaceAlt : selected ? color.infoBg : color.surface },
      ]}
    >
      <View style={styles.rowTop}>
        <ValueText lines={2} style={styles.name}>
          {row.supplierName}
        </ValueText>
        <Amount value={amount} tone={voided ? 'struck' : row.balance === 0 ? 'muted' : 'text'} />
      </View>
      {chip === null ? null : (
        <View style={styles.chipLine}>
          <Chip label={tp(chip.key)} icon={chip.icon} tone={chip.tone} />
        </View>
      )}
      <Text style={styles.meta}>{meta}</Text>
    </Pressable>
  );
});

interface ReturnListRowProps {
  readonly row: ReturnRow;
  readonly selected: boolean;
  readonly onOpen: (returnId: string) => void;
  readonly testID: string;
}

/** A return in the list: to whom, whether parts are still with the supplier, and when it went. */
const ReturnListRow = memo(function ReturnListRow({
  row,
  selected,
  onOpen,
  testID,
}: ReturnListRowProps): React.JSX.Element {
  const chip = returnChip(row);
  const meta = wholeParts([
    row.returnNumber,
    tp('purchasing.return.sent', { date: formatDate(row.sentAt) }),
  ]);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[row.supplierName, tp(chip.key), returnProgress(row), meta].join(', ')}
      accessibilityState={{ selected }}
      onPress={() => onOpen(row.id)}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? color.surfaceAlt : selected ? color.infoBg : color.surface },
      ]}
    >
      <ValueText lines={2} style={styles.name}>
        {row.supplierName}
      </ValueText>
      <View style={styles.chipLine}>
        <Chip label={tp(chip.key)} icon={chip.icon} tone={chip.tone} />
      </View>
      <Text style={styles.details}>{returnProgress(row)}</Text>
      <Text style={styles.meta}>{meta}</Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  chipLine: { flexDirection: 'row' },
  // The filters across the width, the suppliers' list under them at the start.
  views: { marginTop: space.sm, marginBottom: space.sm },
  row: {
    minHeight: touch.rowMin,
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.xs,
  },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  name: { ...type.bodyBold, color: color.text, flex: 1 },
  details: { ...type.bodySm, color: color.text },
  meta: { ...type.caption, color: color.textMuted },
});
