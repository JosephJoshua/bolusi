// Riwayat penjualan on the counter PC: the store's sales one day at a time in the shared table
// (search, sort, columns, paging, "Unduh Excel"). A sale picked in the table opens beside it with
// what was sold and how it was paid, and its receipt to print again or send.
import {
  formatDayInText,
  formatDayTime,
  formatMoney,
  formatSignedMoney,
  formatTime,
  keepCodeWhole,
  t,
} from '@bolusi/i18n';
import {
  Button,
  Chip,
  type ColumnDef,
  type Crumb,
  IconButton,
  OverflowText,
  PageHeader,
  SearchField,
  LIST_PANE,
  listPaneGrid,
  StatePanel,
} from '@bolusi/ui-web';
import {
  ArrowLeftRight,
  Ban,
  Banknote,
  Clock,
  Inbox,
  Printer,
  ReceiptText,
  Send,
  ShieldCheck,
  Undo2,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { useMoneyRuntime } from '../../money/runtime.js';
import { takesPayments } from '../customer-owed.js';
import { BonPayDialog } from './BonPayDialog.js';
import { ActionError, QueryPanel, useScanner } from '../../screen-kit/desktop/index.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import {
  useToastScope,
  type DocumentPrinter,
  type ReceiptPrinter,
} from '../../screen-kit/index.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import {
  changeView,
  everyRow,
  tableView,
  useTableView,
  viewRows,
} from '../../screen-kit/table-view.js';
import {
  SALE_ROWS,
  returnedLine,
  rowAmount,
  saleFlags,
  saleWhoLines,
  servedLines,
  firstDayOf,
  useDayOfSale,
  useSalesDay,
  type SaleToOpen,
  useSaleByNumber,
  useSalesSearch,
  type SaleFlag,
} from '../history.js';
import { tsales } from '../i18n.js';
import { roundingText } from '../cash-rounding.js';
import { paketsSaving } from '../paket.js';
import { hasAdjustments, paketLabel } from '../paket-copy.js';
import { rowTime, type DaySaleRow } from '../queries.js';
import type { PrinterKind } from '../paper-output.js';
import { useSaleReceipt } from '../receipt-actions.js';
import { receiptChange } from '../receipt.js';
import { usePaymentCancelAsks } from '../payment-cancel-ask.js';
import { useSaleCancel } from '../sale-cancel.js';
import { useSaleExchange, type ExchangeStart } from '../sale-exchange.js';
import { returnByLine, returnsTitle, saleAfterReturns, useSaleReturn } from '../sale-return.js';
import { CancelSaleDialog } from './CancelSaleDialog.js';
import { CancelStatus, PaymentCancelStatus, ReturnStatus } from './CancelStatus.js';
import { ReturnSaleDialog } from './ReturnSaleDialog.js';
import { ExchangeDialog } from './ExchangeDialog.js';
import { ClaimDialog } from './ClaimDialog.js';
import { useWarrantyClaim } from '../warranty-claim.js';
import { PaperOutcome, paperIcon, useSendPaper } from './ReceiptButtons.js';
import { MoreMenu, type MoreItem } from '../../screen-kit/desktop/more-menu.js';
import { PaneActions } from '../../screen-kit/desktop/pane-actions.js';
import { DayStepper } from '../../screen-kit/desktop/period-stepper.js';

const testId = 'sales.desk.history';
const SORTABLE = ['time', 'total'] as const;
const FLAG_ICON: Record<SaleFlag['kind'], typeof Ban> = {
  cancelled: Ban,
  bon: Clock,
  returned: Undo2,
};

/** The columns left beside an open sale. */
const BRIEF = new Set(['time', 'items', 'total']);

export interface SalesHistoryPageProps {
  readonly place: { readonly title: string; readonly trail: readonly Crumb[] };
  readonly now: () => number;
  /** This PC's receipt printer; null where it prints none. */
  readonly receiptPrinter?: ReceiptPrinter | null | undefined;
  /** The store's document printer, for a sale's invoice; null where it prints none. */
  readonly documentPrinter?: DocumentPrinter | null | undefined;
  /** Opens this PC's settings, where the receipt printer is picked. */
  readonly onOpenPrinterSettings?: ((printer: PrinterKind) => void) | undefined;
  /** A sale to show as the page opens (from a customer's page), on its own day. */
  readonly open?: SaleToOpen | undefined;
  /** Opens a sale's buyer in Pelanggan. */
  readonly onOpenCustomer?: ((customerId: string) => void) | undefined;
  /** "Tukar barang": Jual picks what replaces the pieces; absent where this PC does not sell. */
  readonly onExchange?: ((start: ExchangeStart) => void) | undefined;
}

export function SalesHistoryPage({
  place,
  now,
  receiptPrinter = null,
  documentPrinter = null,
  onOpenPrinterSettings,
  open,
  onOpenCustomer,
  onExchange,
}: SalesHistoryPageProps): React.JSX.Element {
  const [selected, setSelected] = useState<string | null>(open?.saleId ?? null);
  // A note about one sale goes once another is opened.
  useToastScope(selected);
  // The day shown; null for today, so a page left open overnight moves on with the clock.
  const [chosen, setChosen] = useState<number | null>(open === undefined ? null : firstDayOf(open));
  useDayOfSale(open, setChosen);
  const [view, setView] = useTableView('sales.history', () => tableView({}), {
    sortable: SORTABLE,
  });
  const synonyms = useShopSynonyms();
  const history = useSalesDay(now, chosen, (next) => {
    setSelected(null);
    // Another day's sales: the same search, from its first page.
    setView(changeView(view, {}));
    setChosen(next);
  });
  const search = useSalesSearch(history, view.text);
  // A receipt's barcode opens its sale, wherever on the page the cursor stands.
  const pageRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const openNumber = useSaleByNumber((saleId) => {
    setView(changeView(view, { text: '' }));
    setSelected(saleId);
  });
  useScanner({
    page: pageRef,
    search: searchRef,
    onScan: (code) => {
      setView(changeView(view, { text: code }));
      void openNumber(code);
    },
  });
  // A search has already picked its rows; the table only sorts and pages them.
  const searching = search.on;
  const listed = useMemo(() => (searching ? { ...view, text: '' } : view), [searching, view]);
  const shown = useMemo(
    () => viewRows(search.rows, listed, SALE_ROWS, synonyms),
    [search.rows, listed, synonyms],
  );
  const loaded = history.query.status === 'ready' ? history.query.data : null;
  const owed = history.owed;

  const columns = useMemo(
    (): ColumnDef<DaySaleRow, unknown>[] => [
      {
        id: 'time',
        accessorFn: rowTime,
        header: tsales('sales.history.col.time'),
        // A search lists other days too, each named.
        meta: { track: searching ? '132px' : '72px' },
        cell: ({ row: { original } }) => (
          <span className="tabular text-body text-text-muted">
            {searching ? formatDayTime(rowTime(original), now()) : formatTime(rowTime(original))}
          </span>
        ),
      },
      {
        id: 'number',
        header: tsales('sales.history.col.number'),
        enableSorting: false,
        meta: { track: '124px', fold: 2 },
        cell: ({ row: { original } }) => (
          <span className="tabular text-body text-text">{original.saleNumber}</span>
        ),
      },
      {
        id: 'items',
        header: tsales('sales.history.col.items'),
        enableSorting: false,
        meta: { track: 'minmax(220px, 2fr)' },
        cell: ({ row: { original } }) => (
          // Two lines at most, the rest in a tooltip: the row keeps its height.
          <OverflowText
            text={original.itemNames.join(', ')}
            lines={2}
            className="text-body text-text"
          />
        ),
      },
      {
        id: 'customer',
        header: tsales('sales.history.col.customer'),
        enableSorting: false,
        meta: { track: 'minmax(140px, 1fr)' },
        cell: ({ row: { original } }) => (
          <span
            className={
              original.customerName === null ? 'text-body text-text-muted' : 'text-body text-text'
            }
          >
            {original.customerName ?? tsales('sales.customers.anyone')}
          </span>
        ),
      },
      {
        id: 'seller',
        header: tsales('sales.history.col.seller'),
        enableSorting: false,
        // Goes first where the table has no room for every column.
        meta: { track: 'minmax(120px, 1fr)', fold: 1 },
        cell: ({ row: { original } }) => (
          <span className="text-body text-text-muted">{original.sellerName ?? '–'}</span>
        ),
      },
      {
        id: 'total',
        accessorFn: rowAmount,
        header: tsales('sales.history.col.total'),
        meta: { track: '136px', align: 'end' },
        cell: ({ row: { original } }) => {
          // A cancelled sale stays listed, struck through, and leaves the day's total.
          const flags = saleFlags(original, owed.get(original.id) ?? 0);
          const amount = (
            <span
              className={
                original.cancelled
                  ? 'tabular text-body text-text-muted line-through'
                  : 'tabular text-body font-semibold text-text'
              }
            >
              {original.back === undefined
                ? formatMoney(original.total)
                : formatSignedMoney(rowAmount(original))}
            </span>
          );
          return flags.length === 0 ? (
            amount
          ) : (
            <span className="flex flex-col items-end gap-1">
              {amount}
              {flags.map((flag) => (
                <Chip
                  key={flag.kind}
                  label={flag.text}
                  icon={FLAG_ICON[flag.kind]}
                  tone={flag.tone}
                />
              ))}
            </span>
          );
        },
      },
    ],
    [owed, searching, now],
  );

  return (
    <div ref={pageRef} className="relative flex min-h-0 flex-1" data-testid={testId}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <PageHeader title={place.title} trail={place.trail} trailLabel={t('core.nav.trail')}>
          <SearchField
            ref={searchRef}
            value={view.text}
            onChange={(text) => setView(changeView(view, { text }))}
            placeholder={tsales('sales.history.search')}
            label={t('core.action.search')}
            clearLabel={t('core.table.clearSearch')}
            shortcut="/"
            className="w-full max-w-[360px]"
            testId={`${testId}.search`}
          />
        </PageHeader>
        <div className="flex min-h-0 flex-1 flex-col @container">
          <div className={listPaneGrid(selected !== null)}>
            <div className="flex min-h-0 min-w-0 flex-col">
              {searching && search.more ? (
                <p className="px-6 pb-2 text-small text-text-muted" data-testid={`${testId}.more`}>
                  {tsales('sales.history.foundMore', { count: search.rows.length })}
                </p>
              ) : !searching && loaded?.more === true ? (
                <p className="px-6 pb-2 text-small text-text-muted" data-testid={`${testId}.more`}>
                  {tsales('sales.history.more')}
                </p>
              ) : null}
              <TableFrame
                view={view}
                onViewChange={setView}
                rows={shown.rows}
                total={loaded === null ? null : shown.total}
                loading={history.query.status === 'loading' || (search.busy && shown.total === 0)}
                // With a sale open beside it, the pane names its number, customer and cashier.
                columns={
                  selected === null
                    ? columns
                    : columns.filter((column) => BRIEF.has(column.id ?? ''))
                }
                lockedColumns={['items', 'total']}
                lead={
                  searching ? (
                    // A search looks through every day, so the day's stepper gives way.
                    <span
                      className="whitespace-nowrap text-body font-semibold text-text"
                      data-testid={`${testId}.allDays`}
                    >
                      {tsales('sales.history.allDays')}
                    </span>
                  ) : (
                    // Wraps rather than clips: with a sale open at 1024 the summary drops to its own line.
                    <div className="flex min-w-0 flex-wrap items-center gap-1">
                      <DayStepper
                        day={history.day}
                        today={history.today}
                        onDay={history.toDay}
                        labels={{
                          previous: tsales('sales.history.previousDay'),
                          next: tsales('sales.history.nextDay'),
                          today: tsales('sales.history.today'),
                        }}
                        testId={testId}
                      />
                      {/* With a sale open the table is narrow: the day's count and total wait for it to close. */}
                      {history.summary === null || selected !== null ? null : (
                        <span
                          // What came back stands on a line of its own, so the row never cuts it.
                          className={`tabular ml-2 whitespace-pre text-text-muted ${history.summary.includes('\n') ? 'text-small' : 'text-body'}`}
                          data-testid={`${testId}.summary`}
                        >
                          {history.summary}
                        </span>
                      )}
                    </div>
                  )
                }
                getRowId={(row) => row.id}
                filtered={false}
                download={history.download(
                  () => viewRows(search.rows, everyRow(listed), SALE_ROWS, synonyms).rows,
                  searching,
                )}
                onResetFilters={() => undefined}
                selectedId={selected}
                onSelect={(row) => setSelected(row.id)}
                activateOnClick
                onActivate={(row) => setSelected(row.id)}
                empty={
                  <StatePanel
                    icon={history.isToday ? Inbox : ReceiptText}
                    title={searching ? tsales('sales.history.noMatches') : history.emptyTitle}
                    hint={
                      history.isToday && !searching
                        ? tsales('sales.history.noneTodayHint')
                        : undefined
                    }
                    testId={`${testId}.empty`}
                  />
                }
                problem={
                  history.query.status === 'unauthorized' || history.query.status === 'error' ? (
                    <QueryPanel query={history.query} onRetry={history.retry}>
                      {() => null}
                    </QueryPanel>
                  ) : undefined
                }
                label={tsales('sales.history.title')}
                testId={`${testId}.table`}
              />
            </div>
            {selected === null ? null : (
              <SalePane
                // Each sale opens with nothing open over it and nothing typed: a cancel's dialog and
                // reason, or pieces picked for a swap, never pass to the next one.
                key={selected}
                saleId={selected}
                printer={receiptPrinter}
                documents={documentPrinter}
                now={now}
                onOpenSettings={onOpenPrinterSettings}
                onOpenCustomer={onOpenCustomer}
                onExchange={onExchange}
                onOpenSale={setSelected}
                onClose={() => setSelected(null)}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Words that open the other sale of an exchange. */
function SaleLink({
  label,
  onOpen,
  testId: id,
}: {
  readonly label: string;
  readonly onOpen: () => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="-my-0.5 cursor-pointer py-0.5 text-left text-primary underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none"
      data-testid={id}
    >
      {label}
    </button>
  );
}

/** The picked sale as it was rung up: its lines, its payments and its receipt. */
function SalePane({
  saleId,
  printer,
  documents,
  now,
  onOpenSettings,
  onOpenCustomer,
  onExchange,
  onOpenSale,
  onClose,
}: {
  readonly saleId: string;
  readonly printer: ReceiptPrinter | null;
  readonly documents: DocumentPrinter | null;
  readonly now: () => number;
  readonly onOpenSettings: ((printer: PrinterKind) => void) | undefined;
  readonly onOpenCustomer: ((customerId: string) => void) | undefined;
  readonly onExchange: ((start: ExchangeStart) => void) | undefined;
  /** Opens the other sale of an exchange. */
  readonly onOpenSale: (saleId: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const receipt = useSaleReceipt(saleId, printer, documents);
  const cancel = useSaleCancel(saleId);
  const paymentCancels = usePaymentCancelAsks(saleId);
  const giveBackGoods = useSaleReturn(saleId, now());
  const exchange = useSaleExchange(saleId, now());
  const claim = useWarrantyClaim(saleId, now());
  // A cancel or a return waiting for its answer: no other correction of this sale meanwhile.
  const asked = cancel.status === 'waiting' || giveBackGoods.status === 'waiting';
  const [over, setOver] = useState<'cancel' | 'return' | 'exchange' | 'claim' | 'pay' | null>(null);
  const sale = receipt.sale;
  const { send, failed: sendFailed } = useSendPaper(receipt);
  // "Terima pembayaran" for what is still owed on its bon, the pane's main step while it is.
  const takesBon =
    takesPayments(useMoneyRuntime().hasPermission) &&
    receipt.bonLeft > 0 &&
    receipt.customerId !== null &&
    cancel.cancelled === null;
  const dueText =
    receipt.bonDueAt === null
      ? null
      : tsales(receipt.bonDueAt < now() ? 'sales.customerList.overdue' : 'sales.customerList.due', {
          date: formatDayInText(receipt.bonDueAt),
        });
  const pane = `${testId}.sale`;
  const giveBack = cancel.giveBack;
  const after = sale === null ? null : saleAfterReturns(giveBackGoods.done, cancel);
  const cancellable = cancel.status !== 'unavailable' && cancel.status !== 'cancelled';
  // The step this sale still waits for leads its row; the receipt's own buttons come after it, and
  // with both there "Kirim" waits under "Lainnya" with the other papers.
  const nextStep =
    giveBack !== null && giveBack.cashTotal > 0 ? 'giveBack' : takesBon ? 'pay' : null;
  const papers: MoreItem[] =
    sale === null
      ? []
      : [
          ...(nextStep === null
            ? []
            : [
                {
                  key: 'send',
                  label: tsales('sales.receipt.send'),
                  icon: Send,
                  disabled: receipt.message === null,
                  onSelect: send,
                  testId: `${pane}.send`,
                },
              ]),
          ...receipt.pages.map((page) => ({
            key: page.key,
            label: page.label,
            icon: paperIcon(page),
            disabled: !page.ready || page.printing,
            onSelect: page.print,
            testId: `${pane}.${page.key}`,
          })),
        ];
  // Corrections to the finished sale wait under "Lainnya", each opening its own dialog, the cancel
  // last and in red. While a cancel or a return is asked, nothing else is taken back from the sale:
  // the answer comes first, so two approvals never pay out or move the same pieces twice.
  const corrections: MoreItem[] =
    sale === null || asked
      ? []
      : [
          ...(claim.available
            ? [
                {
                  key: 'claim',
                  label: tsales('sales.claim.action'),
                  icon: ShieldCheck,
                  onSelect: () => setOver('claim'),
                },
              ]
            : []),
          ...(exchange.available && onExchange !== undefined
            ? [
                {
                  key: 'exchange',
                  label: tsales('sales.exchange.action'),
                  icon: ArrowLeftRight,
                  onSelect: () => setOver('exchange'),
                },
              ]
            : []),
          ...(giveBackGoods.status === 'unavailable'
            ? []
            : [
                {
                  key: 'return',
                  label: tsales('sales.return.action'),
                  icon: Undo2,
                  onSelect: () => setOver('return'),
                },
              ]),
          ...(cancellable
            ? [
                {
                  key: 'cancel',
                  label: tsales('sales.cancel.action'),
                  icon: Ban,
                  tone: 'danger' as const,
                  onSelect: () => setOver('cancel'),
                },
              ]
            : []),
        ];
  const more: MoreItem[] = [
    ...corrections,
    ...papers.map((item, at) =>
      at === 0 && corrections.length > 0 ? { ...item, separated: true } : item,
    ),
  ];
  return (
    <aside className={LIST_PANE} data-testid={pane}>
      <div className="flex items-start gap-2 px-6 pb-3 pt-[17px]">
        <div className="min-w-0 flex-1">
          <h2 className="text-heading font-semibold text-text">
            {sale === null ? (
              tsales('sales.history.title')
            ) : (
              // Its page says already that it is a sale.
              <span className="whitespace-nowrap">{sale.saleNumber}</span>
            )}
          </h2>
          {sale === null ? null : (
            <p
              className="tabular text-display font-semibold text-text"
              data-testid={`${pane}.lead`}
            >
              {formatMoney(sale.total)}
              {cancel.cancelled !== null || after !== null || !receipt.settled ? null : (
                <span
                  className="block text-small font-semibold text-success"
                  data-testid={`${pane}.settled`}
                >
                  {tsales('sales.history.detail.settled')}
                </span>
              )}
              {cancel.cancelled !== null || receipt.bonLeft <= 0 ? null : (
                <span
                  className="block text-small font-semibold text-warning"
                  data-testid={`${pane}.unpaid`}
                >
                  {tsales('sales.history.detail.unpaid', { amount: formatMoney(receipt.bonLeft) })}
                </span>
              )}
              {cancel.cancelled !== null || giveBackGoods.done.length === 0 ? null : (
                <span
                  className="block text-small font-semibold text-warning"
                  data-testid={`${pane}.returned`}
                >
                  {returnedLine(giveBackGoods.done)}
                </span>
              )}
            </p>
          )}
          {sale === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${pane}.facts`}>
              {formatDayTime(sale.soldAt, now())}
              <br />
              {receipt.customerId === null || onOpenCustomer === undefined ? (
                [...saleWhoLines(sale), ...servedLines(receipt.served)].map((line) => (
                  <span key={line} className="block">
                    {line}
                  </span>
                ))
              ) : (
                <>
                  {/* The buyer on a line of their own, so a narrow pane never leaves the name alone. */}
                  {[
                    ...saleWhoLines({ ...sale, customerName: null }),
                    ...servedLines(receipt.served),
                  ].map((line) => (
                    <span key={line} className="block">
                      {line}
                    </span>
                  ))}
                  {`${tsales('sales.receipt.customer')}: `}
                  {/* The buyer's name opens their page in Pelanggan. */}
                  <button
                    type="button"
                    onClick={() => onOpenCustomer(receipt.customerId!)}
                    className="-my-0.5 cursor-pointer py-0.5 text-primary underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none"
                    data-testid={`${pane}.customer`}
                  >
                    {sale.customerName}
                  </button>
                </>
              )}
              {exchange.from === null ? null : (
                <>
                  <br />
                  <SaleLink
                    label={tsales('sales.exchange.fromSale', {
                      number: keepCodeWhole(exchange.from.saleNumber),
                    })}
                    onOpen={() => onOpenSale(exchange.from!.saleId)}
                    testId={`${pane}.exchangedFrom`}
                  />
                </>
              )}
            </p>
          )}
        </div>
        <MoreMenu size="sm" items={more} testId={`${pane}.more`} />
        <IconButton
          icon={X}
          label={t('core.action.close')}
          onClick={onClose}
          className="-mr-2"
          data-testid={`${pane}.close`}
        />
      </div>
      {sale === null ? null : (
        // A waiting or turned-down ask stays in sight above the sale, however far it is scrolled.
        <div className="flex flex-col gap-2 px-6 pb-3 empty:hidden">
          <CancelStatus cancel={cancel} testId={`${pane}.cancelStatus`} />
          <ReturnStatus sale={giveBackGoods} testId={`${pane}.returnStatus`} />
          <PaymentCancelStatus asks={paymentCancels} testId={`${pane}.paymentCancel`} />
        </div>
      )}
      {sale === null ? null : (
        <div className="flex flex-col gap-2 px-6 pb-4">
          {nextStep !== 'giveBack' ? null : (
            <ActionError errorCode={cancel.runner.errorCode} onDismiss={cancel.runner.clearError} />
          )}
          <PaneActions>
            {nextStep === 'giveBack' && giveBack !== null ? (
              <Button
                label={tsales('sales.cancel.giveBack', { amount: formatMoney(giveBack.cashTotal) })}
                icon={Banknote}
                variant="primary"
                busy={cancel.runner.busy}
                onClick={cancel.giveCashBack}
                data-testid={`${pane}.giveBack`}
              />
            ) : nextStep === 'pay' ? (
              <Button
                label={tsales('sales.customerList.pay')}
                icon={Banknote}
                variant="primary"
                onClick={() => setOver('pay')}
                data-testid={`${pane}.pay`}
              />
            ) : null}
            {receipt.canPrint ? (
              <Button
                label={tsales(receipt.printed ? 'sales.receipt.printAgain' : 'sales.receipt.print')}
                icon={Printer}
                variant="secondary"
                onClick={receipt.print}
                busy={receipt.printing}
                disabled={!receipt.ready}
                data-testid={`${pane}.print`}
              />
            ) : null}
            {nextStep !== null ? null : (
              <Button
                label={tsales('sales.receipt.send')}
                icon={Send}
                variant="secondary"
                onClick={send}
                disabled={receipt.message === null}
                data-testid={`${pane}.send`}
              />
            )}
          </PaneActions>
          <PaperOutcome
            receipt={receipt}
            sendFailed={sendFailed}
            onOpenSettings={onOpenSettings}
            testId={pane}
          />
        </div>
      )}
      {sale === null ? null : (
        <div className="flex min-h-0 flex-1 flex-col gap-4 scroll-pane-6 pb-4">
          {cancel.cancelled === null ? null : (
            <div
              className="flex flex-col gap-1 rounded-sm bg-danger-bg p-3 text-on-danger-bg"
              data-testid={`${pane}.cancelled`}
            >
              <span className="text-body font-semibold">
                {cancel.cancelled.byName === null
                  ? tsales('sales.cancel.cancelled')
                  : tsales('sales.cancel.cancelledBy', { name: cancel.cancelled.byName })}
              </span>
              <span className="text-small">{cancel.cancelled.reason}</span>
              {giveBack !== null && giveBack.other > 0 ? (
                <span className="text-small" data-testid={`${pane}.giveBackOther`}>
                  {tsales('sales.cancel.giveBackOther', { amount: formatMoney(giveBack.other) })}
                </span>
              ) : null}
            </div>
          )}
          <section>
            <h3 className="pb-1 text-heading font-semibold text-text">
              {tsales('sales.history.detail.items')}
            </h3>
            <ul className="divide-y divide-border" data-testid={`${pane}.items`}>
              {sale.lines.map((line, index) => (
                <li key={index} className="flex items-start gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-body text-text">{line.name}</div>
                    <div className="tabular text-small text-text-muted">
                      {tsales('sales.receipt.lineDetail', {
                        qty: line.qty,
                        price: formatMoney(line.unitPrice),
                      })}
                    </div>
                  </div>
                  <span className="tabular text-body text-text">
                    {formatMoney(line.qty * line.unitPrice)}
                  </span>
                </li>
              ))}
            </ul>
            {!hasAdjustments(sale) ? null : (
              <div className="flex flex-col gap-1 border-t border-border pt-2 text-body">
                <div className="flex justify-between gap-3" data-testid={`${pane}.subtotal`}>
                  <span className="text-text-muted">{tsales('sales.receipt.subtotal')}</span>
                  <span className="tabular text-text">
                    {formatMoney(
                      sale.total + paketsSaving(sale.pakets) + sale.discount - sale.rounding,
                    )}
                  </span>
                </div>
                {sale.pakets.map((paket, at) => (
                  <div
                    key={String(at)}
                    className="flex justify-between gap-3"
                    data-testid={`${pane}.paket.${String(at)}`}
                  >
                    <span className="min-w-0 text-text-muted">{paketLabel(paket)}</span>
                    <span className="tabular text-text">{`−${formatMoney(paket.saving * paket.count)}`}</span>
                  </div>
                ))}
                {sale.discount === 0 ? null : (
                  <div className="flex justify-between gap-3" data-testid={`${pane}.discount`}>
                    <span className="min-w-0 text-text-muted">
                      {tsales('sales.receipt.discount')}
                      {sale.discountReason === null ? null : (
                        <span className="block text-small">{sale.discountReason}</span>
                      )}
                    </span>
                    <span className="tabular text-text">{`−${formatMoney(sale.discount)}`}</span>
                  </div>
                )}
                {sale.rounding === 0 ? null : (
                  <div className="flex justify-between gap-3" data-testid={`${pane}.rounding`}>
                    <span className="text-text-muted">{tsales('sales.receipt.rounding')}</span>
                    <span className="tabular text-text">{roundingText(sale.rounding)}</span>
                  </div>
                )}
              </div>
            )}
            <div
              className={
                !hasAdjustments(sale)
                  ? 'flex items-baseline justify-between border-t border-border pt-2'
                  : 'flex items-baseline justify-between pt-1'
              }
              data-testid={`${pane}.total`}
            >
              <span className="text-body font-semibold text-text">
                {tsales('sales.receipt.total')}
              </span>
              <span className="tabular text-heading font-semibold text-text">
                {formatMoney(sale.total)}
              </span>
            </div>
            {after === null ? null : (
              <>
                <div
                  className="flex justify-between gap-3 pt-1 text-body"
                  data-testid={`${pane}.returned`}
                >
                  <span className="text-text-muted">{after.label}</span>
                  <span className="tabular text-text">{`−${formatMoney(after.returned)}`}</span>
                </div>
                <div
                  className="flex items-baseline justify-between gap-3 pt-1"
                  data-testid={`${pane}.afterReturns`}
                >
                  <span className="text-body font-semibold text-text">
                    {tsales('sales.history.afterReturns')}
                  </span>
                  <span className="tabular text-heading font-semibold text-text">
                    {formatMoney(after.left)}
                  </span>
                </div>
              </>
            )}
          </section>
          <section>
            <h3 className="pb-1 text-heading font-semibold text-text">
              {tsales('sales.history.detail.payments')}
            </h3>
            <ul data-testid={`${pane}.payments`}>
              {sale.payments.map((payment, index) => (
                <li key={index} className="flex items-baseline justify-between py-1">
                  <span className="text-body text-text">{payment.method}</span>
                  {/* As the receipt says it: the cash handed over, the change under it. */}
                  <span className="tabular text-body text-text">
                    {formatMoney(payment.tendered ?? payment.amount)}
                  </span>
                </li>
              ))}
              {receiptChange(sale) > 0 ? (
                <li className="flex items-baseline justify-between py-1">
                  <span className="text-body text-text-muted">
                    {tsales('sales.receipt.change')}
                  </span>
                  <span className="tabular text-body text-text-muted">
                    {formatMoney(receiptChange(sale))}
                  </span>
                </li>
              ) : null}
              {sale.bon > 0 ? (
                <li
                  className="flex items-baseline justify-between py-1"
                  data-testid={`${pane}.bon`}
                >
                  <span className="flex flex-col">
                    <span className="text-body text-text">{tsales('sales.receipt.bon')}</span>
                    {receipt.leftLabel === null && dueText !== null ? (
                      <span className="text-small text-text-muted" data-testid={`${pane}.due`}>
                        {dueText}
                      </span>
                    ) : null}
                  </span>
                  <span className="tabular text-body text-text">{formatMoney(sale.bon)}</span>
                </li>
              ) : null}
              {receipt.reducedAmount > 0 ? (
                <li
                  className="flex items-baseline justify-between gap-3 py-0.5 pl-3"
                  data-testid={`${pane}.reduced`}
                >
                  <span className="text-small text-text-muted">
                    {tsales('sales.receipt.reduced')}
                  </span>
                  <span className="tabular text-body text-text">
                    {`−${formatMoney(receipt.reducedAmount)}`}
                  </span>
                </li>
              ) : null}
              {receipt.bonPaid.map((payment, index) => (
                <li
                  key={index}
                  className="flex items-baseline justify-between gap-3 py-0.5 pl-3"
                  data-testid={`${pane}.bonPaid.${String(index)}`}
                >
                  {/* Part of the bon above, never a third payment beside the till's. */}
                  <span className="text-small text-text-muted">
                    {tsales('sales.history.detail.bonPaid', {
                      date: formatDayInText(payment.at),
                      method: payment.method,
                    })}
                  </span>
                  <span className="tabular text-body text-text">{formatMoney(payment.amount)}</span>
                </li>
              ))}
              {receipt.leftLabel !== null ? (
                <li
                  className="flex items-baseline justify-between py-0.5 pl-3"
                  data-testid={`${pane}.bonLeft`}
                >
                  <span className="flex flex-col">
                    <span className="text-small text-text">{receipt.leftLabel}</span>
                    {dueText === null ? null : (
                      <span className="text-small text-text-muted" data-testid={`${pane}.due`}>
                        {dueText}
                      </span>
                    )}
                  </span>
                  <span className="tabular text-small font-semibold text-text">
                    {formatMoney(receipt.bonLeft)}
                  </span>
                </li>
              ) : null}
              {receipt.refunds.map((refund, index) => (
                <li
                  key={`refund-${String(index)}`}
                  className="flex items-baseline justify-between gap-3 py-1"
                  data-testid={`${pane}.refund.${String(index)}`}
                >
                  <span className="text-body text-text">
                    {refund.moved
                      ? tsales('sales.exchange.moved')
                      : tsales('sales.history.detail.refunded', {
                          date: formatDayInText(refund.at),
                          method: refund.method,
                        })}
                  </span>
                  <span className="tabular text-body text-text">{formatMoney(-refund.amount)}</span>
                </li>
              ))}
              {after === null || after.toGiveBack === 0 ? null : (
                <li
                  className="flex items-baseline justify-between gap-3 py-1"
                  data-testid={`${pane}.toGiveBack`}
                >
                  <span className="text-body font-semibold text-text">
                    {tsales('sales.history.detail.toGiveBack')}
                  </span>
                  <span className="tabular text-body font-semibold text-text">
                    {formatMoney(after.toGiveBack)}
                  </span>
                </li>
              )}
            </ul>
          </section>
          {giveBackGoods.done.length === 0 ? null : (
            <section>
              <h3 className="pb-1 text-heading font-semibold text-text">
                {returnsTitle(giveBackGoods.done)}
              </h3>
              <ul className="divide-y divide-border" data-testid={`${pane}.returns`}>
                {giveBackGoods.done.map((row) => (
                  <li key={row.id} className="flex items-start gap-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-body text-text">{returnByLine(row)}</div>
                      <div className="text-small text-text-muted">
                        {formatDayTime(row.at)}
                        <br />
                        {row.reason}
                        {row.lines.map((line) => (
                          <span key={line.itemId} className="block">
                            {tsales(
                              line.damaged ? 'sales.return.lineDamaged' : 'sales.return.line',
                              {
                                qty: line.qty,
                                name: line.name,
                              },
                            )}
                          </span>
                        ))}
                        {row.exchange === null ? null : (
                          <SaleLink
                            label={tsales('sales.exchange.to', {
                              number: keepCodeWhole(row.exchange.saleNumber),
                            })}
                            onOpen={() => onOpenSale(row.exchange!.saleId)}
                            testId={`${pane}.exchangeTo`}
                          />
                        )}
                      </div>
                    </div>
                    <span className="tabular text-body text-text">{`−${formatMoney(row.amount)}`}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {claim.done.length === 0 ? null : (
            <section>
              <h3 className="pb-1 text-heading font-semibold text-text">
                {tsales('sales.claim.section')}
              </h3>
              <ul className="divide-y divide-border" data-testid={`${pane}.claims`}>
                {claim.done.map((row) => (
                  <li key={row.id} className="flex flex-col py-2">
                    <span className="text-body text-text">
                      {tsales('sales.claim.line', { qty: row.qty, name: row.name })}
                    </span>
                    <span className="text-small text-text-muted">
                      {row.byName === null
                        ? tsales('sales.claim.byLineUnknown')
                        : tsales('sales.claim.byLine', { name: row.byName })}
                      {` · ${formatDayTime(row.at)}`}
                      <br />
                      {tsales('sales.claim.reasonLine', { reason: row.reason })}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      {over === 'pay' && sale !== null ? (
        <BonPayDialog
          customerId={receipt.customerId!}
          customerName={sale.customerName ?? ''}
          saleId={saleId}
          onOpenSettings={onOpenSettings}
          onClose={() => setOver(null)}
        />
      ) : null}
      {over === 'cancel' && sale !== null && cancellable ? (
        <CancelSaleDialog cancel={cancel} onClose={() => setOver(null)} testId={`${pane}.cancel`} />
      ) : null}
      {over === 'claim' && sale !== null && claim.available ? (
        <ClaimDialog claim={claim} onClose={() => setOver(null)} testId={`${pane}.claim`} />
      ) : null}
      {over === 'exchange' && sale !== null && exchange.available && onExchange !== undefined ? (
        <ExchangeDialog
          exchange={exchange}
          onNext={onExchange}
          onClose={() => setOver(null)}
          testId={`${pane}.exchange`}
        />
      ) : null}
      {over === 'return' && sale !== null && giveBackGoods.status !== 'unavailable' ? (
        <ReturnSaleDialog
          sale={giveBackGoods}
          onClose={() => setOver(null)}
          testId={`${pane}.return`}
        />
      ) : null}
    </aside>
  );
}
