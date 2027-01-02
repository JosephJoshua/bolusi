// Pelanggan on the counter PC (owner decision 2026-12-09): the store's customers in a table, last
// seen first, searched by name or number; a customer opens beside it with their servisan, what
// they bought, and the price category and bon limit they buy at, which an owner or Manajer changes
// there. The rules are the phone's (customer-page.tsx).
import { openLink } from '../../screen-kit/desktop/open-link.js';
import {
  formatDay,
  formatDayInText,
  formatMoney,
  formatPhone,
  t,
  translateErrorCode,
} from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  ChoiceList,
  ConfirmDialog,
  Fact,
  FactGrid,
  IconButton,
  LIST_PANE,
  PageHeader,
  SearchField,
  Section,
  Segmented,
  StatePanel,
  TextField,
  listPaneGrid,
  type ColumnDef,
  type Crumb,
  Tabs,
} from '@bolusi/ui-web';
import {
  Banknote,
  CalendarClock,
  Copy,
  Link2Off,
  Merge,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  SearchX,
  Send,
  ShoppingBag,
  Undo2,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { CopyablePhone } from '../../repair/desktop/parts.js';
import { ComingBookings } from '../../repair/desktop/ComingBookings.js';
import { REPAIR_PERMISSION } from '../../repair/constants.js';
import { useCustomerNote } from '../../repair/customer-note-form.js';
import { CustomerNoteDialog, CustomerNoteFact } from '../../repair/desktop/CustomerNote.js';
import { PastRepairs } from '../../repair/desktop/PastRepairs.js';
import {
  ActionError,
  QueryPanel,
  TaskDialog,
  type DiscardCopy,
  useHistoryItem,
} from '../../screen-kit/desktop/index.js';
import { DayField } from '../../screen-kit/desktop/day-field.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { whatsAppUrl } from '../../shared/whatsapp.js';
import { useOrderLinkForm, type OrderLinkForm } from '../order-link-form.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { listDownload } from '../../screen-kit/sheet.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import {
  changeView,
  everyRow,
  tableView,
  useTableView,
  viewRows,
} from '../../screen-kit/table-view.js';

import { categoryName, usePriceCategories } from '../category-settings.js';
import { MAX_BON_LIMIT } from '../constants.js';
import {
  bonLimitText,
  categoryBonOption,
  categoryBonText,
  joinedFacts,
  buyerOf,
  customerSaleLine,
  owingIds,
  customerSearch,
  foundOutside,
  useCustomerQuotes,
  customerSheet,
  customersShown,
  BON_MODES,
  BON_MODE_LABEL,
  CUSTOMERS_SHOWN_NONE,
  customersShownOptions,
  workMatching,
  CUSTOMERS_SHOWN_LABEL,
  useCustomer,
  useCustomerSales,
  useCustomers,
  useCustomerEditForm,
  useCustomerTermsForm,
  type CustomerColumn,
  type CustomersShown,
} from '../customer-page.js';
import { QUOTE_RECORD_KIND } from '../everywhere.js';
import { quoteRowDetail } from '../quote-list.js';
import { useRecordPress } from '../../screen-kit/record-links.js';
import type { CustomerListRow, CustomerRow } from '../customers.js';
import type { BillingRow } from '../billing.js';
import {
  billsCustomers,
  lastBilledDay,
  lastBilledText,
  promiseText,
  useBillings,
  useCustomerBilling,
  usePromiseForm,
  useSendBill,
} from '../billing-view.js';
import {
  bonOver,
  owedLine,
  owedTotal,
  takesPayments,
  useCustomerMoneyRuntime,
  useBillAccounts,
  useCustomerBill,
  owedBackLine,
  useCustomerBalances,
  type CustomerDebt,
} from '../customer-owed.js';
import { useBillPrint } from '../bill-document.js';
import { deskDocumentPrinter } from '../../repair/document-printer.js';
import { tm } from '../../money/i18n.js';
import type { KasOpenTarget } from '../../money/kas.js';
import { MoneyRuntimeProvider } from '../../money/runtime.js';
import { ReceiveDebtDialog } from '../../money/desktop/KasDialogs.js';
import { reachable } from '../../repair/contact.js';
import { depositAccess } from '../customer-deposit.js';
import type { MoneyDone } from '../../money/receive-debt.js';
import { DepositDialog } from './CustomerDeposit.js';
import { ProofDialog } from './ProofDialog.js';
import { KtpDialog, KtpFact, KtpViewDialog } from './CustomerKtp.js';
import { useCanAddCustomer, useNewCustomer } from '../sale.js';
import { NewCustomerFields } from './NewCustomerFields.js';
import { SameNumber } from './SameNumber.js';
import { useRepairRuntime } from '../../repair/runtime.js';
import type { FollowUpRow } from '../../repair/follow-ups.js';
import { useFollowUps } from '../../repair/follow-ups-view.js';
import { tn } from '../../repair/i18n.js';

import type { SendOutcome } from '../../shared/whatsapp.js';
import { tsales } from '../i18n.js';
import {
  joinAsk,
  joinedLine,
  joinOptionFacts,
  useJoinCustomers,
  useJoinPicker,
} from '../join-customers.js';
import type { JoinedRecord } from '../../repair/queries.js';
import type { PriceCategoryRow, SaleCustomerRow } from '../queries.js';
import { MoreMenu } from '../../screen-kit/desktop/more-menu.js';
import { PaneActions } from '../../screen-kit/desktop/pane-actions.js';

const NO_FACETS: Readonly<Record<string, never>> = {};
/** A pane row that opens what it names: the whole line is the target. */
const ROW_BUTTON =
  '-mx-2 flex w-[calc(100%+1rem)] cursor-pointer items-start gap-4 rounded-sm px-2 py-2 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none';
const NO_DEBTS: readonly CustomerDebt[] = [];
const NO_CATEGORIES: readonly PriceCategoryRow[] = [];
const NO_FOLLOW_UPS: readonly FollowUpRow[] = [];
const NO_BILLINGS: readonly BillingRow[] = [];
const testId = 'sales.desk.customers';
/**
 * WhatsApp on the PC opens in the browser, which needs internet: without it nothing opens, so that
 * nothing is recorded as sent.
 */
const openedLink = (url: string): Promise<void> => {
  if (!navigator.onLine) return Promise.reject(new Error('offline'));
  openLink(url);
  return Promise.resolve();
};

export interface CustomersPageProps {
  readonly place: { readonly title: string; readonly trail: readonly Crumb[] };
  /** Opens one of the customer's servisan on the board. */
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  /** Opens one of their purchases in Riwayat penjualan, on its day. */
  readonly onOpenSale?: ((saleId: string, soldAt: number) => void) | undefined;
  /** The customer shown as the page opens (a sale's buyer). */
  readonly openCustomerId?: string | undefined;
  /** The list the page opens on: those who have not paid, from "Tagih bon pelanggan". */
  readonly openList?: CustomersShown | undefined;
  /** Starts a sale to the customer at Jual; absent where this PC does not sell. */
  readonly onSell?: ((customer: SaleCustomerRow) => void) | undefined;
  /** Takes in a phone of theirs; absent where this person takes none in. */
  readonly onNewServisan?: ((customer: SaleCustomerRow) => void) | undefined;
  /** Opens Kas, on giving back money or on its board; absent where this PC shows no Kas. */
  readonly onOpenKas?: ((target: KasOpenTarget | null) => void) | undefined;
}

function nameOf(categories: readonly PriceCategoryRow[], categoryId: string): string {
  const category = categories.find((one) => one.id === categoryId);
  return category === undefined ? tsales('sales.category.umum') : categoryName(category);
}

export function CustomersPage({
  place,
  onOpenTicket,
  onOpenSale,
  openCustomerId,
  openList = 'all',
  onSell,
  onNewServisan,
  onOpenKas,
}: CustomersPageProps): React.JSX.Element {
  const synonyms = useShopSynonyms();
  const [retry, setRetry] = useState(0);
  const query = useCustomers(retry);
  const categoryQuery = usePriceCategories();
  const categories = categoryQuery.status === 'ready' ? categoryQuery.data : NO_CATEGORIES;
  const [view, setView] = useTableView('sales.customers', () =>
    tableView<Readonly<Record<string, never>>, CustomerColumn>(NO_FACETS),
  );
  const [selectedId, setSelectedId] = useState<string | null>(openCustomerId ?? null);
  // Once, as another place opens a customer or a list here: what was searched before is not theirs.
  useEffect(() => {
    if ((openCustomerId !== undefined || openList !== 'all') && view.text !== '') {
      setView(changeView(view, { text: '' }));
    }
  }, []);
  const canAdd = useCanAddCustomer();
  const [adding, setAdding] = useState(false);
  const how = useMemo(() => customerSearch(), []);
  const [which, setWhich] = useState<CustomersShown>(openList);
  const everyone = query.status === 'ready' ? query.data : null;
  const all = useMemo(
    () => (everyone === null ? null : customersShown(everyone, which)),
    [everyone, which],
  );
  const followUps = useFollowUps(Date.now);
  // The last message did not open for want of internet.
  const [unsent, setUnsent] = useState(false);
  const { say } = useDoneNote<string>((text) => text);
  const sent = (outcome: SendOutcome, note: string): void => {
    setUnsent(outcome === 'unopened');
    if (outcome === 'sent') say(note);
  };
  const dueRows = followUps.query.status === 'ready' ? followUps.query.data : NO_FOLLOW_UPS;
  const billings = useBillings(Date.now);
  const billRows = billings.query.status === 'ready' ? billings.query.data : NO_BILLINGS;
  const choices = customersShownOptions(everyone, which, {
    followUp: dueRows.length,
    toBill: billRows.length,
  });
  const [followUpView, setFollowUpView] = useTableView('sales.followUps', () =>
    tableView<Readonly<Record<string, never>>, string>(NO_FACETS),
  );
  const dueShown = useMemo(
    () => workMatching(dueRows, everyone, view.text, synonyms),
    [dueRows, everyone, view.text, synonyms],
  );
  const [billView, setBillView] = useTableView('sales.toBill', () =>
    tableView<Readonly<Record<string, never>>, string>(NO_FACETS),
  );
  const billShown = useMemo(
    () => workMatching(billRows, everyone, view.text, synonyms),
    [billRows, everyone, view.text, synonyms],
  );
  const lead =
    choices.length > 1 ? (
      <Tabs
        label={tsales('sales.customerList.shown')}
        items={choices.map((value) => ({
          value,
          label: tsales(CUSTOMERS_SHOWN_LABEL[value]),
          // The two worklists say how many wait, as a board's queues do.
          count:
            value === 'toBill'
              ? billRows.length
              : value === 'followUp'
                ? dueRows.length
                : undefined,
        }))}
        value={which}
        onChange={setWhich}
        testId={`${testId}.shown`}
      />
    ) : undefined;
  const followUpColumns = useMemo(
    (): ColumnDef<FollowUpRow, unknown>[] => [
      {
        id: 'name',
        header: tsales('sales.customerList.col.name'),
        meta: { track: 'minmax(180px, 2fr)' },
        cell: ({ row }) => (
          <span className="flex min-w-0 flex-col">
            <span className="break-words text-body font-semibold text-text">
              {row.original.customerName}
            </span>
            <span className="text-small text-text-muted">
              {formatPhone(row.original.customerPhone)}
            </span>
          </span>
        ),
      },
      {
        id: 'reason',
        header: tsales('sales.customerList.col.followUp'),
        // Wide enough for the longest chip, "Garansi berakhir 3 hari lagi", on one line.
        meta: { track: 'minmax(250px, 2fr)' },
        cell: ({ row }) => (
          <Chip
            label={followUps.reason(row.original)}
            icon={row.original.kind === 'warranty' ? CalendarClock : Wrench}
            tone={row.original.kind === 'warranty' ? 'warning' : 'neutral'}
          />
        ),
      },
      {
        id: 'repair',
        header: tsales('sales.customerList.col.repair'),
        meta: { track: 'minmax(180px, 2fr)', fold: 1 },
        cell: ({ row }) => (
          <span className="flex min-w-0 flex-col">
            <span className="break-words text-body text-text">{row.original.device}</span>
            <span className="text-small text-text-muted">{row.original.ticketNumber}</span>
          </span>
        ),
      },
      {
        id: 'returnedAt',
        header: tsales('sales.customerList.col.pickedUp'),
        meta: { track: '120px', align: 'end', fold: 2 },
        cell: ({ row }) => <span className="tabular">{formatDay(row.original.returnedAt)}</span>,
      },
      {
        id: 'send',
        header: '',
        meta: { track: '160px', align: 'end' },
        cell: ({ row }) => (
          <Button
            size="sm"
            icon={MessageCircle}
            label={tn('repair.followUp.send')}
            disabled={followUps.runner.busy}
            onClick={(event) => {
              event.stopPropagation();
              void followUps
                .send(row.original, openedLink)
                .then((outcome) =>
                  sent(
                    outcome,
                    tsales('sales.customerList.messageSent', { name: row.original.customerName }),
                  ),
                );
            }}
            data-testid={`${testId}.followUps.send.${row.original.ticketId}.${row.original.kind}`}
          />
        ),
      },
    ],
    [followUps],
  );
  const billColumns = useMemo(
    (): ColumnDef<BillingRow, unknown>[] => [
      {
        id: 'name',
        header: tsales('sales.customerList.col.name'),
        meta: { track: 'minmax(140px, 2fr)' },
        cell: ({ row }) => (
          <span className="flex min-w-0 flex-col">
            <span className="break-words text-body font-semibold text-text">
              {row.original.name}
            </span>
            {row.original.phone === null ? null : (
              <span className="text-small text-text-muted">{formatPhone(row.original.phone)}</span>
            )}
          </span>
        ),
      },
      {
        id: 'reason',
        header: tsales('sales.customerList.col.followUp'),
        // Wide enough for "Rp 1.350.000 lewat jatuh tempo 120 hari" on one line.
        meta: { track: 'minmax(310px, 2fr)' },
        cell: ({ row }) => {
          const { label, tone } = billings.reason(row.original);
          return <Chip label={label} icon={CalendarClock} tone={tone} />;
        },
      },
      {
        id: 'sent',
        header: tsales('sales.billing.last'),
        meta: { track: 'minmax(150px, 1fr)', fold: 1 },
        cell: ({ row }) => (
          <span className="flex min-w-0 flex-col">
            <span className="text-body text-text">{lastBilledDay(row.original)}</span>
            {row.original.sentByName === null ? null : (
              <span className="break-words text-small text-text-muted">
                {row.original.sentByName}
              </span>
            )}
          </span>
        ),
      },
      {
        id: 'owed',
        header: tsales('sales.customerList.col.owed'),
        meta: { track: '136px', align: 'end', fold: 3 },
        cell: ({ row }) => <span className="tabular">{formatMoney(row.original.owed)}</span>,
      },
      {
        id: 'send',
        header: '',
        // Folds beside an open customer, whose page sends the bill too.
        meta: { track: '160px', align: 'end', fold: 2 },
        cell: ({ row }) => {
          const bill = billings.bill(row.original);
          if (row.original.phone === null) {
            return (
              <span className="text-small text-text-muted">
                {tsales('sales.customerList.noPhone')}
              </span>
            );
          }
          return bill === null ? null : (
            <Button
              size="sm"
              icon={MessageCircle}
              label={tsales('sales.customerList.sendBill')}
              disabled={billings.runner.busy}
              onClick={(event) => {
                event.stopPropagation();
                void billings
                  .send(row.original.customerId, bill, openedLink)
                  .then((outcome) =>
                    sent(
                      outcome,
                      tsales('sales.customerList.billSent', { name: row.original.name }),
                    ),
                  );
              }}
              data-testid={`${testId}.toBill.send.${row.original.customerId}`}
            />
          );
        },
      },
    ],
    [billings],
  );
  const shown = useMemo(
    () => (all === null ? { rows: [], total: 0 } : viewRows(all, view, how, synonyms)),
    [all, view, how, synonyms],
  );

  // Searched inside a narrowed list that has no match, while other customers do match.
  const outside = useMemo(
    () => foundOutside(everyone, which, view.text, synonyms),
    [everyone, which, view.text, synonyms],
  );
  const searchAll =
    outside === null ? undefined : (
      <StatePanel
        icon={SearchX}
        title={outside}
        action={
          <Button
            label={tsales('sales.customerList.searchAll')}
            onClick={() => setWhich('all')}
            data-testid={`${testId}.searchAll`}
          />
        }
        testId={`${testId}.outside`}
      />
    );

  const columns = useMemo(
    (): ColumnDef<CustomerListRow, unknown>[] => [
      {
        id: 'name',
        header: tsales('sales.customerList.col.name'),
        enableSorting: true,
        meta: { track: 'minmax(200px, 3fr)' },
        cell: ({ row }) => (
          <span
            className={`flex min-w-0 flex-col ${row.original.joined.length > 0 ? 'py-1.5' : ''}`}
          >
            <span className="break-words text-body font-semibold text-text">
              {row.original.name}
            </span>
            {row.original.phone === null ? null : (
              <span className="text-small text-text-muted">{formatPhone(row.original.phone)}</span>
            )}
            {joinedFacts(row.original).map((names) => (
              <span key={names} className="break-words text-small text-text-muted">
                {names}
              </span>
            ))}
          </span>
        ),
      },
      {
        id: 'category',
        header: tsales('sales.customerList.col.category'),
        meta: { track: 'minmax(120px, 1fr)', fold: 1 },
        cell: ({ row }) => nameOf(categories, row.original.categoryId),
      },
      {
        id: 'repairs',
        header: tsales('sales.customerList.col.repairs'),
        enableSorting: true,
        meta: { track: '104px', align: 'end', fold: 3 },
        cell: ({ row }) => <span className="tabular">{row.original.repairs}</span>,
      },
      {
        id: 'purchases',
        header: tsales('sales.customerList.col.purchases'),
        enableSorting: true,
        meta: { track: '104px', align: 'end', fold: 2 },
        cell: ({ row }) => <span className="tabular">{row.original.purchases}</span>,
      },
      {
        id: 'owed',
        header: tsales('sales.customerList.col.owed'),
        enableSorting: true,
        // Beside an open customer, the titipan asked for stands before what is owed.
        meta: { track: '136px', align: 'end', ...(which === 'deposit' ? { fold: 1 } : {}) },
        cell: ({ row }) =>
          row.original.owed === 0 ? null : row.original.bonOwed > row.original.bonLimit ? (
            // Said in words too, not by colour alone.
            <span
              className="flex flex-col items-end text-warning"
              title={bonOver(row.original) ?? ''}
            >
              <span className="tabular font-semibold">{formatMoney(row.original.owed)}</span>
              <span className="text-small">{tsales('sales.customerList.bonOverShort')}</span>
            </span>
          ) : (
            <span className="tabular">{formatMoney(row.original.owed)}</span>
          ),
      },
      {
        id: 'deposit',
        header: tsales('sales.customerList.col.deposit'),
        enableSorting: true,
        // Folds last: beside an open customer the list keeps what is owed and when they last came,
        // unless the list is narrowed to deposits, when the deposit is the point of every row.
        meta: { track: '136px', align: 'end', ...(which === 'deposit' ? {} : { fold: 4 }) },
        cell: ({ row }) =>
          row.original.deposit === 0 ? null : (
            <span className="tabular">{formatMoney(row.original.deposit)}</span>
          ),
      },
      {
        id: 'lastAt',
        header: tsales('sales.customerList.col.lastAt'),
        enableSorting: true,
        meta: { track: '136px', align: 'end', fold: 5 },
        cell: ({ row }) => <span className="tabular">{formatDay(row.original.lastAt)}</span>,
      },
    ],
    [categories, which],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <PageHeader
        title={place.title}
        trail={place.trail}
        trailLabel={t('core.nav.trail')}
        actions={
          canAdd ? (
            <Button
              label={tsales('sales.customers.add')}
              variant="secondary"
              icon={Plus}
              onClick={() => setAdding(true)}
              data-testid={`${testId}.add`}
            />
          ) : undefined
        }
      >
        <SearchField
          value={view.text}
          onChange={(text) => setView(changeView(view, { text }))}
          placeholder={tsales('sales.customerList.search')}
          label={t('core.action.search')}
          clearLabel={t('core.table.clearSearch')}
          shortcut="/"
          className="w-full max-w-[520px]"
          testId={`${testId}.search`}
        />
      </PageHeader>
      {adding ? (
        <NewDialog
          searched={view.text}
          onClose={() => setAdding(false)}
          onDone={(id) => {
            setAdding(false);
            setSelectedId(id);
          }}
        />
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col @container">
        <div className={listPaneGrid(selectedId !== null)}>
          <div className="flex min-h-0 min-w-0 flex-col">
            {which === 'followUp' ? (
              <TableFrame
                view={{ ...followUpView, text: view.text }}
                onViewChange={setFollowUpView}
                rows={dueShown}
                total={followUps.query.status === 'ready' ? dueShown.length : null}
                loading={followUps.query.status === 'loading'}
                columns={followUpColumns}
                lockedColumns={['name', 'send']}
                getRowId={(row) => `${row.ticketId}:${row.kind}`}
                lead={lead}
                paged={false}
                filtered
                download={null}
                onResetFilters={() => {
                  setWhich('all');
                  setView(changeView(view, { text: '' }));
                }}
                selectedId={
                  selectedId === null
                    ? null
                    : (() => {
                        const row = dueShown.find((one) => one.customerId === selectedId);
                        return row === undefined ? null : `${row.ticketId}:${row.kind}`;
                      })()
                }
                onSelect={(row) => setSelectedId(row.customerId)}
                empty={
                  <StatePanel
                    icon={Users}
                    title={
                      dueRows.length > 0
                        ? t('core.status.noMatches')
                        : tsales('sales.customerList.noneFollowUp')
                    }
                  />
                }
                problem={
                  followUps.query.status === 'error' ? (
                    <StatePanel
                      icon={SearchX}
                      title={tsales('sales.customers.loadFailed')}
                      action={<Button label={t('core.action.retry')} onClick={followUps.retry} />}
                    />
                  ) : unsent ? (
                    <Banner tone="danger" message={tsales('sales.customerList.offline')} />
                  ) : followUps.runner.errorCode !== null ? (
                    <Banner
                      tone="danger"
                      message={translateErrorCode(followUps.runner.errorCode)}
                    />
                  ) : dueShown.length === 0 ? (
                    searchAll
                  ) : undefined
                }
                label={tsales('sales.customerList.showFollowUp')}
                testId={`${testId}.followUps`}
              />
            ) : which === 'toBill' ? (
              <TableFrame
                view={{ ...billView, text: view.text }}
                onViewChange={setBillView}
                rows={billShown}
                total={billings.query.status === 'ready' ? billShown.length : null}
                loading={billings.query.status === 'loading'}
                columns={billColumns}
                lockedColumns={['name']}
                getRowId={(row) => row.customerId}
                lead={lead}
                paged={false}
                filtered
                download={null}
                onResetFilters={() => {
                  setWhich('all');
                  setView(changeView(view, { text: '' }));
                }}
                selectedId={selectedId}
                onSelect={(row) => setSelectedId(row.customerId)}
                empty={
                  <StatePanel
                    icon={Users}
                    title={
                      billRows.length > 0
                        ? t('core.status.noMatches')
                        : tsales('sales.customerList.noneToBill')
                    }
                  />
                }
                problem={
                  billings.query.status === 'error' ? (
                    <StatePanel
                      icon={SearchX}
                      title={tsales('sales.customers.loadFailed')}
                      action={<Button label={t('core.action.retry')} onClick={billings.retry} />}
                    />
                  ) : unsent ? (
                    <Banner tone="danger" message={tsales('sales.customerList.offline')} />
                  ) : billings.runner.errorCode !== null ? (
                    <Banner tone="danger" message={translateErrorCode(billings.runner.errorCode)} />
                  ) : billShown.length === 0 ? (
                    searchAll
                  ) : undefined
                }
                label={tsales('sales.customerList.showToBill')}
                testId={`${testId}.toBill`}
              />
            ) : (
              <TableFrame
                view={view}
                onViewChange={setView}
                rows={shown.rows}
                total={all === null ? null : shown.total}
                loading={query.status === 'loading'}
                columns={columns}
                lockedColumns={['name']}
                getRowId={(row) => row.id}
                filtered={which !== 'all'}
                lead={lead}
                download={
                  all === null
                    ? null
                    : listDownload(customerSheet(place.title, categories), () =>
                        Promise.resolve(viewRows(all, everyRow(view), how, synonyms).rows),
                      )
                }
                onResetFilters={() => {
                  setWhich('all');
                  setView(changeView(view, { text: '' }));
                }}
                selectedId={selectedId}
                onSelect={(row) => setSelectedId(row.id)}
                empty={
                  <StatePanel
                    icon={Users}
                    title={
                      all !== null && all.length > 0
                        ? t('core.status.noMatches')
                        : everyone !== null && everyone.length > 0
                          ? tsales(CUSTOMERS_SHOWN_NONE[which])
                          : tsales('sales.customerList.empty')
                    }
                    hint={
                      canAdd && everyone?.length === 0
                        ? tsales('sales.customerList.emptyHint')
                        : undefined
                    }
                  />
                }
                problem={
                  query.status === 'error' ? (
                    <StatePanel
                      icon={SearchX}
                      title={tsales('sales.customers.loadFailed')}
                      action={
                        <Button
                          label={t('core.action.retry')}
                          onClick={() => setRetry((n) => n + 1)}
                        />
                      }
                    />
                  ) : shown.total === 0 ? (
                    searchAll
                  ) : undefined
                }
                label={place.title}
                testId={`${testId}.table`}
              />
            )}
          </div>
          {selectedId === null ? null : (
            <div className={LIST_PANE}>
              <CustomerPane
                key={selectedId}
                customerId={selectedId}
                categories={categories}
                onClose={() => setSelectedId(null)}
                onOpenTicket={onOpenTicket}
                onOpenSale={onOpenSale}
                onSell={onSell}
                onNewServisan={onNewServisan}
                onOpenKas={onOpenKas}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CustomerPane({
  customerId,
  categories,
  onClose,
  onOpenTicket,
  onOpenSale,
  onSell,
  onNewServisan,
  onOpenKas,
}: {
  readonly customerId: string;
  readonly categories: readonly PriceCategoryRow[];
  readonly onClose: () => void;
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  readonly onOpenSale?: ((saleId: string, soldAt: number) => void) | undefined;
  readonly onSell?: ((customer: SaleCustomerRow) => void) | undefined;
  /** Takes in a phone of theirs; absent where this person takes none in. */
  readonly onNewServisan?: ((customer: SaleCustomerRow) => void) | undefined;
  readonly onOpenKas?: ((target: KasOpenTarget | null) => void) | undefined;
}): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const query = useCustomer(customerId, retry);
  const form = useCustomerTermsForm(customerId);
  const edit = useCustomerEditForm();
  const sales = useCustomerSales(customerId);
  const quotes = useCustomerQuotes(query.status === 'ready' ? query.data : null, Date.now);
  const pressRecord = useRecordPress();
  const name = query.status === 'ready' && query.data !== null ? query.data.name : '';
  const balances = useCustomerBalances(customerId, name);
  const owedRows = balances.status === 'ready' ? balances.data.owed : NO_DEBTS;
  const owedBack = balances.status === 'ready' ? balances.data.owedBack : NO_DEBTS;
  const repair = useRepairRuntime();
  const { hasPermission } = repair;
  const canTake = takesPayments(hasPermission);
  const found = query.status === 'ready' ? query.data : null;
  const canLeave = found !== null && reachable([found, ...found.joined]);
  const owing = useMemo(() => owingIds(owedRows), [owedRows]);
  const payTo = useBillAccounts();
  const written = useCustomerBill(found, owedRows, payTo);
  const bill = billsCustomers(hasPermission) ? written : null;
  const billing = useCustomerBilling(customerId, Date.now);
  const sending = useSendBill();
  const [unsent, setUnsent] = useState(false);
  const printer = useMemo(() => deskDocumentPrinter(repair), [repair]);
  const paper = useBillPrint(printer, found, owedRows, payTo, Date.now);
  const now = Date.now();
  const owes = canTake && owedRows.length > 0;
  const money = useCustomerMoneyRuntime();
  // Which debts the payment opened on; what each still owes stays live in it.
  const [paid, setPaid] = useState<MoneyDone | null>(null);
  const [paying, setPaying] = useState<readonly CustomerDebt[] | null>(null);
  const [task, setTask] = useState<
    | 'none'
    | 'category'
    | 'bon'
    | 'edit'
    | 'note'
    | 'promise'
    | 'join'
    | 'depositTake'
    | 'depositBack'
    | 'ktp'
    | 'ktpView'
  >('none');
  const deposits = depositAccess(repair);
  const { note, say } = useDoneNote<string>((text) => text);
  const link = useOrderLinkForm(query.status === 'ready' ? query.data : null);
  const [linkAsk, setLinkAsk] = useState<'replace' | 'off' | null>(null);
  const joining = useJoinCustomers();
  const [joinFind, setJoinFind] = useState('');
  const openJoin = (find: string): void => {
    joining.runner.clearError();
    say(null);
    setJoinFind(find);
    setTask('join');
  };
  // The joined record asked to stand on its own again.
  const [parting, setParting] = useState<JoinedRecord | null>(null);
  const pane = `${testId}.pane`;
  const historyItem = useHistoryItem(`${pane}.history`);
  const noted = useCustomerNote(customerId);
  const customerNote = noted.status === 'ready' ? noted.data : null;
  // Beside who they are once it says something; until then it waits with their other settings.
  const noteFact = (
    <CustomerNoteFact
      note={customerNote}
      onChange={
        hasPermission(REPAIR_PERMISSION.intake)
          ? () => {
              say(null);
              setTask('note');
            }
          : undefined
      }
      testId={`${pane}.note`}
    />
  );

  return (
    <section
      aria-label={
        query.status === 'ready' && query.data !== null
          ? query.data.name
          : tsales('sales.customerList.title')
      }
      data-testid={pane}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col focus:outline-none"
    >
      <QueryPanel query={query} onRetry={() => setRetry((n) => n + 1)}>
        {(row) =>
          row === null ? (
            <StatePanel
              icon={SearchX}
              title={tsales('sales.customerList.notFound')}
              action={<Button label={t('core.action.close')} onClick={onClose} />}
              testId={`${pane}.missing`}
            />
          ) : (
            <>
              <header className="border-b border-border px-6 pb-4 pt-4">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <h2 className="break-words text-title font-bold text-text">{row.name}</h2>
                    {row.phone === null ? (
                      <p className="text-body text-text-muted">
                        {tsales('sales.customerList.noPhone')}
                        {!edit.canEdit && deposits.take ? (
                          <span className="block text-small" data-testid={`${pane}.noPhoneAsk`}>
                            {tsales('sales.customerList.noPhoneAsk')}
                          </span>
                        ) : null}
                      </p>
                    ) : (
                      <CopyablePhone phone={row.phone} testId={`${pane}.phone`} />
                    )}
                  </div>
                  <MoreMenu
                    size="sm"
                    items={[
                      ...(onNewServisan !== undefined && owes
                        ? [
                            {
                              key: 'newServisan',
                              label: tn('repair.action.newIntake'),
                              icon: Wrench,
                              onSelect: () => onNewServisan(buyerOf(row)),
                              testId: `${pane}.newServisan`,
                            },
                          ]
                        : []),
                      ...(edit.canEdit
                        ? [
                            {
                              key: 'edit',
                              label: tsales('sales.customerList.edit'),
                              icon: Pencil,
                              onSelect: () => {
                                edit.start(row);
                                say(null);
                                setTask('edit');
                              },
                              testId: `${pane}.edit`,
                            },
                          ]
                        : []),
                      ...(joining.canJoin
                        ? [
                            {
                              key: 'join',
                              label: tsales('sales.join.action'),
                              icon: Merge,
                              onSelect: () => openJoin(''),
                              testId: `${pane}.join`,
                            },
                          ]
                        : []),
                      ...historyItem({ id: row.id, name: row.name }),
                    ]}
                    testId={`${pane}.more`}
                  />
                  <IconButton
                    icon={X}
                    label={t('core.action.close')}
                    onClick={onClose}
                    className="-mr-2"
                    data-testid={`${pane}.close`}
                  />
                </div>
                <p className="mb-3 text-small text-text-muted">
                  {tsales('sales.customerList.customerSince', {
                    date: formatDayInText(row.createdAt),
                  })}
                </p>
                {/* What they owe is taken first; else selling to them is the likeliest. */}
                <PaneActions>
                  {owes ? (
                    <Button
                      variant="primary"
                      icon={Banknote}
                      label={tsales('sales.customerList.pay')}
                      onClick={() => {
                        say(null);
                        setPaying(owedRows);
                      }}
                      data-testid={`${pane}.pay`}
                    />
                  ) : null}
                  {onSell === undefined ? null : (
                    <Button
                      variant={owes ? 'secondary' : 'primary'}
                      icon={ShoppingBag}
                      label={tsales('sales.customerList.sellShort')}
                      aria-label={tsales('sales.customerList.sell')}
                      onClick={() => onSell(buyerOf(row))}
                      data-testid={`${pane}.sell`}
                    />
                  )}
                  {/* With money to take it waits in "Lainnya", so the steps stay on one line. */}
                  {onNewServisan === undefined || owes ? null : (
                    <Button
                      icon={Wrench}
                      label={tn('repair.action.newIntake')}
                      onClick={() => onNewServisan(buyerOf(row))}
                      data-testid={`${pane}.newServisan`}
                    />
                  )}
                </PaneActions>
              </header>
              <div className="min-h-0 flex-1 scroll-pane-6">
                <div className="flex flex-col gap-8 pb-10 pt-4">
                  {note === null ? null : (
                    <Banner
                      tone="success"
                      message={note}
                      onDismiss={() => say(null)}
                      dismissLabel={t('core.action.close')}
                    />
                  )}
                  <ActionError
                    errorCode={joining.runner.errorCode}
                    onDismiss={joining.runner.clearError}
                  />
                  {unsent ? (
                    <Banner tone="danger" message={tsales('sales.customerList.offline')} />
                  ) : null}
                  <ActionError
                    errorCode={sending.runner.errorCode}
                    onDismiss={sending.runner.clearError}
                  />
                  <ActionError
                    errorCode={link.runner.errorCode}
                    onDismiss={link.runner.clearError}
                  />
                  {customerNote === null ? null : <FactGrid>{noteFact}</FactGrid>}
                  {owedRows.length === 0 ? null : (
                    <Section
                      title={tsales('sales.customerList.owed')}
                      action={
                        bill === null && paper === null ? undefined : (
                          <span className="flex gap-4">
                            {paper === null ? null : (
                              <Button
                                label={tsales('sales.bill.paper.print')}
                                variant="text"
                                edge="end"
                                busy={paper.printing}
                                onClick={paper.print}
                                data-testid={`${pane}.printBill`}
                              />
                            )}
                            {bill === null ? null : (
                              <Button
                                label={tsales('sales.customerList.sendBill')}
                                variant="text"
                                edge="end"
                                disabled={sending.runner.busy}
                                onClick={() =>
                                  void sending.send(row.id, bill, openedLink).then((outcome) => {
                                    setUnsent(outcome === 'unopened');
                                    if (outcome === 'sent') {
                                      say(
                                        tsales('sales.customerList.billSent', {
                                          name: row.name,
                                        }),
                                      );
                                    }
                                  })
                                }
                                data-testid={`${pane}.sendBill`}
                              />
                            )}
                          </span>
                        )
                      }
                      testId={`${pane}.owed`}
                    >
                      {bonOver(row) === null ? null : (
                        <span
                          className="mt-1 block text-small font-semibold text-warning"
                          data-testid={`${pane}.owes`}
                        >
                          {bonOver(row)}
                        </span>
                      )}
                      <ul className="divide-y divide-border">
                        {owedRows.length > 1 ? (
                          <li className="flex items-start gap-4 py-2">
                            <span className="flex-1 text-body font-semibold text-text">
                              {tsales('sales.customerList.owedTotal')}
                            </span>
                            <span
                              className="tabular whitespace-nowrap text-body font-semibold text-text"
                              data-testid={`${pane}.owed.total`}
                            >
                              {formatMoney(owedTotal(owedRows))}
                            </span>
                          </li>
                        ) : null}
                        {owedRows.map((debt) => {
                          const line = owedLine(debt, now);
                          const body = (
                            <>
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="break-words text-body text-text">
                                  {line.label}
                                </span>
                                <span
                                  className={`text-small ${line.overdue ? 'font-semibold text-danger' : 'text-text-muted'}`}
                                >
                                  {line.detail}
                                </span>
                              </span>
                              <span className="tabular whitespace-nowrap text-body font-semibold text-text">
                                {formatMoney(debt.balance)}
                              </span>
                            </>
                          );
                          const ticketId = line.ticketId;
                          const saleId = line.saleId;
                          const opens =
                            saleId !== null && onOpenSale !== undefined
                              ? () => onOpenSale(saleId, debt.since)
                              : ticketId !== null && onOpenTicket !== undefined
                                ? () => onOpenTicket(ticketId)
                                : null;
                          return (
                            <li
                              key={debt.documentId}
                              data-testid={`${pane}.owed.row.${debt.documentId}`}
                            >
                              {opens === null ? (
                                <div className="flex items-start gap-4 py-2">{body}</div>
                              ) : (
                                <button type="button" onClick={opens} className={ROW_BUTTON}>
                                  {body}
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                      {billing === null ? null : (
                        <FactGrid>
                          <Fact
                            label={tsales('sales.billing.promise')}
                            value={
                              billing.broken ? (
                                <>
                                  {promiseText(billing)}
                                  <span className="block text-small text-danger">
                                    {tsales('sales.billing.promisePast')}
                                  </span>
                                </>
                              ) : (
                                promiseText(billing)
                              )
                            }
                            action={
                              <Button
                                variant="text"
                                label={
                                  billing.promisedOn === null
                                    ? tsales('sales.billing.promiseNote')
                                    : tsales('sales.customerList.change')
                                }
                                aria-label={tsales('sales.billing.promiseNoteFull')}
                                onClick={() => {
                                  say(null);
                                  setTask('promise');
                                }}
                                data-testid={`${pane}.promise.change`}
                              />
                            }
                            wide
                            testId={`${pane}.promise`}
                          />
                          <Fact
                            label={tsales('sales.billing.last')}
                            value={lastBilledText(billing)}
                            wide
                            testId={`${pane}.lastBilled`}
                          />
                        </FactGrid>
                      )}
                    </Section>
                  )}
                  {owedBack.length === 0 ? null : (
                    <Section title={tm('money.kas.owedBack')} testId={`${pane}.owedBack`}>
                      <ul className="divide-y divide-border">
                        {owedBack.map((credit) => {
                          const line = owedBackLine(credit, hasPermission);
                          const body = (
                            <>
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="break-words text-body text-text">
                                  {line.label}
                                </span>
                                <span
                                  className={`text-small font-semibold ${line.note !== null ? 'text-warning' : line.inKas === null ? 'text-text-muted' : 'text-primary'}`}
                                >
                                  {line.note ?? line.detail}
                                </span>
                              </span>
                              <span className="tabular whitespace-nowrap text-body font-semibold text-text">
                                {formatMoney(line.amount)}
                              </span>
                            </>
                          );
                          return (
                            <li key={line.id} data-testid={`${pane}.owedBack.row.${line.id}`}>
                              {onOpenKas === undefined ? (
                                <div className="flex items-start gap-4 py-2">{body}</div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => onOpenKas(line.inKas)}
                                  className={ROW_BUTTON}
                                >
                                  {body}
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </Section>
                  )}
                  {quotes.length === 0 ? null : (
                    <Section title={tsales('sales.quotes.title')} testId={`${pane}.quotes`}>
                      <ul className="divide-y divide-border">
                        {quotes.map((quote) => {
                          const body = (
                            <>
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="break-words text-body text-text">
                                  {quote.quoteNumber}
                                </span>
                                <span className="text-small text-text-muted">
                                  {quoteRowDetail(quote)}
                                </span>
                              </span>
                              <span className="tabular whitespace-nowrap text-body font-semibold text-text">
                                {formatMoney(quote.total)}
                              </span>
                            </>
                          );
                          const opens = pressRecord({
                            kind: QUOTE_RECORD_KIND,
                            id: quote.id,
                            at: quote.writtenAt,
                          });
                          return (
                            <li key={quote.id} data-testid={`${pane}.quotes.row.${quote.id}`}>
                              {opens === undefined ? (
                                <div className="flex items-start gap-4 py-2">{body}</div>
                              ) : (
                                <button type="button" onClick={opens} className={ROW_BUTTON}>
                                  {body}
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </Section>
                  )}
                  {/* Money is left only by someone the store can reach. */}
                  {canLeave && row.deposit > 0 ? (
                    <Section title={tsales('sales.deposit.left')} testId={`${pane}.deposits`}>
                      <p
                        className="tabular text-heading font-bold text-text"
                        data-testid={`${pane}.deposit`}
                      >
                        {formatMoney(row.deposit)}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
                        {deposits.take ? (
                          <Button
                            label={tsales('sales.deposit.take')}
                            onClick={() => {
                              say(null);
                              setTask('depositTake');
                            }}
                            data-testid={`${pane}.deposit.take`}
                          />
                        ) : null}
                        {deposits.giveBack ? (
                          <Button
                            label={tsales('sales.deposit.giveBack')}
                            onClick={() => {
                              say(null);
                              setTask('depositBack');
                            }}
                            data-testid={`${pane}.deposit.back`}
                          />
                        ) : null}
                      </div>
                    </Section>
                  ) : null}
                  <ComingBookings
                    records={[row, ...row.joined]}
                    now={Date.now}
                    testId={`${pane}.bookings`}
                  />
                  <PastRepairs
                    customerId={row.id}
                    ticketId=""
                    title={tsales('sales.customerList.servisan')}
                    owing={owing}
                    onOpenTicket={onOpenTicket}
                    testId={`${pane}.repairs`}
                  />
                  {sales.status === 'ready' && sales.data.length > 0 ? (
                    <Section title={tsales('sales.customerList.bought')} testId={`${pane}.sales`}>
                      <ul className="divide-y divide-border">
                        {sales.data.map((sale) => {
                          const line = customerSaleLine(sale);
                          const body = (
                            <>
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="break-words text-body text-text">
                                  {line.label}
                                </span>
                                <span className="text-small text-text-muted">{line.detail}</span>
                                {owing.has(line.id) ? (
                                  <span className="text-small font-semibold text-warning">
                                    {tsales('sales.customerList.owed')}
                                  </span>
                                ) : null}
                              </span>
                              <span className="flex flex-col items-end gap-1">
                                <span className="tabular whitespace-nowrap text-body text-text-muted">
                                  {formatMoney(line.amount)}
                                </span>
                                {line.flag === null ? null : (
                                  <Chip label={line.flag.text} icon={Undo2} tone={line.flag.tone} />
                                )}
                                {line.now === null ? null : (
                                  <span className="tabular whitespace-nowrap text-small text-text-muted">
                                    {line.now}
                                  </span>
                                )}
                              </span>
                            </>
                          );
                          return (
                            <li key={line.id} data-testid={`${pane}.sales.row.${line.id}`}>
                              {onOpenSale === undefined ? (
                                <div className="flex items-start gap-4 py-2">{body}</div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => onOpenSale(sale.id, sale.soldAt)}
                                  className={ROW_BUTTON}
                                >
                                  {body}
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </Section>
                  ) : null}
                  <Section
                    title={tsales('sales.customerList.settings')}
                    testId={`${pane}.settings`}
                  >
                    <FactGrid>
                      {row.joined.map((record) => (
                        <Fact
                          key={record.id}
                          label={tsales('sales.join.alsoAs')}
                          value={joinedLine(record)}
                          action={
                            joining.canJoin ? (
                              <Button
                                variant="text"
                                label={tsales('sales.join.separate')}
                                aria-label={tsales('sales.join.separateTitle', {
                                  name: record.name,
                                })}
                                onClick={() => {
                                  say(null);
                                  setParting(record);
                                }}
                                data-testid={`${pane}.joined.${record.id}.separate`}
                              />
                            ) : undefined
                          }
                          wide
                          testId={`${pane}.joined.${record.id}`}
                        />
                      ))}
                      {noted.status === 'ready' && customerNote === null ? noteFact : null}
                      <Fact
                        label={tsales('sales.customerList.category')}
                        value={nameOf(categories, row.categoryId)}
                        action={
                          form.canSetCategory ? (
                            <Button
                              variant="text"
                              label={tsales('sales.customerList.change')}
                              onClick={() => {
                                say(null);
                                setTask('category');
                              }}
                              data-testid={`${pane}.category.change`}
                            />
                          ) : undefined
                        }
                        wide
                        testId={`${pane}.category`}
                      />
                      <Fact
                        label={tsales('sales.customerList.bon')}
                        value={bonLimitText(row)}
                        action={
                          form.canSetBon ? (
                            <Button
                              variant="text"
                              label={tsales('sales.customerList.change')}
                              onClick={() => {
                                form.startBon(row);
                                say(null);
                                setTask('bon');
                              }}
                              data-testid={`${pane}.bon.change`}
                            />
                          ) : undefined
                        }
                        wide
                        testId={`${pane}.bon`}
                      />
                      {canLeave && row.deposit === 0 && deposits.take ? (
                        <Fact
                          label={tsales('sales.deposit.label')}
                          value={tsales('sales.deposit.none')}
                          action={
                            <Button
                              variant="text"
                              label={tsales('sales.deposit.take')}
                              onClick={() => {
                                say(null);
                                setTask('depositTake');
                              }}
                              data-testid={`${pane}.deposit.take`}
                            />
                          }
                          wide
                          testId={`${pane}.deposit`}
                        />
                      ) : null}
                      <KtpFact
                        row={row}
                        onRead={() => {
                          say(null);
                          setTask('ktp');
                        }}
                        onSee={() => {
                          say(null);
                          setTask('ktpView');
                        }}
                        testId={`${pane}.ktp`}
                      />
                      <OrderLinkFact
                        link={link}
                        onAsk={(ask) => {
                          say(null);
                          setLinkAsk(ask);
                        }}
                        onMake={() => {
                          say(null);
                          link.make(() => say(tsales('sales.orderLink.made')));
                        }}
                        onCopied={() => say(tsales('sales.orderLink.copied'))}
                        testId={`${pane}.link`}
                      />
                    </FactGrid>
                  </Section>
                </div>
              </div>
              {task === 'join' ? (
                <JoinDialog
                  row={row}
                  categories={categories}
                  find={joinFind}
                  onClose={() => setTask('none')}
                  onDone={(other) => {
                    setTask('none');
                    say(tsales('sales.join.joined', { other, name: row.name }));
                  }}
                />
              ) : null}
              <ConfirmDialog
                open={parting !== null}
                title={tsales('sales.join.separateTitle', { name: parting?.name ?? '' })}
                message={tsales('sales.join.separateHint', {
                  name: parting?.name ?? '',
                  kept: row.name,
                })}
                confirmLabel={tsales('sales.join.separate')}
                cancelLabel={t('core.action.back')}
                closeLabel={t('core.action.close')}
                onConfirm={() => {
                  const record = parting;
                  setParting(null);
                  if (record !== null) {
                    joining.separate(record.id, () =>
                      say(tsales('sales.join.separated', { name: record.name })),
                    );
                  }
                }}
                onCancel={() => setParting(null)}
                testId={`${pane}.separate.confirm`}
              />
              {task === 'category' ? (
                <CategoryDialog
                  row={row}
                  categories={categories}
                  form={form}
                  onClose={() => setTask('none')}
                  onDone={() => {
                    setTask('none');
                    say(tsales('sales.customerList.categorySaved'));
                  }}
                />
              ) : null}
              {paying === null && paid === null ? null : (
                <MoneyRuntimeProvider runtime={money}>
                  {paid !== null ? (
                    <ProofDialog
                      kind="debtPaid"
                      done={paid}
                      customerId={row.id}
                      onClose={() => setPaid(null)}
                    />
                  ) : paying !== null ? (
                    <ReceiveDebtDialog
                      balances={paying}
                      onDone={() => setPaying(null)}
                      onPaid={(done) => {
                        setPaying(null);
                        setPaid(done);
                      }}
                      onClose={() => setPaying(null)}
                    />
                  ) : null}
                </MoneyRuntimeProvider>
              )}
              {task === 'depositTake' || task === 'depositBack' ? (
                <DepositDialog
                  mode={task === 'depositTake' ? 'take' : 'back'}
                  customer={row}
                  onClose={() => setTask('none')}
                />
              ) : null}
              {task === 'ktp' ? (
                <KtpDialog
                  customer={row}
                  onClose={() => setTask('none')}
                  onDone={() => {
                    setTask('none');
                    say(tsales('sales.ktp.saved'));
                  }}
                />
              ) : null}
              {task === 'ktpView' ? (
                <KtpViewDialog
                  customer={row}
                  onReplace={() => setTask('ktp')}
                  onClose={() => setTask('none')}
                />
              ) : null}
              {task === 'note' ? (
                <CustomerNoteDialog
                  customerId={row.id}
                  was={customerNote}
                  onClose={() => setTask('none')}
                  onDone={() => {
                    setTask('none');
                    say(tn('repair.customerNote.saved'));
                  }}
                />
              ) : null}
              {task === 'promise' ? (
                <PromiseDialog
                  customerId={row.id}
                  name={row.name}
                  was={billing?.promisedOn ?? null}
                  onClose={() => setTask('none')}
                  onDone={(said) => {
                    setTask('none');
                    say(said);
                  }}
                />
              ) : null}
              {task === 'edit' ? (
                <EditDialog
                  row={row}
                  form={edit}
                  onJoin={joining.canJoin ? openJoin : undefined}
                  onClose={() => setTask('none')}
                  onDone={() => {
                    setTask('none');
                    say(tsales('sales.customerList.editSaved'));
                  }}
                />
              ) : null}
              <ConfirmDialog
                open={linkAsk !== null}
                title={tsales(
                  linkAsk === 'off' ? 'sales.orderLink.offTitle' : 'sales.orderLink.replaceTitle',
                )}
                message={tsales(
                  linkAsk === 'off' ? 'sales.orderLink.offHint' : 'sales.orderLink.replaceHint',
                )}
                confirmLabel={tsales(
                  linkAsk === 'off' ? 'sales.orderLink.off' : 'sales.orderLink.replace',
                )}
                cancelLabel={t('core.action.back')}
                closeLabel={t('core.action.close')}
                destructive
                onConfirm={() => {
                  const ask = linkAsk;
                  setLinkAsk(null);
                  if (ask === 'off') link.turnOff(() => say(tsales('sales.orderLink.turnedOff')));
                  else link.make(() => say(tsales('sales.orderLink.replaced')));
                }}
                onCancel={() => setLinkAsk(null)}
                testId={`${pane}.link.confirm`}
              />
              {task === 'bon' ? (
                <BonDialog
                  row={row}
                  categories={categories}
                  form={form}
                  onClose={() => setTask('none')}
                  onDone={() => {
                    setTask('none');
                    say(tsales('sales.customerList.bonSaved'));
                  }}
                />
              ) : null}
            </>
          )
        }
      </QueryPanel>
    </section>
  );
}

/**
 * "Link pesanan": whether they can order from their own phone, sending or copying it, and for owner
 * or Manajer making, replacing or turning it off. Hidden from someone who could only see "none".
 */
function OrderLinkFact({
  link,
  onAsk,
  onMake,
  onCopied,
  testId: id,
}: {
  readonly link: OrderLinkForm;
  readonly onAsk: (ask: 'replace' | 'off') => void;
  readonly onMake: () => void;
  readonly onCopied: () => void;
  readonly testId: string;
}): React.JSX.Element | null {
  if (link.state !== 'on' && !link.canManage) return null;
  const message = link.message;
  const url = link.url;
  return (
    <Fact
      label={tsales('sales.orderLink.title')}
      value={
        <>
          {tsales(
            link.state === 'on'
              ? 'sales.orderLink.on'
              : link.state === 'off'
                ? 'sales.orderLink.none'
                : 'sales.orderLink.needsPhone',
          )}
          {url === null ? null : (
            <span
              className="mt-1 block break-all text-small text-text-muted"
              data-testid={`${id}.url`}
            >
              {url}
            </span>
          )}
          {link.state === 'on' && link.canManage ? (
            <span className="mt-1 flex flex-wrap gap-x-4">
              <Button
                variant="text"
                edge="start"
                label={tsales('sales.orderLink.replace')}
                icon={RefreshCw}
                onClick={() => onAsk('replace')}
                data-testid={`${id}.replace`}
              />
              <Button
                variant="dangerText"
                label={tsales('sales.orderLink.off')}
                icon={Link2Off}
                onClick={() => onAsk('off')}
                data-testid={`${id}.off`}
              />
            </span>
          ) : null}
        </>
      }
      action={
        link.state === 'off' ? (
          <Button
            variant="text"
            edge="end"
            label={tsales('sales.orderLink.make')}
            onClick={onMake}
            busy={link.runner.busy}
            data-testid={`${id}.make`}
          />
        ) : link.state === 'on' ? (
          <span className="flex flex-wrap justify-end gap-x-5">
            {url === null ? null : (
              <Button
                variant="text"
                edge="end"
                label={tsales('sales.orderLink.copy')}
                icon={Copy}
                onClick={() => {
                  void navigator.clipboard.writeText(url).then(onCopied, () => undefined);
                }}
                data-testid={`${id}.copy`}
              />
            )}
            {message === null || message.number === null ? null : (
              <Button
                variant="text"
                edge="end"
                label={tsales('sales.orderLink.send')}
                icon={Send}
                onClick={() => openLink(whatsAppUrl(message.number!, message.text))}
                data-testid={`${id}.send`}
              />
            )}
          </span>
        ) : undefined
      }
      wide
      testId={id}
    />
  );
}

const discard = (): DiscardCopy => ({
  title: tsales('sales.customerList.discard.title'),
  message: tsales('sales.customerList.discard.message'),
  confirm: tsales('sales.customerList.discard.confirm'),
  keep: tsales('sales.customerList.discard.keep'),
});

/** "Gabungkan pelanggan yang sama": pick the other record of the same person; it is read under this one. */
function JoinDialog({
  row,
  categories,
  find,
  onClose,
  onDone,
}: {
  readonly row: CustomerRow;
  readonly categories: readonly PriceCategoryRow[];
  /** What the search opens on: a number typed that another record already has. */
  readonly find: string;
  readonly onClose: () => void;
  readonly onDone: (other: string) => void;
}): React.JSX.Element {
  const joining = useJoinCustomers();
  const picker = useJoinPicker(row, find);
  const [chosen, setChosen] = useState<CustomerListRow | null | undefined>(undefined);
  // Come from a number typed that one other record has: that record is the one meant.
  const [only, ...more] = find !== '' && picker.found.status === 'ready' ? picker.found.data : [];
  const picked =
    chosen !== undefined
      ? chosen
      : picker.text === find && more.length === 0
        ? (only ?? null)
        : null;
  const ask = picked === null || picker.mine === null ? null : joinAsk(picker.mine, picked);
  // What joining means stands under the list: a pick brings it into sight in a small window.
  const facts = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (picked !== null) facts.current?.scrollIntoView({ block: 'nearest' });
  }, [picked]);
  return (
    <TaskDialog
      title={tsales('sales.join.action')}
      description={tsales('sales.join.pickHint', { name: row.name })}
      runner={joining.runner}
      dirty={chosen !== undefined && chosen !== null}
      discard={discard()}
      onClose={onClose}
      submitLabel={tsales('sales.join.confirm')}
      onSubmit={() => {
        if (picked !== null) joining.join(picked.id, row.id, () => onDone(picked.name));
      }}
      submitDisabled={picked === null}
      size="md"
      testId={`${testId}.join`}
    >
      <div className="flex flex-col gap-3">
        <SearchField
          value={picker.text}
          onChange={(text) => {
            picker.setText(text);
            setChosen(null);
          }}
          placeholder={tsales('sales.customerList.search')}
          label={t('core.action.search')}
          clearLabel={t('core.table.clearSearch')}
          testId={`${testId}.join.search`}
        />
        <QueryPanel query={picker.found} onRetry={picker.retry}>
          {(rows) =>
            rows.length === 0 ? (
              <p className="text-body text-text-muted" data-testid={`${testId}.join.none`}>
                {picker.none}
              </p>
            ) : (
              <>
                {picker.heading === null ? null : (
                  <p className="text-body font-semibold text-text">{picker.heading}</p>
                )}
                <ChoiceList
                  label={tsales('sales.join.action')}
                  options={rows.map((one) => ({
                    value: one.id,
                    label: one.name,
                    detail: joinOptionFacts(one, categories),
                  }))}
                  value={picked?.id ?? null}
                  onChange={(id) => setChosen(rows.find((one) => one.id === id) ?? null)}
                  visibleRows={4}
                  testIdPerOption
                  testId={`${testId}.join.option`}
                />
                {ask === null ? null : (
                  <div
                    ref={facts}
                    className="flex flex-col gap-1"
                    data-testid={`${testId}.join.summary`}
                  >
                    <p className="text-body font-semibold text-text">{ask.title}</p>
                    <p className="whitespace-pre-line text-small text-text">{ask.kept}</p>
                    {ask.losesBon === null ? null : (
                      <p className="text-small font-semibold text-warning">{ask.losesBon}</p>
                    )}
                    <p className="whitespace-pre-line text-small text-text-muted">{ask.effect}</p>
                  </div>
                )}
              </>
            )
          }
        </QueryPanel>
      </div>
    </TaskDialog>
  );
}

/** "Tambah pelanggan": the till's own form, opening the customer beside the list once saved. */
function NewDialog({
  searched,
  onClose,
  onDone,
}: {
  readonly searched: string;
  readonly onClose: () => void;
  readonly onDone: (customerId: string) => void;
}): React.JSX.Element {
  const { say } = useDoneNote<string>((text) => text);
  const form = useNewCustomer(
    (customer) => onDone(customer.id),
    () => say(tsales('sales.customers.added')),
    searched,
  );
  return (
    <TaskDialog
      title={tsales('sales.customers.newTitle')}
      runner={form.runner}
      dirty={form.dirty}
      discard={discard()}
      onClose={onClose}
      // Whoever has the number is most likely this same person, so opening them leads.
      {...(form.holder === null
        ? {
            submitLabel: tsales('sales.customerList.save'),
            onSubmit: form.save,
            submitDisabled: !form.ready,
          }
        : {
            submitLabel: tsales('sales.customers.openHolder', { name: form.holder.name }),
            onSubmit: form.pickHolder,
            submitDisabled: form.holderFresh,
            secondary: {
              label: tsales('sales.customers.saveNewShort'),
              onClick: form.save,
              disabled: !form.ready,
              testId: `${testId}.new.saveNew`,
            },
          })}
      size="md"
      testId={`${testId}.new`}
    >
      <div className="flex flex-col gap-4">
        <NewCustomerFields form={form} testId={`${testId}.new`} />
      </div>
    </TaskDialog>
  );
}

function EditDialog({
  row,
  form,
  onJoin,
  onClose,
  onDone,
}: {
  readonly row: CustomerRow;
  readonly form: ReturnType<typeof useCustomerEditForm>;
  /** "Gabungkan" with whoever has the number typed, found by it; absent for who may not join. */
  readonly onJoin: ((find: string) => void) | undefined;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const [joinAsked, setJoinAsked] = useState(false);
  return (
    <>
      <TaskDialog
        title={tsales('sales.customerList.editTitle')}
        runner={form.runner}
        dirty={form.changed}
        discard={discard()}
        onClose={onClose}
        submitLabel={tsales('sales.customerList.save')}
        onSubmit={() => form.save(row, onDone)}
        submitDisabled={!form.ready}
        testId={`${testId}.edit`}
      >
        <div className="flex flex-col gap-4">
          <TextField
            label={tsales('sales.customers.name')}
            value={form.name}
            onChange={(event) => form.setName(event.target.value)}
            maxLength={200}
            autoFocus
            data-testid={`${testId}.edit.name`}
          />
          <TextField
            label={tsales('sales.customers.phone')}
            error={form.phoneProblem ?? undefined}
            value={form.phone}
            onChange={(event) => form.setPhone(event.target.value)}
            inputMode="tel"
            maxLength={40}
            data-testid={`${testId}.edit.phone`}
          />
          {form.holders.length === 0 ? null : (
            <SameNumber
              name={form.holders.map((one) => one.name).join(', ')}
              action={tsales('sales.join.confirm')}
              onAct={
                onJoin === undefined
                  ? undefined
                  : () => {
                      // The number typed is on the other record already; only a new name is lost.
                      if (form.name.trim() === row.name) onJoin(form.phone.trim());
                      else setJoinAsked(true);
                    }
              }
              testId={`${testId}.edit.sameNumber`}
            />
          )}
        </div>
      </TaskDialog>
      {/* Joining leaves this form, and what was typed with it. */}
      <ConfirmDialog
        open={joinAsked}
        title={tsales('sales.join.leaveTitle')}
        message={tsales('sales.join.leaveHint')}
        confirmLabel={tsales('sales.join.leaveConfirm')}
        cancelLabel={tsales('sales.customerList.discard.keep')}
        closeLabel={t('core.action.close')}
        onConfirm={() => onJoin?.(form.phone.trim())}
        onCancel={() => setJoinAsked(false)}
        testId={`${testId}.edit.join.confirm`}
      />
    </>
  );
}

function CategoryDialog({
  row,
  categories,
  form,
  onClose,
  onDone,
}: {
  readonly row: CustomerRow;
  readonly categories: readonly PriceCategoryRow[];
  readonly form: ReturnType<typeof useCustomerTermsForm>;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const [picked, setPicked] = useState(row.categoryId);
  const umum = categories.find((one) => one.isUmum)?.id;
  return (
    <TaskDialog
      title={tsales('sales.customerList.chooseCategory')}
      description={row.phone === null ? tsales('sales.refusal.needsPhone') : undefined}
      runner={form.runner}
      dirty={picked !== row.categoryId}
      discard={discard()}
      onClose={onClose}
      submitLabel={tsales('sales.customerList.save')}
      submitDisabled={picked === row.categoryId}
      onSubmit={() => form.setCategory(picked === umum ? null : picked, onDone)}
      testId={`${testId}.category`}
    >
      <ChoiceList
        label={tsales('sales.customerList.chooseCategory')}
        options={categories.map((category) => ({
          value: category.id,
          label: categoryName(category),
          detail: categoryBonOption(category),
        }))}
        value={picked}
        onChange={setPicked}
        testIdPerOption
        testId={`${testId}.category.options`}
      />
    </TaskDialog>
  );
}

/** "Janji bayar": the day the customer said they will pay, or taking it off again. */
function PromiseDialog({
  customerId,
  name,
  was,
  onClose,
  onDone,
}: {
  readonly customerId: string;
  readonly name: string;
  readonly was: number | null;
  readonly onClose: () => void;
  readonly onDone: (said: string) => void;
}): React.JSX.Element {
  const form = usePromiseForm(customerId, was, Date.now, onDone);
  const [removing, setRemoving] = useState(false);
  const id = `${testId}.promise`;
  return (
    <>
      <TaskDialog
        title={tsales('sales.billing.promise')}
        runner={form.runner}
        dirty={form.changed}
        discard={discard()}
        onClose={onClose}
        submitLabel={t('core.action.save')}
        submitDisabled={!form.changed}
        onSubmit={form.save}
        remove={
          form.remove === null
            ? undefined
            : {
                label: tsales('sales.billing.promiseRemove'),
                onClick: () => setRemoving(true),
                testId: `${id}.remove`,
              }
        }
        testId={id}
      >
        {form.before === null ? null : (
          <p className="text-small font-semibold text-danger" data-testid={`${id}.before`}>
            {form.before}
          </p>
        )}
        <div className="flex flex-col gap-2">
          <p className="text-body font-semibold text-text">
            {tsales('sales.billing.promiseDay', { name })}
          </p>
          <Segmented
            label={tsales('sales.billing.promiseDay', { name })}
            options={form.quick.options}
            value={form.quick.value}
            onChange={form.quick.pick}
            fill
            testId={`${id}.quick`}
          />
        </div>
        <DayField
          label={tsales('sales.billing.promiseDate')}
          value={form.day}
          onChange={form.setDay}
          now={form.now}
          min={form.now}
          max={form.max}
          testId={`${id}.day`}
        />
      </TaskDialog>
      <ConfirmDialog
        open={removing}
        title={tsales('sales.billing.promiseRemoveTitle')}
        message={tsales('sales.billing.promiseRemoveHint', { name })}
        confirmLabel={tsales('sales.billing.promiseRemove')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setRemoving(false);
          form.remove?.();
        }}
        onCancel={() => setRemoving(false)}
        testId={`${id}.remove.confirm`}
      />
    </>
  );
}

function BonDialog({
  row,
  categories,
  form,
  onClose,
  onDone,
}: {
  readonly row: CustomerRow;
  readonly categories: readonly PriceCategoryRow[];
  readonly form: ReturnType<typeof useCustomerTermsForm>;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  return (
    <TaskDialog
      title={tsales('sales.customerList.bonTitle')}
      runner={form.runner}
      dirty={form.bonDirty}
      discard={discard()}
      onClose={onClose}
      submitLabel={tsales('sales.customerList.save')}
      submitDisabled={!form.bonReady || !form.bonDirty}
      onSubmit={() => form.saveBon(onDone)}
      testId={`${testId}.bon`}
    >
      <div className="flex flex-col gap-3">
        <Segmented
          label={tsales('sales.customerList.bonTitle')}
          options={BON_MODES.map((value) => ({ value, label: tsales(BON_MODE_LABEL[value]) }))}
          value={form.bonMode}
          onChange={form.setBonMode}
          testId={`${testId}.bon.mode`}
        />
        {/* What their category gives, so "Ikut kategori" says what it means. */}
        {form.bonMode !== 'category' ? null : (
          <p className="text-body text-text-muted" data-testid={`${testId}.bon.categoryBon`}>
            {categoryBonText(row, categories)}
          </p>
        )}
        {form.bonMode !== 'own' ? null : (
          <MoneyField
            label={tsales('sales.customerList.bonField', { name: row.name })}
            value={form.bonDigits === '' ? null : Number(form.bonDigits)}
            onChange={(value) => form.setBonDigits(value === null ? '' : String(value))}
            max={MAX_BON_LIMIT}
            prefix={tsales('sales.amount.currency')}
            autoFocus
            data-testid={`${testId}.bon.amount`}
          />
        )}
      </div>
    </TaskDialog>
  );
}
