// Riwayat penjualan on the counter PC: the store's sales one day at a time in the shared table
// (search, sort, columns, paging, "Unduh Excel"). A sale picked in the table opens beside it with
// what was sold and how it was paid, and its receipt to print again or send.
import { formatDate, formatDateTime, formatMoney, formatTime, t } from '@bolusi/i18n';
import {
  Button,
  Chip,
  IconButton,
  OverflowText,
  PageHeader,
  SearchField,
  StatePanel,
  type ColumnDef,
  type Crumb,
} from '@bolusi/ui-web';
import { Ban, ChevronLeft, ChevronRight, Clock, Inbox, ReceiptText, Undo2, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { useMoneyRuntime } from '../../money/runtime.js';
import { takesPayments } from '../customer-owed.js';
import { BonPayDialog } from './BonPayDialog.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import type { DocumentPrinter, ReceiptPrinter } from '../../screen-kit/index.js';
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
  saleFlag,
  saleItemsLine,
  saleRowDetail,
  saleWhoLine,
  useSaleByNumber,
  useSalesDay,
  type SaleFlag,
} from '../history.js';
import { dayStart } from '../../money/kas.js';
import { tsales } from '../i18n.js';
import { roundingText } from '../cash-rounding.js';
import { paketsSaving } from '../paket.js';
import { hasAdjustments, paketLabel } from '../paket-copy.js';
import type { DaySaleRow } from '../queries.js';
import { useSaleReceipt } from '../receipt-actions.js';
import { receiptChange } from '../receipt.js';
import { useSaleCancel } from '../sale-cancel.js';
import { returnByLine, useSaleReturn } from '../sale-return.js';
import { CancelSaleDialog } from './CancelSaleDialog.js';
import { CancelStatus, ReturnStatus } from './CancelStatus.js';
import { ReturnSaleDialog } from './ReturnSaleDialog.js';
import { ClaimDialog } from './ClaimDialog.js';
import { useWarrantyClaim } from '../warranty-claim.js';
import { ReceiptButtons } from './ReceiptButtons.js';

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
  readonly onOpenPrinterSettings?: (() => void) | undefined;
  /** A sale to show as the page opens (from a customer's page), on its own day. */
  readonly open?: { readonly saleId: string; readonly soldAt: number } | undefined;
  /** Opens a sale's buyer in Pelanggan. */
  readonly onOpenCustomer?: ((customerId: string) => void) | undefined;
}

export function SalesHistoryPage({
  place,
  now,
  receiptPrinter = null,
  documentPrinter = null,
  onOpenPrinterSettings,
  open,
  onOpenCustomer,
}: SalesHistoryPageProps): React.JSX.Element {
  const [selected, setSelected] = useState<string | null>(open?.saleId ?? null);
  // The day shown; null for today, so a page left open overnight moves on with the clock.
  const [chosen, setChosen] = useState<number | null>(
    open === undefined ? null : dayStart(open.soldAt),
  );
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
  const elsewhere = useSaleByNumber(view.text, history.all);
  const shown = useMemo(
    () => viewRows(history.all, view, SALE_ROWS, synonyms),
    [history.all, view, synonyms],
  );
  const loaded = history.query.status === 'ready' ? history.query.data : null;
  const owed = history.owed;

  const columns = useMemo(
    (): ColumnDef<DaySaleRow, unknown>[] => [
      {
        id: 'time',
        accessorFn: (row) => row.soldAt,
        header: tsales('sales.history.col.time'),
        meta: { track: '72px' },
        cell: ({ row: { original } }) => (
          <span className="tabular text-body text-text-muted">{formatTime(original.soldAt)}</span>
        ),
      },
      {
        id: 'number',
        header: tsales('sales.history.col.number'),
        enableSorting: false,
        meta: { track: '124px' },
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
        meta: { track: 'minmax(120px, 1fr)' },
        cell: ({ row: { original } }) => (
          <span className="text-body text-text-muted">{original.sellerName ?? '–'}</span>
        ),
      },
      {
        id: 'total',
        accessorFn: (row) => row.total,
        header: tsales('sales.history.col.total'),
        meta: { track: '136px', align: 'end' },
        cell: ({ row: { original } }) => {
          // A cancelled sale stays listed, struck through, and leaves the day's total.
          const flag = saleFlag(original, owed.get(original.id) ?? 0);
          const amount = (
            <span
              className={
                flag?.kind === 'cancelled'
                  ? 'tabular text-body text-text-muted line-through'
                  : 'tabular text-body font-semibold text-text'
              }
            >
              {formatMoney(original.total)}
            </span>
          );
          return flag === null ? (
            amount
          ) : (
            <span className="flex flex-col items-end gap-1">
              {amount}
              <Chip label={flag.text} icon={FLAG_ICON[flag.kind]} tone={flag.tone} />
            </span>
          );
        },
      },
    ],
    [owed],
  );

  return (
    <div className="flex min-h-0 flex-1" data-testid={testId}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <PageHeader title={place.title} trail={place.trail} trailLabel={t('core.nav.trail')}>
          <SearchField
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
        {elsewhere === null ? null : (
          // A receipt number from another day: opened straight from the search.
          <div
            className="mx-6 mb-2 flex max-w-[720px] items-start gap-3 rounded-md border border-border bg-surface px-4 py-2"
            data-testid={`${testId}.byNumber`}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-body font-semibold text-text">
                {saleItemsLine(elsewhere)}
              </span>
              <span className="block text-small text-text-muted">
                {`${elsewhere.saleNumber} · ${saleRowDetail(elsewhere, formatDateTime(elsewhere.soldAt))}`}
              </span>
            </span>
            <span
              className={`tabular text-body font-semibold ${elsewhere.cancelled ? 'text-text-muted line-through' : 'text-text'}`}
              data-testid={`${testId}.byNumber.total`}
            >
              {formatMoney(elsewhere.total)}
            </span>
            <Button
              label={tsales('sales.history.openSale')}
              size="sm"
              onClick={() => setSelected(elsewhere.id)}
              data-testid={`${testId}.byNumber.open`}
            />
          </div>
        )}
        {loaded?.more === true ? (
          <p className="px-6 pb-2 text-small text-text-muted" data-testid={`${testId}.more`}>
            {tsales('sales.history.more')}
          </p>
        ) : null}
        {/* A sale found by its number from another day: the day's table says nothing about it. */}
        {elsewhere !== null ? null : (
          <TableFrame
            view={view}
            onViewChange={setView}
            rows={shown.rows}
            total={loaded === null ? null : shown.total}
            loading={history.query.status === 'loading'}
            // With a sale open beside it, the pane names its number, customer and cashier.
            columns={
              selected === null ? columns : columns.filter((column) => BRIEF.has(column.id ?? ''))
            }
            lockedColumns={['items', 'total']}
            lead={
              // Wraps rather than clips: with a sale open at 1024 the summary drops to its own line.
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                <Button
                  label={tsales('sales.history.previousDay')}
                  icon={ChevronLeft}
                  variant="text"
                  size="sm"
                  onClick={history.previous}
                  data-testid={`${testId}.previous`}
                />
                <span
                  className="min-w-28 whitespace-nowrap text-center text-body font-semibold text-text"
                  data-testid={`${testId}.day`}
                >
                  {history.dayLabel}
                </span>
                <Button
                  label={tsales('sales.history.nextDay')}
                  icon={ChevronRight}
                  variant="text"
                  size="sm"
                  onClick={history.next ?? (() => undefined)}
                  disabled={history.next === null}
                  data-testid={`${testId}.next`}
                />
                {/* With a sale open the table is narrow: the day's count and total wait for it to close. */}
                {history.summary === null || selected !== null ? null : (
                  <span
                    className="tabular ml-2 whitespace-nowrap text-body text-text-muted"
                    data-testid={`${testId}.summary`}
                  >
                    {history.summary}
                  </span>
                )}
                {history.isToday ? null : (
                  <Button
                    label={tsales('sales.history.today')}
                    size="sm"
                    onClick={history.toToday}
                    data-testid={`${testId}.today`}
                  />
                )}
              </div>
            }
            getRowId={(row) => row.id}
            filtered={false}
            download={history.download(
              () => viewRows(history.all, everyRow(view), SALE_ROWS, synonyms).rows,
            )}
            onResetFilters={() => undefined}
            selectedId={selected}
            onSelect={(row) => setSelected(row.id)}
            activateOnClick
            onActivate={(row) => setSelected(row.id)}
            empty={
              <StatePanel
                icon={history.isToday ? Inbox : ReceiptText}
                title={history.emptyTitle}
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
        )}
      </div>
      {selected === null ? null : (
        <SalePane
          saleId={selected}
          printer={receiptPrinter}
          documents={documentPrinter}
          now={now}
          onOpenSettings={onOpenPrinterSettings}
          onOpenCustomer={onOpenCustomer}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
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
  onClose,
}: {
  readonly saleId: string;
  readonly printer: ReceiptPrinter | null;
  readonly documents: DocumentPrinter | null;
  readonly now: () => number;
  readonly onOpenSettings: (() => void) | undefined;
  readonly onOpenCustomer: ((customerId: string) => void) | undefined;
  readonly onClose: () => void;
}): React.JSX.Element {
  const receipt = useSaleReceipt(saleId, printer, documents);
  const cancel = useSaleCancel(saleId);
  const giveBackGoods = useSaleReturn(saleId, now());
  const claim = useWarrantyClaim(saleId, now());
  // A cancel or a return waiting for its answer: no other correction of this sale meanwhile.
  const asked = cancel.status === 'waiting' || giveBackGoods.status === 'waiting';
  const [over, setOver] = useState<'cancel' | 'return' | 'claim' | 'pay' | null>(null);
  const sale = receipt.sale;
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
          date: formatDate(receipt.bonDueAt),
        });
  const pane = `${testId}.sale`;
  const giveBack = cancel.giveBack;
  const cancellable = cancel.status !== 'unavailable' && cancel.status !== 'cancelled';
  return (
    <aside
      className="flex w-[360px] shrink-0 flex-col border-l border-border bg-surface xl:w-[400px]"
      data-testid={pane}
    >
      <div className="flex items-start gap-2 px-4 pb-3 pt-[17px]">
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-semibold text-text">
            {sale === null
              ? tsales('sales.history.title')
              : tsales('sales.history.detail.title', { number: sale.saleNumber })}
          </h2>
          {sale === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${pane}.facts`}>
              {formatDateTime(sale.soldAt)}
              <br />
              {receipt.customerId === null || onOpenCustomer === undefined ? (
                saleWhoLine(sale)
              ) : (
                <>
                  {/* The buyer on a line of their own, so a narrow pane never leaves the name alone. */}
                  {sale.sellerName === null ? null : (
                    <>
                      {`${tsales('sales.receipt.seller')}: ${sale.sellerName}`}
                      <br />
                    </>
                  )}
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
            </p>
          )}
        </div>
        <IconButton
          icon={X}
          label={t('core.action.close')}
          onClick={onClose}
          data-testid={`${pane}.close`}
        />
      </div>
      {sale === null ? null : (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-4 pb-4">
          <CancelStatus cancel={cancel} testId={`${pane}.cancelStatus`} />
          <ReturnStatus sale={giveBackGoods} testId={`${pane}.returnStatus`} />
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
                    {receipt.bonPaid.length === 0 && dueText !== null ? (
                      <span className="text-small text-text-muted" data-testid={`${pane}.due`}>
                        {dueText}
                      </span>
                    ) : null}
                  </span>
                  <span className="tabular text-body text-text">{formatMoney(sale.bon)}</span>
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
                      date: formatDate(payment.at),
                      method: payment.method,
                    })}
                  </span>
                  <span className="tabular text-body text-text">{formatMoney(payment.amount)}</span>
                </li>
              ))}
              {receipt.bonPaid.length > 0 && receipt.bonLeft > 0 ? (
                <li
                  className="flex items-baseline justify-between py-0.5 pl-3"
                  data-testid={`${pane}.bonLeft`}
                >
                  <span className="flex flex-col">
                    <span className="text-small text-text">
                      {tsales('sales.history.detail.bonLeft')}
                    </span>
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
                    {tsales('sales.history.detail.refunded', {
                      date: formatDate(refund.at),
                      method: refund.method,
                    })}
                  </span>
                  <span className="tabular text-body text-text">{formatMoney(-refund.amount)}</span>
                </li>
              ))}
            </ul>
          </section>
          {cancel.cancelled === null ? (
            <ReceiptButtons receipt={receipt} onOpenSettings={onOpenSettings} testId={pane} />
          ) : null}
          {giveBackGoods.done.length === 0 ? null : (
            <section>
              <h3 className="pb-1 text-heading font-semibold text-text">
                {tsales('sales.return.title')}
              </h3>
              <ul className="divide-y divide-border" data-testid={`${pane}.returns`}>
                {giveBackGoods.done.map((row) => (
                  <li key={row.id} className="flex items-start gap-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-body text-text">{returnByLine(row)}</div>
                      <div className="text-small text-text-muted">
                        {formatDateTime(row.at)}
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
                      {` · ${formatDateTime(row.at)}`}
                      <br />
                      {tsales('sales.claim.reasonLine', { reason: row.reason })}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {/* Apart from the receipt and its money: each opens its own dialog. */}
          <div className="flex flex-wrap gap-2">
            {claim.available && !asked ? (
              <Button
                label={tsales('sales.claim.action')}
                variant="secondary"
                onClick={() => setOver('claim')}
                data-testid={`${pane}.claimOpen`}
              />
            ) : null}
            {/* While a cancel or a return is asked, nothing else is taken back from the sale: the
                answer comes first, so two approvals never pay out or move the same pieces twice. */}
            {giveBackGoods.status === 'unavailable' || asked ? null : (
              <Button
                label={tsales('sales.return.action')}
                variant="secondary"
                onClick={() => setOver('return')}
                data-testid={`${pane}.returnOpen`}
              />
            )}
            {cancellable && !asked ? (
              <Button
                label={tsales('sales.cancel.action')}
                variant="dangerText"
                onClick={() => setOver('cancel')}
                data-testid={`${pane}.cancelOpen`}
              />
            ) : null}
          </div>
        </div>
      )}
      {giveBack !== null && giveBack.cashTotal > 0 ? (
        <div className="flex flex-col gap-2 border-t border-border p-4">
          <ActionError errorCode={cancel.runner.errorCode} onDismiss={cancel.runner.clearError} />
          <Button
            label={tsales('sales.cancel.giveBack', { amount: formatMoney(giveBack.cashTotal) })}
            variant="primary"
            busy={cancel.runner.busy}
            onClick={cancel.giveCashBack}
            className="w-full"
            data-testid={`${pane}.giveBack`}
          />
        </div>
      ) : takesBon ? (
        <div className="flex flex-col gap-2 border-t border-border p-4">
          <Button
            label={tsales('sales.customerList.pay')}
            variant="primary"
            onClick={() => setOver('pay')}
            className="w-full"
            data-testid={`${pane}.pay`}
          />
        </div>
      ) : null}
      {over === 'pay' && sale !== null && takesBon ? (
        <BonPayDialog
          customerId={receipt.customerId!}
          customerName={sale.customerName ?? ''}
          saleId={saleId}
          onClose={() => setOver(null)}
        />
      ) : null}
      {over === 'cancel' && sale !== null && cancellable ? (
        <CancelSaleDialog cancel={cancel} onClose={() => setOver(null)} testId={`${pane}.cancel`} />
      ) : null}
      {over === 'claim' && sale !== null && claim.available ? (
        <ClaimDialog claim={claim} onClose={() => setOver(null)} testId={`${pane}.claim`} />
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
