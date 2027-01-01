// Pesanan on the counter PC: the store's quotes in the shared table (search, sort, columns, paging),
// those still waiting first. A quote picked opens beside it with its lines and its last day, to
// print or send to the buyer, to take into Jual as a sale, or to withdraw with a reason. The rules
// live in `useQuotes` and `useQuoteView`; this only draws them.
import { openLink } from '../../screen-kit/desktop/open-link.js';
import { formatDay, formatDayInText, formatMoney, keepCodeWhole, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  type ColumnDef,
  type Crumb,
  Dialog,
  IconButton,
  Menu,
  type MenuItem,
  PageHeader,
  SearchField,
  LIST_PANE,
  listPaneGrid,
  StatePanel,
  TextField,
  Tabs,
} from '@bolusi/ui-web';
import {
  Ban,
  Clock,
  Ellipsis,
  FileDown,
  Printer,
  FileText,
  Link,
  ShoppingBag,
  ThumbsUp,
  Wallet,
  X,
} from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';

import { ActionError, QueryPanel, RecordName } from '../../screen-kit/desktop/index.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import {
  useToastScope,
  type DocumentPrinter,
  type ReceiptPrinter,
} from '../../screen-kit/index.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import { changeView, tableView, useTableView, viewRows } from '../../screen-kit/table-view.js';
import { whatsAppUrl } from '../../shared/whatsapp.js';
import type { DownPaymentFor } from '../customer-deposit.js';
import { tsales } from '../i18n.js';
import { DepositDialog } from './CustomerDeposit.js';
import { paketLabel } from '../paket-copy.js';
import { paketsSaving } from '../paket.js';
import {
  QUOTE_FILTERS,
  QUOTE_ROWS,
  quoteFilterLabel,
  quoteBuyerLines,
  quoteCancelWhat,
  quoteFlag,
  quoteMarks,
  quoteStatusLabel,
  useQuotes,
  useQuoteView,
  type QuoteView,
  quoteShort,
  quoteShortItems,
} from '../quote-list.js';
import { quoteLeft, type QuoteDetail, type QuoteRow } from '../quotes.js';
import type { PrinterKind } from '../paper-output.js';
import { ITEM_RECORD_KIND } from '../../inventory/everywhere.js';
import { CUSTOMER_RECORD_KIND } from '../../repair/everywhere.js';
import { SALES_DOCUMENT_KIND } from '../constants.js';
import { PaneActions } from '../../screen-kit/desktop/pane-actions.js';

const testId = 'sales.desk.quotes';
const SORTABLE = ['written', 'total'] as const;

/** The columns left beside an open quote. */
const BRIEF = new Set(['written', 'customer', 'total']);

export interface QuotesPageProps {
  readonly place: { readonly title: string; readonly trail: readonly Crumb[] };
  readonly now: () => number;
  /** The quote open at first, from its notification. */
  readonly quoteId?: string | undefined;
  readonly receiptPrinter?: ReceiptPrinter | null | undefined;
  /** The store's document printer, for the quote on paper; null where it prints none. */
  readonly documentPrinter?: DocumentPrinter | null | undefined;
  /** Opens this PC's settings, where the printer is picked. */
  readonly onOpenPrinterSettings?: ((printer: PrinterKind) => void) | undefined;
  /** "Jadikan penjualan": the quote taken into Jual. Absent where this person does not sell. */
  readonly onSell?: ((quote: QuoteDetail) => void) | undefined;
}

export function QuotesPage({
  place,
  now,
  quoteId,
  receiptPrinter = null,
  documentPrinter = null,
  onOpenPrinterSettings,
  onSell,
}: QuotesPageProps): React.JSX.Element {
  const quotes = useQuotes(now);
  const [selected, setSelected] = useState<string | null>(quoteId ?? null);
  useToastScope(selected);
  const [view, setView] = useTableView('sales.quotes', () => tableView({}), {
    sortable: SORTABLE,
  });
  const synonyms = useShopSynonyms();
  const shown = useMemo(
    () => viewRows(quotes.inFilter, view, QUOTE_ROWS, synonyms),
    [quotes.inFilter, view, synonyms],
  );
  const columns = useMemo(
    (): ColumnDef<QuoteRow, unknown>[] => [
      {
        id: 'written',
        accessorFn: (row) => row.writtenAt,
        header: tsales('sales.quotes.col.number'),
        meta: { track: '136px' },
        cell: ({ row: { original } }) => (
          <span className="flex flex-col">
            <span className="tabular text-body text-text">{original.quoteNumber}</span>
            <span className="tabular text-small text-text-muted">
              {formatDay(original.writtenAt)}
            </span>
          </span>
        ),
      },
      {
        id: 'customer',
        header: tsales('sales.quotes.col.customer'),
        enableSorting: false,
        meta: { track: 'minmax(180px, 2fr)' },
        cell: ({ row: { original } }) => (
          <span className="text-body text-text">{original.customerName}</span>
        ),
      },
      {
        id: 'pieces',
        header: tsales('sales.quotes.col.pieces'),
        enableSorting: false,
        meta: { track: '96px', fold: 1 },
        cell: ({ row: { original } }) => (
          <span className="tabular text-body text-text-muted">
            {tsales('sales.history.pieces', { count: original.pieces })}
          </span>
        ),
      },
      {
        id: 'status',
        header: tsales('sales.quotes.col.status'),
        enableSorting: false,
        meta: { track: 'minmax(160px, 1fr)' },
        cell: ({ row: { original } }) => <QuoteState row={original} />,
      },
      {
        id: 'total',
        accessorFn: (row) => row.total,
        header: tsales('sales.quotes.col.total'),
        meta: { track: '136px', align: 'end' },
        cell: ({ row: { original } }) => (
          <span
            className={
              original.status === 'cancelled'
                ? 'tabular text-body text-text-muted line-through'
                : 'tabular text-body font-semibold text-text'
            }
          >
            {formatMoney(original.total)}
          </span>
        ),
      },
    ],
    [],
  );
  const loaded = quotes.query.status === 'ready';
  return (
    <div className="relative flex min-h-0 flex-1" data-testid={testId}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <PageHeader title={place.title} trail={place.trail} trailLabel={t('core.nav.trail')}>
          <SearchField
            value={view.text}
            onChange={(text) => setView(changeView(view, { text }))}
            placeholder={tsales('sales.quotes.search')}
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
              <TableFrame
                view={view}
                onViewChange={setView}
                rows={shown.rows}
                total={loaded ? shown.total : null}
                loading={quotes.query.status === 'loading'}
                columns={
                  selected === null
                    ? columns
                    : columns.filter((column) => BRIEF.has(column.id ?? ''))
                }
                lockedColumns={['customer', 'total']}
                lead={
                  <Tabs
                    label={tsales('sales.quotes.title')}
                    items={QUOTE_FILTERS.map((value) => ({
                      value,
                      label: quoteFilterLabel(value),
                    }))}
                    value={quotes.filter}
                    onChange={(filter) => {
                      setSelected(null);
                      quotes.setFilter(filter);
                      setView(changeView(view, {}));
                    }}
                    testId={`${testId}.filter`}
                  />
                }
                getRowId={(row) => row.id}
                // "Semua" hides nothing; only "Terjual" narrows the list past its waiting quotes.
                filtered={quotes.filter === 'sold'}
                download={null}
                onResetFilters={() => {
                  quotes.setFilter('active');
                  setView(changeView(view, { text: '' }));
                }}
                selectedId={selected}
                onSelect={(row) => setSelected(row.id)}
                activateOnClick
                onActivate={(row) => setSelected(row.id)}
                empty={
                  <StatePanel
                    icon={FileText}
                    title={
                      quotes.counts.all === 0
                        ? tsales('sales.quotes.none')
                        : view.text.trim() === ''
                          ? tsales(`sales.quotes.noneIn.${quotes.filter}`)
                          : tsales('sales.quotes.noMatches')
                    }
                    hint={
                      quotes.counts.all === 0 && onSell !== undefined
                        ? tsales('sales.quotes.noneHint')
                        : undefined
                    }
                    testId={`${testId}.empty`}
                  />
                }
                problem={
                  quotes.query.status === 'unauthorized' || quotes.query.status === 'error' ? (
                    <QueryPanel query={quotes.query} onRetry={quotes.retry}>
                      {() => null}
                    </QueryPanel>
                  ) : undefined
                }
                label={place.title}
                testId={`${testId}.table`}
              />
            </div>
            {selected === null ? null : (
              <QuotePane
                quoteId={selected}
                now={now}
                printer={receiptPrinter}
                documents={documentPrinter}
                onOpenSettings={onOpenPrinterSettings}
                onSell={onSell}
                onClose={() => setSelected(null)}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const MARK_ICON = { link: Link, agreed: ThumbsUp, downPaid: Wallet } as const;

/** Until when a listed quote holds, or what became of it. */
function QuoteState({ row }: { readonly row: QuoteRow }): React.JSX.Element {
  const flag = quoteFlag(row.status);
  const marks = quoteMarks(row);
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {marks.map((mark) => (
        <Chip
          key={mark.kind}
          label={mark.text}
          icon={MARK_ICON[mark.kind]}
          tone={mark.kind === 'link' ? 'info' : 'success'}
        />
      ))}
      {flag !== null ? (
        <Chip label={flag.text} icon={row.status === 'cancelled' ? Ban : Clock} tone={flag.tone} />
      ) : (
        <span className="text-body text-text-muted">
          {row.status === 'sold' && row.saleNumber !== null
            ? tsales('sales.quote.soldAs', { number: keepCodeWhole(row.saleNumber) })
            : tsales('sales.quote.validUntil', { date: formatDayInText(row.validUntil) })}
        </span>
      )}
    </span>
  );
}

/** The picked quote: its buyer, lines and last day, with what may be done with it. */
function QuotePane({
  quoteId,
  now,
  printer,
  documents,
  onOpenSettings,
  onSell,
  onClose,
}: {
  readonly quoteId: string;
  readonly now: () => number;
  readonly printer: ReceiptPrinter | null;
  readonly documents: DocumentPrinter | null;
  readonly onOpenSettings: ((printer: PrinterKind) => void) | undefined;
  readonly onSell: ((quote: QuoteDetail) => void) | undefined;
  readonly onClose: () => void;
}): React.JSX.Element {
  const view = useQuoteView(quoteId, now, printer, documents);
  const [cancelling, setCancelling] = useState(false);
  /** "Terima DP", kept as it was opened: its proof still shows once all of it is paid. */
  const [downPayment, setDownPayment] = useState<DownPaymentFor | null>(null);
  const quote = view.quote;
  const shortItems = quote === null ? null : quoteShortItems(quote);
  const pane = `${testId}.quote`;
  const more: MenuItem[] = [
    ...(view.canPrint && quote !== null && quote.status !== 'cancelled'
      ? [
          {
            key: 'print',
            label: tsales('sales.quote.print'),
            icon: Printer,
            disabled: view.printing,
            onSelect: view.print,
            testId: `${pane}.print`,
          },
        ]
      : []),
    ...(view.pdf === null || quote === null || quote.status === 'cancelled'
      ? []
      : [
          {
            key: 'pdf',
            label: view.pdf.label,
            icon: FileDown,
            disabled: view.pdf.busy,
            onSelect: view.pdf.make,
          },
        ]),
    ...(view.canCancel
      ? [
          {
            key: 'cancel',
            label: tsales('sales.quote.cancel'),
            tone: 'danger' as const,
            onSelect: () => setCancelling(true),
          },
        ]
      : []),
  ];
  return (
    <aside className={LIST_PANE} data-testid={pane}>
      <div className="flex items-start gap-2 px-6 pb-3 pt-[17px]">
        <div className="min-w-0 flex-1">
          <h2 className="whitespace-nowrap text-title font-semibold text-text">
            {quote?.quoteNumber ?? tsales('sales.quotes.title')}
          </h2>
          {quote === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${pane}.facts`}>
              <span className="text-body font-semibold text-text">
                <RecordName
                  record={{ kind: CUSTOMER_RECORD_KIND, id: quote.customerId }}
                  name={quote.customerName}
                  heading
                  testId={`${pane}.customer`}
                />
              </span>
              <br />
              {quote.writtenByName === null
                ? tsales('sales.quote.written', { date: formatDayInText(quote.writtenAt) })
                : tsales('sales.quote.writtenBy', {
                    name: quote.writtenByName,
                    date: formatDayInText(quote.writtenAt),
                  })}
              {quote.status === 'cancelled' ? null : (
                <>
                  <br />
                  {quote.status === 'sold' && quote.saleNumber !== null && quote.saleId !== null ? (
                    <RecordName
                      record={{ kind: SALES_DOCUMENT_KIND, id: quote.saleId }}
                      name={tsales('sales.quote.soldAs', {
                        number: keepCodeWhole(quote.saleNumber),
                      })}
                      testId={`${pane}.sale`}
                    />
                  ) : (
                    tsales('sales.quote.validUntil', { date: formatDayInText(quote.validUntil) })
                  )}
                </>
              )}
            </p>
          )}
        </div>
        {more.length === 0 ? null : (
          <Menu
            trigger={
              <Button
                size="sm"
                icon={Ellipsis}
                label={tsales('sales.history.actions')}
                data-testid={`${pane}.more`}
              />
            }
            items={more}
          />
        )}
        <IconButton
          icon={X}
          label={t('core.action.close')}
          onClick={onClose}
          className="-mr-2"
          data-testid={`${pane}.close`}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 scroll-pane-6 pb-4">
        <QueryPanel query={view.query} onRetry={view.retry}>
          {() =>
            quote === null ? null : (
              <>
                {quote.status === 'cancelled' || quote.status === 'expired' ? (
                  <Banner
                    tone={quote.status === 'cancelled' ? 'danger' : 'warning'}
                    message={
                      quote.status === 'cancelled' && quote.cancelReason !== null
                        ? `${quoteStatusLabel('cancelled')}: ${quote.cancelReason}`
                        : quoteStatusLabel(quote.status)
                    }
                  />
                ) : null}
                {shortItems === null ? null : (
                  <p className="text-body font-semibold text-warning" data-testid={`${pane}.short`}>
                    {shortItems}
                  </p>
                )}
                {quote.status === 'cancelled' ? null : (
                  <QuoteButtons
                    view={view}
                    onOpenSettings={onOpenSettings}
                    testId={pane}
                    papers={false}
                  >
                    {onSell !== undefined && view.canSell ? (
                      <Button
                        label={tsales('sales.quote.sell')}
                        icon={ShoppingBag}
                        variant="primary"
                        onClick={() => onSell(quote)}
                        data-testid={`${pane}.sell`}
                      />
                    ) : null}
                  </QuoteButtons>
                )}
                {quoteBuyerLines(quote).length === 0 ? null : (
                  <ul
                    className="flex flex-col gap-1 text-body text-text"
                    data-testid={`${pane}.buyer`}
                  >
                    {quoteBuyerLines(quote).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                )}
                <QuoteLinesList quote={quote} testId={pane} />
                {view.downPayment === null ? null : (
                  <div className="flex">
                    <Button
                      label={tsales('sales.downPayment.take')}
                      icon={Wallet}
                      variant="secondary"
                      onClick={() => setDownPayment(view.downPayment)}
                      data-testid={`${pane}.downPaymentOpen`}
                    />
                  </div>
                )}
                {quote.note === null ? null : (
                  <div data-testid={`${pane}.note`}>
                    <div className="text-small font-semibold text-text-muted">
                      {tsales('sales.quote.noteLabel')}
                    </div>
                    <p className="whitespace-pre-wrap text-body text-text">{quote.note}</p>
                  </div>
                )}
              </>
            )
          }
        </QueryPanel>
      </div>
      {downPayment !== null && quote !== null ? (
        <DepositDialog
          mode="take"
          customer={{ id: quote.customerId, name: quote.customerName }}
          quote={downPayment}
          onClose={() => setDownPayment(null)}
        />
      ) : null}
      {cancelling && view.canCancel ? (
        <QuoteCancelDialog
          view={view}
          onClose={() => setCancelling(false)}
          testId={`${pane}.cancel`}
        />
      ) : null}
    </aside>
  );
}

/** A quote's lines and money as they were written. */
export function QuoteLinesList({
  quote,
  testId: id,
}: {
  readonly quote: QuoteDetail;
  readonly testId: string;
}): React.JSX.Element {
  const adjusted = quote.discount > 0 || quote.pakets.length > 0;
  return (
    <section>
      <h3 className="pb-1 text-heading font-semibold text-text">{tsales('sales.quote.items')}</h3>
      <ul className="divide-y divide-border" data-testid={`${id}.items`}>
        {quote.lines.map((line, index) => {
          const short = quoteShort(quote, line);
          return (
            <li key={index} className="flex items-start gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-body text-text">
                  {/* Short here, it opens the item's page: what other stores hold, and Minta. */}
                  <RecordName
                    record={short === null ? null : { kind: ITEM_RECORD_KIND, id: line.itemId }}
                    name={line.name}
                  />
                </div>
                <div className="tabular text-small text-text-muted">
                  {tsales('sales.receipt.lineDetail', {
                    qty: line.qty,
                    price: formatMoney(line.unitPrice),
                  })}
                </div>
                {short === null ? null : (
                  <div
                    className="text-small font-semibold text-warning"
                    data-testid={`${id}.line.${String(index)}.short`}
                  >
                    {short}
                  </div>
                )}
              </div>
              <span className="tabular text-body text-text">
                {formatMoney(line.qty * line.unitPrice)}
              </span>
            </li>
          );
        })}
      </ul>
      {!adjusted ? null : (
        <div className="flex flex-col gap-1 border-t border-border pt-2 text-body">
          <div className="flex justify-between gap-3" data-testid={`${id}.subtotal`}>
            <span className="text-text-muted">{tsales('sales.receipt.subtotal')}</span>
            <span className="tabular text-text">
              {formatMoney(quote.total + paketsSaving(quote.pakets) + quote.discount)}
            </span>
          </div>
          {quote.pakets.map((paket, at) => (
            <div key={String(at)} className="flex justify-between gap-3">
              <span className="min-w-0 text-text-muted">{paketLabel(paket)}</span>
              <span className="tabular text-text">{`−${formatMoney(paket.saving * paket.count)}`}</span>
            </div>
          ))}
          {quote.discount === 0 ? null : (
            <div className="flex justify-between gap-3" data-testid={`${id}.discount`}>
              <span className="min-w-0 text-text-muted">
                {tsales('sales.receipt.discount')}
                {quote.discountReason === null ? null : (
                  <span className="block text-small">{quote.discountReason}</span>
                )}
              </span>
              <span className="tabular text-text">{`−${formatMoney(quote.discount)}`}</span>
            </div>
          )}
        </div>
      )}
      <div
        className={
          adjusted
            ? 'flex items-baseline justify-between pt-1'
            : 'flex items-baseline justify-between border-t border-border pt-2'
        }
        data-testid={`${id}.total`}
      >
        <span className="text-body font-semibold text-text">{tsales('sales.receipt.total')}</span>
        <span className="tabular text-heading font-semibold text-text">
          {formatMoney(quote.total)}
        </span>
      </div>
      {quote.downPaid === 0 ? null : (
        <>
          <div
            className="flex items-baseline justify-between pt-1 text-body"
            data-testid={`${id}.downPaid`}
          >
            <span className="text-text-muted">{tsales('sales.downPayment.label')}</span>
            <span className="tabular text-text">{`−${formatMoney(quote.downPaid)}`}</span>
          </div>
          <div
            className="flex items-baseline justify-between pt-1 text-body font-semibold text-text"
            data-testid={`${id}.left`}
          >
            <span>{tsales('sales.downPayment.left')}</span>
            <span className="tabular">{formatMoney(quoteLeft(quote))}</span>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * "Cetak penawaran" and "Kirim penawaran" on the PC. WhatsApp opens on the buyer's number; without
 * one the quote is copied to paste in by hand, as a receipt is.
 */
export function QuoteButtons({
  view,
  onOpenSettings,
  testId: id,
  children,
  papers = true,
}: {
  /** False where "Cetak" and "Simpan PDF" stand in the record's own menu. */
  readonly papers?: boolean | undefined;
  /** The filled step, which leads the row. */
  readonly children?: ReactNode;
  readonly view: QuoteView;
  readonly onOpenSettings: ((printer: PrinterKind) => void) | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const [sendFailed, setSendFailed] = useState(false);
  const send = (): void => {
    const message = view.message;
    if (message === null) return;
    setSendFailed(false);
    if (message.number !== null) {
      openLink(whatsAppUrl(message.number, message.text));
      return;
    }
    navigator.clipboard.writeText(message.text).then(
      () => view.say(tsales('sales.quote.copied')),
      () => setSendFailed(true),
    );
  };
  const problem = view.problem ?? (sendFailed ? tsales('sales.receipt.sendFailed') : null);
  return (
    <>
      <PaneActions>
        {children}
        {view.canPrint && papers ? (
          <Button
            label={tsales('sales.quote.print')}
            variant="secondary"
            onClick={view.print}
            busy={view.printing}
            disabled={view.quote === null}
            data-testid={`${id}.print`}
          />
        ) : null}
        <Button
          label={tsales('sales.quote.send')}
          variant="secondary"
          onClick={send}
          disabled={view.message === null}
          data-testid={`${id}.send`}
        />
      </PaneActions>
      {view.pdf === null || !papers ? null : (
        <div className="flex">
          <Button
            edge="start"
            label={view.pdf.label}
            icon={FileDown}
            variant="text"
            size="sm"
            onClick={view.pdf.make}
            busy={view.pdf.busy}
            disabled={view.quote === null}
            data-testid={`${id}.pdf`}
          />
        </div>
      )}
      {problem !== null ? (
        <div data-testid={`${id}.problem`}>
          <Banner
            tone="danger"
            message={problem}
            action={
              view.problem !== null && onOpenSettings !== undefined ? (
                <Button
                  label={tsales('sales.receipt.openSettings')}
                  size="sm"
                  variant="text"
                  onClick={() => onOpenSettings('document')}
                  data-testid={`${id}.openSettings`}
                />
              ) : undefined
            }
          />
        </div>
      ) : view.note !== null ? (
        <p className="text-small text-text-muted" data-testid={`${id}.note`}>
          {view.note}
        </p>
      ) : null}
    </>
  );
}

/** "Batalkan penawaran": why, then withdrawn at once; its prices no longer hold. */
function QuoteCancelDialog({
  view,
  onClose,
  testId: id,
}: {
  readonly view: QuoteView;
  readonly onClose: () => void;
  readonly testId: string;
}): React.JSX.Element {
  useToastScope(`dialog:${id}`, { over: true });
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tsales('sales.quote.cancel')}
      closeLabel={t('core.action.close')}
      size="sm"
      banner={<ActionError errorCode={view.runner.errorCode} onDismiss={view.runner.clearError} />}
      note={view.cancelReason.trim() === '' ? tsales('sales.quote.cancelHint') : null}
      footer={
        <>
          <Button
            label={t('core.action.back')}
            variant="secondary"
            onClick={onClose}
            data-testid={`${id}.close`}
          />
          <Button
            label={tsales('sales.quote.cancel')}
            variant="danger"
            disabled={view.cancelReason.trim() === ''}
            busy={view.runner.busy}
            onClick={() => {
              void view.cancel().then((done) => {
                if (done) onClose();
              });
            }}
            data-testid={`${id}.primary`}
          />
        </>
      }
      testId={id}
    >
      <div className="flex flex-col gap-3">
        {view.quote === null ? null : (
          <p className="text-body text-text-muted">
            {`${view.quote.quoteNumber} · ${view.quote.customerName} · ${formatMoney(view.quote.total)}`}
          </p>
        )}
        <p className="text-body text-text">
          {view.quote === null ? tsales('sales.quote.cancelWhat') : quoteCancelWhat(view.quote)}
        </p>
        <TextField
          label={tsales('sales.quote.cancelReason')}
          value={view.cancelReason}
          onChange={(event) => view.setCancelReason(event.target.value)}
          autoFocus
          data-testid={`${id}.reason`}
        />
      </div>
    </Dialog>
  );
}
