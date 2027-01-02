/**
 * Pelanggan on the phone (owner decision 2026-12-09): the store's customers, searched by name or
 * number, last seen first; one customer's page with their servisan, what they bought, and the price
 * category and bon limit they buy at, which an owner or Manajer changes there. The rules are shared
 * with the PC (customer-page.tsx).
 */
import { openLink } from '../../screen-kit/screens/open-link.js';
import { CallPhone } from '../../repair/screens/call-phone.js';
import { HistoryRow } from '../../screen-kit/screens/history-row.js';
import {
  formatDayInText,
  formatMoney,
  joinFactsWhole,
  keepNumbersWhole,
  t,
  translateErrorCode,
} from '@bolusi/i18n';
import {
  Amount,
  AmountRow,
  Button,
  ButtonRow,
  AppShell,
  ConfirmSheet,
  Fact,
  FactGrid,
  InlineAction,
  List,
  ListRow,
  Rows,
  SearchField,
  SegmentedControl,
  Text,
  TextButton,
  TextInput,
  space,
  type,
  color,
  type ListState,
  numeric,
} from '@bolusi/ui';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { ComingBookings } from '../../repair/screens/ComingBookings.js';
import { REPAIR_PERMISSION } from '../../repair/constants.js';
import { useCustomerNote } from '../../repair/customer-note-form.js';
import { CustomerNoteFact, CustomerNoteStep } from '../../repair/screens/CustomerNote.js';
import { PastRepairs } from '../../repair/screens/PastRepairs.js';
import {
  useDoneNote,
  usePlaceOpen,
  type PlaceOpen,
  type PlaceStep,
  type QueryState,
} from '../../screen-kit/index.js';
import { DayField } from '../../screen-kit/screens/day-field.js';
import { ListSearchBar, useRowsShown } from '../../screen-kit/screens/list-tools.js';
import { RecordRow } from '../../screen-kit/screens/record-row.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type PlaceHeader,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { listDownload } from '../../screen-kit/sheet.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import { everyRow, tableView, viewRows } from '../../screen-kit/table-view.js';
import { acceptsRupiahText, groupedRupiah } from '../../shared/rupiah.js';
import { whatsAppAppUrl, whatsAppUrl } from '../../shared/whatsapp.js';

import { categoryName, usePriceCategories } from '../category-settings.js';
import { MAX_BON_LIMIT } from '../constants.js';
import {
  bonLimitText,
  categoryBonOption,
  categoryBonText,
  categoryLabel,
  customerRowDetails,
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
import { quoteRowDetail } from '../quote-list.js';
import type { CustomerListRow, CustomerRow } from '../customers.js';
import type { BillingRow } from '../billing.js';
import {
  billedLine,
  useBillings,
  useCustomerBilling,
  usePromiseForm,
  useSendBill,
  promiseText,
  lastBilledText,
  billsCustomers,
  type BillingsView,
} from '../billing-view.js';
import {
  bonOver,
  owedLine,
  owedTotal,
  takesPayments,
  useBillAccounts,
  useCustomerBill,
  useCustomerMoneyRuntime,
  owedBackLine,
  useCustomerBalances,
  useCustomerOwed,
  type CustomerDebt,
} from '../customer-owed.js';
import { useBillPrint } from '../bill-document.js';
import { tm } from '../../money/i18n.js';
import type { KasOpenTarget } from '../../money/kas.js';
import type { DocumentPrinter, ReceiptPrinter } from '../../screen-kit/index.js';
import { CustomerPayStep } from './CustomerPayStep.js';
import { DepositBackStep, DepositTakeStep } from './CustomerDeposit.js';
import { KtpFact, KtpStep, KtpViewStep } from './CustomerKtp.js';
import { reachable } from '../../repair/contact.js';
import { depositAccess } from '../customer-deposit.js';
import { sendByWhatsApp } from './ReceiptActions.js';
import { useCanAddCustomer, useNewCustomer } from '../sale.js';
import { NewCustomerFields } from './NewCustomerFields.js';
import { SameNumber } from './SameNumber.js';
import type { ExchangeStart } from '../sale-exchange.js';
import { overSale, SaleDetailStep, type SaleStep } from './SalesHistory.js';
import { useRepairRuntime } from '../../repair/runtime.js';
import type { FollowUpRow } from '../../repair/follow-ups.js';
import { useFollowUps, type FollowUpsView } from '../../repair/follow-ups-view.js';
import { tn } from '../../repair/i18n.js';
import { tsales } from '../i18n.js';
import {
  joinAsk,
  joinedLine,
  joinOptionFacts,
  useJoinCustomers,
  useJoinPicker,
} from '../join-customers.js';
import { useOrderLinkForm, type OrderLinkForm } from '../order-link-form.js';
import type { JoinedRecord } from '../../repair/queries.js';
import type { PriceCategoryRow, SaleCustomerRow } from '../queries.js';

export interface CustomersSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  /** Opens one of the customer's servisan in Servisan. */
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  /** The clock and receipt printer a purchase opened here uses, as Riwayat penjualan does. */
  readonly now: () => number;
  readonly receiptPrinter?: ReceiptPrinter | null | undefined;
  /** The store's document printer, for a sale's invoice; null where it prints none. */
  readonly documentPrinter?: DocumentPrinter | null | undefined;
  /** A customer to open from another section (a sale's buyer); back from their page calls `onBack`. */
  readonly open?:
    | { readonly nonce: number; readonly customerId: string; readonly onBack: () => void }
    | null
    | undefined;
  /** A list another place asks for: those who have not paid, from "Tagih bon pelanggan". */
  readonly openList?: PlaceOpen<CustomersShown> | null | undefined;
  /** Published while a customer or one of its steps is open; null on the list. */
  readonly onRegisterStep?: ((step: PlaceStep | null) => void) | undefined;
  /** Starts a sale to the customer at Jual; absent where this device does not sell. */
  readonly onSell?: ((customer: SaleCustomerRow) => void) | undefined;
  /** Takes in a phone of theirs; absent where this person takes none in. */
  readonly onNewServisan?: ((customer: SaleCustomerRow) => void) | undefined;
  /** Opens a quote of theirs in Pesanan; absent where this person sees none. */
  readonly onOpenQuote?: ((quoteId: string) => void) | undefined;
  /** "Tukar barang" on one of their sales; absent where this device does not sell. */
  readonly onExchange?: ((start: ExchangeStart) => void) | undefined;
  /** Opens Kas, on giving back money or on its board; absent where this person has no Kas here. */
  readonly onOpenKas?: ((target: KasOpenTarget | null) => void) | undefined;
  readonly testID?: string | undefined;
}

type Shown =
  | { readonly kind: 'list' }
  | { readonly kind: 'new'; readonly searched: string }
  | { readonly kind: 'pay'; readonly id: string }
  | { readonly kind: 'depositTake'; readonly id: string }
  | { readonly kind: 'depositBack'; readonly id: string }
  | { readonly kind: 'customer'; readonly id: string }
  | { readonly kind: 'category'; readonly id: string }
  | { readonly kind: 'bon'; readonly id: string }
  | { readonly kind: 'edit'; readonly id: string }
  | { readonly kind: 'note'; readonly id: string }
  | { readonly kind: 'promise'; readonly id: string }
  /** `find`: what the search opens on, a number typed that another record already has. */
  | { readonly kind: 'join'; readonly id: string; readonly find?: string }
  | { readonly kind: 'ktp'; readonly id: string }
  | { readonly kind: 'ktpView'; readonly id: string }
  | {
      readonly kind: 'sale';
      readonly id: string;
      readonly saleId: string;
      readonly over: SaleStep | null;
    };

const NO_CATEGORIES: readonly PriceCategoryRow[] = [];
const NO_OWED: readonly CustomerDebt[] = [];
const NO_FOLLOW_UPS: readonly FollowUpRow[] = [];
const NO_BILLINGS: readonly BillingRow[] = [];

export function CustomersSurface({
  chrome,
  place,
  onOpenTicket,
  now,
  receiptPrinter = null,
  documentPrinter = null,
  open = null,
  openList = null,
  onRegisterStep,
  onSell,
  onNewServisan,
  onOpenQuote,
  onExchange,
  onOpenKas,
  testID = 'sales.customers',
}: CustomersSurfaceProps): React.JSX.Element {
  const [shown, setShown] = useState<Shown>({ kind: 'list' });
  const { say } = useDoneNote();
  // How the list was left, still there back from a customer.
  const [which, setWhich] = useState<CustomersShown>('all');
  const [text, setText] = useState('');
  // Where back from the customer's page goes when another section opened it.
  const [returnTo, setReturnTo] = useState<(() => void) | null>(null);
  const [openedNonce, setOpenedNonce] = useState<number | null>(null);
  if (open !== null && open.nonce !== openedNonce) {
    setOpenedNonce(open.nonce);
    setShown({ kind: 'customer', id: open.customerId });
    setReturnTo(() => open.onBack);
    setText('');
  }
  usePlaceOpen(openList, (list) => {
    setWhich(list);
    setText('');
    setShown({ kind: 'list' });
    setReturnTo(null);
  });
  const leavePage = useCallback((): void => {
    setShown({ kind: 'list' });
    if (returnTo !== null) {
      setReturnTo(null);
      returnTo();
    }
  }, [returnTo]);
  const categories = usePriceCategories();
  const categoryRows = categories.status === 'ready' ? categories.data : NO_CATEGORIES;

  useEffect(() => {
    if (shown.kind === 'list') {
      onRegisterStep?.(null);
      return;
    }
    onRegisterStep?.({
      back: () =>
        shown.kind === 'customer' || shown.kind === 'new'
          ? leavePage()
          : setShown(
              shown.kind === 'sale' && shown.over !== null
                ? { ...shown, over: null }
                : { kind: 'customer', id: shown.id },
            ),
      listBeside: false,
    });
  }, [shown, onRegisterStep, leavePage]);
  useEffect(() => () => onRegisterStep?.(null), [onRegisterStep]);

  switch (shown.kind) {
    case 'list':
      return (
        <CustomerList
          chrome={chrome}
          place={place}
          categories={categoryRows}
          now={now}
          which={which}
          onWhich={setWhich}
          text={text}
          onText={setText}
          onOpen={(id) => setShown({ kind: 'customer', id })}
          onNew={(searched) => setShown({ kind: 'new', searched })}
          testID={testID}
        />
      );
    case 'new':
      return (
        <NewStep
          chrome={chrome}
          searched={shown.searched}
          onBack={() => setShown({ kind: 'list' })}
          onDone={(id) => setShown({ kind: 'customer', id })}
          testID={`${testID}.new`}
        />
      );
    case 'customer':
      return (
        <CustomerPage
          chrome={chrome}
          customerId={shown.id}
          categories={categoryRows}
          onBack={leavePage}
          onCategory={() => setShown({ kind: 'category', id: shown.id })}
          onBon={() => setShown({ kind: 'bon', id: shown.id })}
          onEdit={() => setShown({ kind: 'edit', id: shown.id })}
          onNote={() => setShown({ kind: 'note', id: shown.id })}
          onPromise={() => setShown({ kind: 'promise', id: shown.id })}
          onJoin={() => setShown({ kind: 'join', id: shown.id })}
          onKtp={(kind) => setShown({ kind, id: shown.id })}
          onPay={() => setShown({ kind: 'pay', id: shown.id })}
          onDepositTake={() => setShown({ kind: 'depositTake', id: shown.id })}
          onDepositBack={() => setShown({ kind: 'depositBack', id: shown.id })}
          onSell={onSell}
          onNewServisan={onNewServisan}
          onOpenQuote={onOpenQuote}
          onOpenKas={onOpenKas}
          onOpenTicket={onOpenTicket}
          onOpenSale={(saleId) => setShown({ kind: 'sale', id: shown.id, saleId, over: null })}
          documentPrinter={documentPrinter}
          now={now}
          testID={`${testID}.page`}
        />
      );
    case 'sale':
      return (
        <SaleDetailStep
          chrome={chrome}
          saleId={shown.saleId}
          printer={receiptPrinter}
          documents={documentPrinter}
          now={now}
          over={shown.over}
          onOver={(over) =>
            setShown((now) => (now.kind === 'sale' ? overSale(now, shown.saleId, over)! : now))
          }
          onBack={() => setShown({ kind: 'customer', id: shown.id })}
          onExchange={onExchange}
          onOpenSale={(saleId) => setShown({ ...shown, saleId, over: null })}
          testID={`${testID}.sale`}
        />
      );
    case 'pay':
      return (
        <PayStep
          chrome={chrome}
          printer={receiptPrinter}
          customerId={shown.id}
          onDone={() => setShown({ kind: 'customer', id: shown.id })}
          testID={`${testID}.pay`}
        />
      );
    case 'depositTake':
      return (
        <DepositTakeStep
          chrome={chrome}
          printer={receiptPrinter}
          customerId={shown.id}
          onDone={() => setShown({ kind: 'customer', id: shown.id })}
          testID={`${testID}.depositTake`}
        />
      );
    case 'depositBack':
      return (
        <DepositBackStep
          chrome={chrome}
          printer={receiptPrinter}
          customerId={shown.id}
          onDone={() => setShown({ kind: 'customer', id: shown.id })}
          testID={`${testID}.depositBack`}
        />
      );
    case 'ktp':
      return (
        <KtpStep
          chrome={chrome}
          customerId={shown.id}
          onDone={() => setShown({ kind: 'customer', id: shown.id })}
          testID={`${testID}.ktp`}
        />
      );
    case 'ktpView':
      return (
        <KtpViewStep
          chrome={chrome}
          customerId={shown.id}
          onBack={() => setShown({ kind: 'customer', id: shown.id })}
          onReplace={() => setShown({ kind: 'ktp', id: shown.id })}
          testID={`${testID}.ktpView`}
        />
      );
    case 'edit':
      return (
        <EditStep
          chrome={chrome}
          customerId={shown.id}
          onJoin={(find) => setShown({ kind: 'join', id: shown.id, find })}
          onDone={() => setShown({ kind: 'customer', id: shown.id })}
          testID={`${testID}.edit`}
        />
      );
    case 'note':
      return (
        <CustomerNoteStep
          chrome={chrome}
          customerId={shown.id}
          onSaved={() => {
            say(tn('repair.customerNote.saved'));
            setShown({ kind: 'customer', id: shown.id });
          }}
          onBack={() => setShown({ kind: 'customer', id: shown.id })}
          testID={`${testID}.note`}
        />
      );
    case 'promise':
      return (
        <PromiseStep
          chrome={chrome}
          customerId={shown.id}
          now={now}
          onDone={(said) => {
            if (said !== null) say(said);
            setShown({ kind: 'customer', id: shown.id });
          }}
          testID={`${testID}.promise`}
        />
      );
    case 'join':
      return (
        <JoinStep
          chrome={chrome}
          customerId={shown.id}
          categories={categoryRows}
          find={shown.find}
          onDone={() => setShown({ kind: 'customer', id: shown.id })}
          testID={`${testID}.join`}
        />
      );
    case 'category':
    case 'bon':
      return (
        <TermsStep
          chrome={chrome}
          kind={shown.kind}
          customerId={shown.id}
          categories={categoryRows}
          onDone={() => setShown({ kind: 'customer', id: shown.id })}
          testID={`${testID}.${shown.kind}`}
        />
      );
  }
}

function CustomerList({
  chrome,
  place,
  categories,
  now,
  which,
  onWhich: setWhich,
  text,
  onText: setText,
  onOpen,
  onNew,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly which: CustomersShown;
  readonly onWhich: (which: CustomersShown) => void;
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly categories: readonly PriceCategoryRow[];
  readonly now: () => number;
  readonly onOpen: (customerId: string) => void;
  /** "Tambah pelanggan", from what was searched for. */
  readonly onNew: (searched: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  const canAdd = useCanAddCustomer();
  const followUps = useFollowUps(now);
  const dueRows = followUps.query.status === 'ready' ? followUps.query.data : NO_FOLLOW_UPS;
  const synonyms = useShopSynonyms();
  const [retry, setRetry] = useState(0);
  const query = useCustomers(retry);
  const { limit, more } = useRowsShown(text);
  const how = useMemo(() => customerSearch(), []);
  const everyone = query.status === 'ready' ? query.data : null;
  const all = useMemo(
    () => (everyone === null ? null : customersShown(everyone, which)),
    [everyone, which],
  );
  const billings = useBillings(now);
  const billRows = billings.query.status === 'ready' ? billings.query.data : NO_BILLINGS;
  const choices = customersShownOptions(everyone, which, {
    followUp: dueRows.length,
    toBill: billRows.length,
  });
  const shown = useMemo(
    () =>
      all === null
        ? null
        : viewRows(
            all,
            tableView<Record<string, never>, CustomerColumn>({}, { text, pageSize: limit }),
            how,
            synonyms,
          ),
    [all, text, limit, how, synonyms],
  );
  const download =
    all === null
      ? null
      : listDownload(customerSheet(tsales('sales.customerList.title'), categories), () =>
          Promise.resolve(
            viewRows(
              all,
              everyRow(tableView<Record<string, never>, CustomerColumn>({}, { text })),
              how,
              synonyms,
            ).rows,
          ),
        );

  // Searched inside a narrowed list that has no match, while other customers do match.
  const outside = useMemo(
    () => foundOutside(everyone, which, text, synonyms),
    [everyone, which, text, synonyms],
  );
  const searchAll = useMemo(
    () =>
      outside === null
        ? null
        : {
            title: outside,
            createLabel: tsales('sales.customerList.searchAll'),
            onCreate: () => setWhich('all'),
            ctaVariant: 'secondary' as const,
            testID: `${testID}.outside`,
          },
    [outside, setWhich, testID],
  );
  const due = useMemo(
    () => workMatching(dueRows, everyone, text, synonyms),
    [dueRows, everyone, text, synonyms],
  );
  const toBill = useMemo(
    () => workMatching(billRows, everyone, text, synonyms),
    [billRows, everyone, text, synonyms],
  );

  const listState = useMemo((): ListState<CustomerListRow> => {
    switch (query.status) {
      case 'loading':
        return { kind: 'loading' };
      case 'unauthorized':
        return {
          kind: 'unauthorized',
          unauthorized: {
            title: t('core.errors.PERMISSION_DENIED'),
            hint: t('core.unauthorized.askOwner'),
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
            onRetry: () => setRetry((n) => n + 1),
          },
        };
      case 'ready':
        if (query.data.length === 0)
          return { kind: 'empty', empty: { title: tsales('sales.customerList.empty') } };
        if (shown?.total === 0 && searchAll !== null) return { kind: 'empty', empty: searchAll };
        if (all !== null && all.length === 0)
          return { kind: 'empty', empty: { title: tsales(CUSTOMERS_SHOWN_NONE[which]) } };
        if (shown !== null && shown.rows.length === 0)
          return { kind: 'empty', empty: { title: t('core.status.noMatches') } };
        return { kind: 'ready', items: shown?.rows ?? [] };
    }
  }, [query, all, shown, which, searchAll, place.onOpenSyncStatus]);

  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const open = useCallback((id: string) => openRef.current(id), []);
  const renderRow = useCallback(
    (row: CustomerListRow) => (
      <CustomerListRowView
        row={row}
        categories={categories}
        onOpen={open}
        testID={`${testID}.row.${row.id}`}
      />
    ),
    [open, categories, testID],
  );

  return (
    <AppShell
      title={place.title}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        canAdd ? (
          <Button
            label={tsales('sales.customers.add')}
            onPress={() => onNew(text)}
            fill
            testID={`${testID}.add`}
          />
        ) : undefined
      }
      testID={testID}
    >
      {place.sections}
      <ListSearchBar
        value={text}
        onChangeText={setText}
        placeholder={tsales('sales.customerList.search')}
        shortPlaceholder={tsales('sales.customerList.searchShort')}
        clearLabel={t('core.action.clearSearch')}
        actions={[]}
        download={download}
        narrowed={text.trim() !== '' || which !== 'all'}
        testID={testID}
      />
      {/* Who still owes or has a deposit, a press away: only once anyone does. */}
      {choices.length > 1 ? (
        <View style={styles.shown}>
          <SegmentedControl
            size="compact"
            layout="scroll"
            options={choices.map((value) => ({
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
            testID={`${testID}.shown`}
          />
        </View>
      ) : null}
      {which === 'followUp' ? (
        <FollowUpList
          view={followUps}
          matching={due}
          searchAll={searchAll}
          onOpen={open}
          onOpenSyncStatus={place.onOpenSyncStatus}
          testID={`${testID}.followUps`}
        />
      ) : which === 'toBill' ? (
        <BillingList
          view={billings}
          matching={toBill}
          searchAll={searchAll}
          onOpen={open}
          onOpenSyncStatus={place.onOpenSyncStatus}
          testID={`${testID}.toBill`}
        />
      ) : (
        <List
          state={listState}
          keyExtractor={(row) => row.id}
          onEndReached={shown !== null && shown.total > shown.rows.length ? more : undefined}
          renderRow={renderRow}
          edgeToEdge
          testID={`${testID}.list`}
        />
      )}
    </AppShell>
  );
}

/** A worklist's rows, or why there are none; `searchAll` offers customers outside it. */
function useWorkState<T>(
  query: QueryState<readonly T[]>,
  {
    matching,
    searchAll,
    none,
    onRetry,
    onOpenSyncStatus,
  }: {
    readonly matching: readonly T[];
    /** Said when only customers outside this list match; null when none do. */
    readonly searchAll: SearchAll | null;
    /** What an empty list says. */
    readonly none: string;
    readonly onRetry: () => void;
    readonly onOpenSyncStatus: () => void;
  },
): ListState<T> {
  return useMemo((): ListState<T> => {
    switch (query.status) {
      case 'loading':
        return { kind: 'loading' };
      case 'unauthorized':
        return {
          kind: 'unauthorized',
          unauthorized: {
            title: t('core.errors.PERMISSION_DENIED'),
            hint: t('core.unauthorized.askOwner'),
            backLabel: t('sync.status.screenTitle'),
            onBack: onOpenSyncStatus,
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
            onRetry,
          },
        };
      case 'ready':
        if (matching.length > 0) return { kind: 'ready', items: matching };
        if (searchAll !== null) return { kind: 'empty', empty: searchAll };
        return {
          kind: 'empty',
          empty: { title: query.data.length === 0 ? none : t('core.status.noMatches') },
        };
    }
  }, [query, matching, searchAll, none, onOpenSyncStatus, onRetry]);
}

type SearchAll = Extract<ListState<never>, { kind: 'empty' }>['empty'];

interface WorkListProps<View, Row> {
  readonly view: View;
  readonly matching: readonly Row[];
  readonly searchAll: SearchAll | null;
  readonly onOpen: (customerId: string) => void;
  readonly onOpenSyncStatus: () => void;
  readonly testID: string;
}

const whatsAppLink = Platform.OS === 'web' ? whatsAppUrl : whatsAppAppUrl;

/** What stopped a message: WhatsApp would not open, or recording it was refused. */
function SendProblem({
  failed,
  errorCode,
  testID,
}: {
  readonly failed: boolean;
  readonly errorCode: string | null;
  readonly testID: string;
}): React.JSX.Element | null {
  if (!failed && errorCode === null) return null;
  return (
    <Text style={styles.billProblem} testID={testID}>
      {failed ? tsales('sales.receipt.sendFailed') : translateErrorCode(errorCode!)}
    </Text>
  );
}

/**
 * The customers due a follow-up today, each with the message a tap away; `matching` the search over
 * the customers. Sending it takes the row off the list.
 */
function FollowUpList({
  view,
  matching,
  searchAll,
  onOpen,
  onOpenSyncStatus,
  testID,
}: WorkListProps<FollowUpsView, FollowUpRow>): React.JSX.Element {
  const [failed, setFailed] = useState(false);
  const { say } = useDoneNote();
  const state = useWorkState(view.query, {
    matching,
    searchAll,
    none: tsales('sales.customerList.noneFollowUp'),
    onRetry: view.retry,
    onOpenSyncStatus,
  });
  const send = (row: FollowUpRow): void => {
    setFailed(false);
    void view
      .send(row, (url) => openLink(url), whatsAppLink)
      .then((outcome) => {
        if (outcome === 'sent')
          say(tsales('sales.customerList.messageSent', { name: row.customerName }));
        else if (outcome === 'unopened') setFailed(true);
      });
  };
  return (
    <>
      <SendProblem
        failed={failed}
        errorCode={view.runner.errorCode}
        testID={`${testID}.sendFailed`}
      />
      <List
        state={state}
        keyExtractor={(row) => `${row.ticketId}:${row.kind}`}
        renderRow={(row) => (
          <RecordRow
            title={row.customerName}
            trailing={
              <Button
                label={tn('repair.followUp.send')}
                onPress={() => send(row)}
                variant="secondary"
                size="compact"
                disabled={view.runner.busy}
                testID={`${testID}.send.${row.ticketId}.${row.kind}`}
              />
            }
            chip={
              row.kind === 'warranty'
                ? { label: view.reason(row), icon: 'calendar', tone: 'warning' }
                : { label: view.reason(row), icon: 'repair', tone: 'neutral' }
            }
            details={keepNumbersWhole(row.device)}
            meta={joinFactsWhole([
              row.ticketNumber,
              tsales('sales.customerList.pickedUp', { date: formatDayInText(row.returnedAt) }),
            ])}
            selected={false}
            onPress={() => onOpen(row.customerId)}
            testID={`${testID}.row.${row.ticketId}.${row.kind}`}
          />
        )}
        edgeToEdge
        testID={testID}
      />
    </>
  );
}

/** The customers to bill today, broken promises first, each with the bill a tap away. */
function BillingList({
  view,
  matching,
  searchAll,
  onOpen,
  onOpenSyncStatus,
  testID,
}: WorkListProps<BillingsView, BillingRow>): React.JSX.Element {
  const [failed, setFailed] = useState(false);
  const { say } = useDoneNote();
  const state = useWorkState(view.query, {
    matching,
    searchAll,
    none: tsales('sales.customerList.noneToBill'),
    onRetry: view.retry,
    onOpenSyncStatus,
  });
  return (
    <>
      <SendProblem
        failed={failed}
        errorCode={view.runner.errorCode}
        testID={`${testID}.sendFailed`}
      />
      <List
        state={state}
        keyExtractor={(row) => row.customerId}
        renderRow={(row) => {
          const reason = view.reason(row);
          const bill = view.bill(row);
          return (
            <RecordRow
              title={row.name}
              trailing={<Amount value={row.owed} />}
              spoken={tsales('sales.customerList.owedShort', { amount: formatMoney(row.owed) })}
              chip={{ label: reason.label, icon: 'calendar', tone: reason.tone }}
              details={row.phone === null ? tsales('sales.customerList.noPhone') : null}
              meta={billedLine(row)}
              action={
                bill === null ? undefined : (
                  <Button
                    label={tsales('sales.customerList.sendBill')}
                    onPress={() => {
                      setFailed(false);
                      void view
                        .send(row.customerId, bill, (url) => openLink(url), whatsAppLink)
                        .then((outcome) => {
                          if (outcome === 'sent')
                            say(tsales('sales.customerList.billSent', { name: row.name }));
                          else if (outcome === 'unopened') setFailed(true);
                        });
                    }}
                    variant="secondary"
                    size="compact"
                    disabled={view.runner.busy}
                    testID={`${testID}.send.${row.customerId}`}
                  />
                )
              }
              selected={false}
              onPress={() => onOpen(row.customerId)}
              testID={`${testID}.row.${row.customerId}`}
            />
          );
        }}
        edgeToEdge
        testID={testID}
      />
    </>
  );
}

const CustomerListRowView = memo(function CustomerListRowView({
  row,
  categories,
  onOpen,
  testID,
}: {
  readonly row: CustomerListRow;
  readonly categories: readonly PriceCategoryRow[];
  readonly onOpen: (customerId: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  const details = [customerRowDetails(row, categories), ...joinedFacts(row)].join('\n').trim();
  // The money that matters sits beside the name: what they owe first, else what they left.
  const aside =
    row.owed > 0
      ? { value: row.owed, label: tsales('sales.customerList.owed'), spoken: 'owedShort' as const }
      : row.deposit > 0
        ? {
            value: row.deposit,
            label: tsales('sales.customerList.col.deposit'),
            spoken: 'depositShort' as const,
          }
        : null;
  return (
    <RecordRow
      title={row.name}
      trailing={aside === null ? undefined : <Amount value={aside.value} />}
      trailingNote={aside?.label}
      spoken={
        aside === null
          ? undefined
          : tsales(`sales.customerList.${aside.spoken}`, { amount: formatMoney(aside.value) })
      }
      chip={null}
      details={details === '' ? null : details}
      meta={tsales('sales.customerList.lastVisit', { date: formatDayInText(row.lastAt) })}
      selected={false}
      onPress={() => onOpen(row.id)}
      testID={testID}
    />
  );
});

function CustomerPage({
  chrome,
  customerId,
  categories,
  onBack,
  onCategory,
  onBon,
  onEdit,
  onNote,
  onPromise,
  onJoin,
  onKtp,
  onPay,
  onDepositTake,
  onDepositBack,
  onSell,
  onNewServisan,
  onOpenQuote,
  onOpenKas,
  onOpenTicket,
  onOpenSale,
  documentPrinter,
  now,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly customerId: string;
  readonly categories: readonly PriceCategoryRow[];
  readonly onBack: () => void;
  readonly onCategory: () => void;
  readonly onBon: () => void;
  readonly onEdit: () => void;
  readonly onNote: () => void;
  readonly onPromise: () => void;
  readonly onJoin: () => void;
  readonly onKtp: (step: 'ktp' | 'ktpView') => void;
  readonly onPay: () => void;
  readonly onDepositTake: () => void;
  readonly onDepositBack: () => void;
  readonly onSell?: ((customer: SaleCustomerRow) => void) | undefined;
  /** Takes in a phone of theirs; absent where this person takes none in. */
  readonly onNewServisan?: ((customer: SaleCustomerRow) => void) | undefined;
  /** Opens a quote of theirs in Pesanan; absent where this person sees none. */
  readonly onOpenQuote?: ((quoteId: string) => void) | undefined;
  readonly onOpenKas?: ((target: KasOpenTarget | null) => void) | undefined;
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  readonly onOpenSale: (saleId: string) => void;
  readonly documentPrinter: DocumentPrinter | null;
  readonly now: () => number;
  readonly testID: string;
}): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const customer = useCustomer(customerId, retry);
  const terms = useCustomerTermsForm(customerId);
  const canEdit = useCustomerEditForm().canEdit;
  const found = customer.status === 'ready' ? customer.data : null;
  const title = found !== null ? found.name : tsales('sales.customerList.title');
  // What they owe is read once here: the page lists it, and taking the money is its one primary.
  const balances = useCustomerBalances(customerId, found?.name ?? '');
  const owedRows = balances.status === 'ready' ? balances.data.owed : NO_OWED;
  const owedBack = balances.status === 'ready' ? balances.data.owedBack : NO_OWED;
  const canTake = takesPayments(useRepairRuntime().hasPermission);
  const owing = canTake && owedRows.length > 0;
  const sell = found === null || onSell === undefined ? undefined : () => onSell(buyerOf(found));
  const link = useOrderLinkForm(found);
  const [linkAsk, setLinkAsk] = useState<'replace' | 'off' | null>(null);
  const joining = useJoinCustomers();
  const { say } = useDoneNote();
  // The joined record asked to stand on its own again.
  const [parting, setParting] = useState<JoinedRecord | null>(null);
  return (
    <FlowScreen
      chrome={chrome}
      account
      title={title}
      dirty={false}
      onBack={onBack}
      overlay={
        parting !== null ? (
          <ConfirmSheet
            title={tsales('sales.join.separateTitle', { name: parting.name })}
            message={tsales('sales.join.separateHint', { name: parting.name, kept: title })}
            confirmLabel={tsales('sales.join.separate')}
            tone="primary"
            onConfirm={() => {
              setParting(null);
              joining.separate(parting.id, () =>
                say(tsales('sales.join.separated', { name: parting.name })),
              );
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setParting(null)}
            testID={`${testID}.separate.confirm`}
          />
        ) : linkAsk === null ? undefined : (
          <ConfirmSheet
            title={tsales(
              linkAsk === 'replace' ? 'sales.orderLink.replaceTitle' : 'sales.orderLink.offTitle',
            )}
            message={tsales(
              linkAsk === 'replace' ? 'sales.orderLink.replaceHint' : 'sales.orderLink.offHint',
            )}
            confirmLabel={tsales(
              linkAsk === 'replace' ? 'sales.orderLink.replace' : 'sales.orderLink.off',
            )}
            onConfirm={() => {
              const ask = linkAsk;
              setLinkAsk(null);
              if (ask === 'replace') link.make();
              else link.turnOff();
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setLinkAsk(null)}
            testID={`${testID}.link.confirm`}
          />
        )
      }
      // Money they owe is taken first; otherwise the likeliest next step is selling to them.
      primaryLabel={
        owing
          ? tsales('sales.customerList.pay')
          : sell === undefined
            ? undefined
            : tsales('sales.customerList.sell')
      }
      onPrimary={owing ? onPay : sell}
      secondary={
        owing && sell !== undefined
          ? {
              label: tsales('sales.customerList.sell'),
              onPress: sell,
              testID: `${testID}.sell`,
            }
          : undefined
      }
      busy={link.runner.busy || joining.runner.busy}
      errorCode={link.runner.errorCode ?? joining.runner.errorCode}
      onClearError={() => {
        link.runner.clearError();
        joining.runner.clearError();
      }}
      testID={testID}
    >
      <QueryView
        query={customer}
        onBack={onBack}
        onRetry={() => setRetry((n) => n + 1)}
        testID={`${testID}.query`}
      >
        {(row) =>
          row === null ? (
            <Text style={styles.muted}>{tsales('sales.customerList.notFound')}</Text>
          ) : (
            <CustomerBody
              row={row}
              categories={categories}
              canSetCategory={terms.canSetCategory}
              canSetBon={terms.canSetBon}
              onCategory={onCategory}
              onBon={onBon}
              onEdit={canEdit ? onEdit : undefined}
              onNote={onNote}
              onPromise={onPromise}
              onJoin={joining.canJoin ? onJoin : undefined}
              onSeparate={setParting}
              onKtp={onKtp}
              onNewServisan={onNewServisan}
              onOpenQuote={onOpenQuote}
              owedRows={owedRows}
              owedBack={owedBack}
              onOpenKas={onOpenKas}
              onDepositTake={onDepositTake}
              onDepositBack={onDepositBack}
              onOpenTicket={onOpenTicket}
              onOpenSale={onOpenSale}
              documentPrinter={documentPrinter}
              link={link}
              onLinkAsk={setLinkAsk}
              now={now}
              testID={testID}
            />
          )
        }
      </QueryView>
    </FlowScreen>
  );
}

function CustomerBody({
  row,
  categories,
  canSetCategory,
  canSetBon,
  onCategory,
  onBon,
  onEdit,
  onNote,
  onPromise,
  onJoin,
  onSeparate,
  onKtp,
  onNewServisan,
  onOpenQuote,
  owedRows,
  owedBack,
  onOpenKas,
  onDepositTake,
  onDepositBack,
  onOpenTicket,
  onOpenSale,
  documentPrinter,
  link,
  onLinkAsk,
  now: clock,
  testID,
}: {
  readonly row: CustomerRow;
  readonly categories: readonly PriceCategoryRow[];
  readonly canSetCategory: boolean;
  readonly canSetBon: boolean;
  readonly onCategory: () => void;
  readonly onBon: () => void;
  /** Absent for someone who may not fix their name or number. */
  readonly onEdit?: (() => void) | undefined;
  readonly onNote: () => void;
  readonly onPromise: () => void;
  /** Absent for someone who may not join records of the same customer. */
  readonly onJoin?: (() => void) | undefined;
  readonly onSeparate: (record: JoinedRecord) => void;
  readonly onKtp: (step: 'ktp' | 'ktpView') => void;
  readonly onNewServisan?: ((customer: SaleCustomerRow) => void) | undefined;
  readonly onOpenQuote?: ((quoteId: string) => void) | undefined;
  readonly owedRows: readonly CustomerDebt[];
  readonly owedBack: readonly CustomerDebt[];
  readonly onOpenKas?: ((target: KasOpenTarget | null) => void) | undefined;
  readonly onDepositTake: () => void;
  readonly onDepositBack: () => void;
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  readonly onOpenSale: (saleId: string) => void;
  readonly documentPrinter: DocumentPrinter | null;
  readonly link: OrderLinkForm;
  readonly onLinkAsk: (ask: 'replace' | 'off') => void;
  readonly now: () => number;
  readonly testID: string;
}): React.JSX.Element {
  const sales = useCustomerSales(row.id);
  const quotes = useCustomerQuotes(row, clock);
  const repair = useRepairRuntime();
  const { hasPermission } = repair;
  const deposits = depositAccess(repair);
  // Money is left only by someone the store can reach.
  const canReach = reachable([row, ...row.joined]);
  const payTo = useBillAccounts();
  const written = useCustomerBill(row, owedRows, payTo);
  const bill = billsCustomers(hasPermission) ? written : null;
  const billing = useCustomerBilling(row.id, clock);
  const sending = useSendBill();
  const { say } = useDoneNote();
  const paper = useBillPrint(documentPrinter, row, owedRows, payTo, clock);
  const [billFailed, setBillFailed] = useState(false);
  const sendBill = (): void => {
    if (bill === null) return;
    setBillFailed(false);
    void sending
      .send(row.id, bill, (url) => openLink(url), whatsAppLink)
      .then((outcome) => {
        if (outcome === 'sent') say(tsales('sales.customerList.billSent', { name: row.name }));
        else if (outcome === 'unopened') setBillFailed(true);
      });
  };
  const now = clock();
  const owing = useMemo(() => owingIds(owedRows), [owedRows]);
  const noted = useCustomerNote(row.id);
  const note = noted.status === 'ready' ? noted.data : null;
  // Beside who they are once it says something; until then it waits with their other settings.
  const noteFact = (note: string | null) => (
    <CustomerNoteFact
      note={note}
      onChange={hasPermission(REPAIR_PERMISSION.intake) ? onNote : undefined}
      testID={`${testID}.note`}
    />
  );
  const change = (onPress: () => void, id: string) => (
    <TextButton
      label={tsales('sales.customerList.change')}
      onPress={onPress}
      testID={`${testID}.${id}.change`}
    />
  );
  return (
    <View>
      <View style={styles.top}>
        {/* Changing the name or number sits beside the number, not on a row of its own. */}
        <View>
          <InlineAction
            action={
              onEdit === undefined ? null : (
                <TextButton
                  label={t('core.action.edit')}
                  accessibilityLabel={tsales('sales.customerList.edit')}
                  onPress={onEdit}
                  edge="end"
                  testID={`${testID}.edit`}
                />
              )
            }
          >
            {row.phone === null ? (
              <Text style={styles.phone} testID={`${testID}.phone`}>
                {tsales('sales.customerList.noPhone')}
              </Text>
            ) : (
              <CallPhone phone={row.phone} testID={`${testID}.phone`} />
            )}
          </InlineAction>
          {row.phone === null && onEdit === undefined && deposits.take ? (
            <Text style={styles.since} testID={`${testID}.noPhoneAsk`}>
              {tsales('sales.customerList.noPhoneAsk')}
            </Text>
          ) : null}
          <Text style={styles.since}>
            {tsales('sales.customerList.customerSince', { date: formatDayInText(row.createdAt) })}
          </Text>
        </View>
        {note === null ? null : <FactGrid>{noteFact(note)}</FactGrid>}
        {onNewServisan === undefined ? null : (
          <ButtonRow testID={`${testID}.next`}>
            <Button
              label={tn('repair.action.newIntake')}
              variant="secondary"
              size="compact"
              onPress={() => onNewServisan(buyerOf(row))}
              testID={`${testID}.newServisan`}
            />
          </ButtonRow>
        )}
      </View>
      {owedRows.length === 0 ? null : (
        <Section
          title={tsales('sales.customerList.owed')}
          count={owedRows.length}
          testID={`${testID}.owed`}
        >
          {bonOver(row) === null ? null : (
            <Text style={styles.warning} testID={`${testID}.owes`}>
              {bonOver(row)}
            </Text>
          )}
          <Rows>
            {owedRows.length > 1 ? (
              <AmountRow
                label={tsales('sales.customerList.owedTotal')}
                value={owedTotal(owedRows)}
                strong
                testID={`${testID}.owed.total`}
              />
            ) : null}
            {owedRows.map((debt) => {
              const line = owedLine(debt, now);
              return (
                <AmountRow
                  key={debt.documentId}
                  label={line.label}
                  named
                  detail={line.detail}
                  // The detail takes the row's width under the amount, so it reads in one or two lines.
                  detailWide
                  detailTone={line.overdue ? 'danger' : 'muted'}
                  value={debt.balance}
                  onPress={
                    line.saleId !== null
                      ? () => onOpenSale(line.saleId!)
                      : line.ticketId === null || onOpenTicket === undefined
                        ? undefined
                        : () => onOpenTicket(line.ticketId!)
                  }
                  testID={`${testID}.owed.row.${debt.documentId}`}
                />
              );
            })}
          </Rows>
          <SendProblem
            failed={billFailed}
            errorCode={sending.runner.errorCode}
            testID={`${testID}.sendBillFailed`}
          />
          {bill === null && paper === null ? null : (
            <View style={styles.billActions}>
              <ButtonRow>
                {bill === null ? null : (
                  <Button
                    label={tsales('sales.customerList.sendBill')}
                    variant="secondary"
                    size="compact"
                    disabled={sending.runner.busy}
                    onPress={sendBill}
                    testID={`${testID}.sendBill`}
                  />
                )}
                {paper === null ? null : (
                  <Button
                    label={tsales('sales.bill.paper.print')}
                    variant="secondary"
                    size="compact"
                    busy={paper.printing}
                    onPress={paper.print}
                    testID={`${testID}.printBill`}
                  />
                )}
              </ButtonRow>
            </View>
          )}
          {billing === null ? null : (
            <View style={styles.billActions}>
              <FactGrid>
                <Fact
                  label={tsales('sales.billing.promise')}
                  value={promiseText(billing)}
                  action={
                    <TextButton
                      label={
                        billing.promisedOn === null
                          ? tsales('sales.billing.promiseNote')
                          : tsales('sales.customerList.change')
                      }
                      accessibilityLabel={tsales('sales.billing.promiseNoteFull')}
                      onPress={onPromise}
                      testID={`${testID}.promise.change`}
                    />
                  }
                  wide
                  testID={`${testID}.promise`}
                >
                  {billing.broken ? (
                    <Text style={styles.late}>{tsales('sales.billing.promisePast')}</Text>
                  ) : null}
                </Fact>
                <Fact
                  label={tsales('sales.billing.last')}
                  value={lastBilledText(billing)}
                  wide
                  testID={`${testID}.lastBilled`}
                />
              </FactGrid>
            </View>
          )}
        </Section>
      )}
      {owedBack.length === 0 ? null : (
        <Section title={tm('money.kas.owedBack')} testID={`${testID}.owedBack`}>
          <Rows>
            {owedBack.map((credit) => {
              const line = owedBackLine(credit, hasPermission);
              return (
                <AmountRow
                  key={line.id}
                  label={line.label}
                  named
                  detail={line.note === null ? line.detail : undefined}
                  flag={line.note === null ? null : { text: line.note, tone: 'warning' }}
                  detailWide
                  value={line.amount}
                  onPress={onOpenKas === undefined ? undefined : () => onOpenKas(line.inKas)}
                  testID={`${testID}.owedBack.row.${line.id}`}
                />
              );
            })}
          </Rows>
        </Section>
      )}
      {quotes.length === 0 || onOpenQuote === undefined ? null : (
        <Section
          title={tsales('sales.quotes.title')}
          count={quotes.length}
          testID={`${testID}.quotes`}
        >
          <Rows>
            {quotes.map((quote) => (
              <AmountRow
                key={quote.id}
                label={quote.quoteNumber}
                named
                detail={quoteRowDetail(quote)}
                detailWide
                value={quote.total}
                onPress={() => onOpenQuote(quote.id)}
                testID={`${testID}.quotes.row.${quote.id}`}
              />
            ))}
          </Rows>
        </Section>
      )}
      {canReach && row.deposit > 0 ? (
        <Section title={tsales('sales.deposit.left')} testID={`${testID}.deposits`}>
          <Text style={styles.depositHeld} testID={`${testID}.deposit`}>
            {formatMoney(row.deposit)}
          </Text>
          {deposits.take || deposits.giveBack ? (
            <View style={styles.billActions}>
              <ButtonRow>
                {deposits.take ? (
                  <Button
                    label={tsales('sales.deposit.take')}
                    variant="secondary"
                    size="compact"
                    onPress={onDepositTake}
                    testID={`${testID}.deposit.take`}
                  />
                ) : null}
                {deposits.giveBack ? (
                  <Button
                    label={tsales('sales.deposit.giveBack')}
                    variant="secondary"
                    size="compact"
                    onPress={onDepositBack}
                    testID={`${testID}.deposit.back`}
                  />
                ) : null}
              </ButtonRow>
            </View>
          ) : null}
        </Section>
      ) : null}
      <ComingBookings records={[row, ...row.joined]} now={clock} testID={`${testID}.bookings`} />
      <PastRepairs
        customerId={row.id}
        ticketId=""
        title={tsales('sales.customerList.servisan')}
        owing={owing}
        onOpenTicket={onOpenTicket}
        testID={`${testID}.repairs`}
      />
      {sales.status === 'ready' && sales.data.length > 0 ? (
        <Section
          title={tsales('sales.customerList.bought')}
          count={sales.data.length}
          testID={`${testID}.sales`}
        >
          <Rows>
            {sales.data.map((sale) => {
              const line = customerSaleLine(sale);
              const unpaid = owing.has(line.id);
              return (
                <AmountRow
                  key={line.id}
                  label={line.label}
                  named
                  detail={
                    unpaid && line.flag !== null
                      ? joinFactsWhole([line.detail, line.flag.text])
                      : line.detail
                  }
                  detailWide
                  flag={
                    unpaid
                      ? { text: tsales('sales.customerList.owed'), tone: 'warning' }
                      : line.flag
                  }
                  note={line.now}
                  value={line.amount}
                  tone="muted"
                  onPress={() => onOpenSale(line.id)}
                  testID={`${testID}.sales.row.${line.id}`}
                />
              );
            })}
          </Rows>
        </Section>
      ) : null}
      <Section title={tsales('sales.customerList.settings')} testID={`${testID}.settings`}>
        <FactGrid>
          {row.joined.map((record) => (
            <Fact
              key={record.id}
              label={tsales('sales.join.alsoAs')}
              value={joinedLine(record)}
              action={
                onJoin === undefined ? undefined : (
                  <TextButton
                    label={tsales('sales.join.separate')}
                    accessibilityLabel={tsales('sales.join.separateTitle', { name: record.name })}
                    onPress={() => onSeparate(record)}
                    testID={`${testID}.joined.${record.id}.separate`}
                  />
                )
              }
              wide
              testID={`${testID}.joined.${record.id}`}
            />
          ))}
          {noted.status === 'ready' && note === null ? noteFact(null) : null}
          <Fact
            label={tsales('sales.customerList.category')}
            value={categoryLabel(categories, row.categoryId) ?? categoryNameOf(categories, row)}
            action={canSetCategory ? change(onCategory, 'category') : undefined}
            wide
            testID={`${testID}.category`}
          />
          <Fact
            label={tsales('sales.customerList.bon')}
            value={bonLimitText(row)}
            action={canSetBon ? change(onBon, 'bon') : undefined}
            wide
            testID={`${testID}.bon`}
          />
          {canReach && row.deposit === 0 && deposits.take ? (
            <Fact
              label={tsales('sales.deposit.label')}
              value={tsales('sales.deposit.none')}
              action={
                <TextButton
                  label={tsales('sales.deposit.take')}
                  onPress={onDepositTake}
                  testID={`${testID}.deposit.take`}
                />
              }
              wide
              testID={`${testID}.deposit`}
            />
          ) : null}
          <KtpFact
            row={row}
            onRead={() => onKtp('ktp')}
            onSee={() => onKtp('ktpView')}
            testID={`${testID}.ktp`}
          />
          <OrderLinkFact link={link} onAsk={onLinkAsk} testID={`${testID}.link`} />
        </FactGrid>
      </Section>
      <HistoryRow record={{ id: row.id, name: row.name }} testID={`${testID}.history`} />
      {onJoin === undefined ? null : (
        <View style={styles.clear}>
          <TextButton
            label={tsales('sales.join.action')}
            onPress={onJoin}
            edge="start"
            testID={`${testID}.join`}
          />
        </View>
      )}
    </View>
  );
}

/**
 * "Link pesanan": whether they can order from their own phone, sending it to them, and for owner
 * or Manajer making, replacing or turning it off. Hidden from someone who could only see "none".
 */
function OrderLinkFact({
  link,
  onAsk,
  testID,
}: {
  readonly link: OrderLinkForm;
  readonly onAsk: (ask: 'replace' | 'off') => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const [sendFailed, setSendFailed] = useState(false);
  if (link.state !== 'on' && !link.canManage) return null;
  const message = link.message;
  const send = (): void => {
    if (message === null) return;
    setSendFailed(false);
    sendByWhatsApp(message).catch(() => setSendFailed(true));
  };
  return (
    <Fact
      label={tsales('sales.orderLink.title')}
      value={tsales(
        link.state === 'on'
          ? 'sales.orderLink.on'
          : link.state === 'off'
            ? 'sales.orderLink.none'
            : 'sales.orderLink.needsPhone',
      )}
      action={
        link.state === 'off' ? (
          <TextButton
            label={tsales('sales.orderLink.make')}
            onPress={() => link.make()}
            testID={`${testID}.make`}
          />
        ) : link.state === 'on' && message !== null ? (
          <TextButton
            label={tsales('sales.orderLink.send')}
            onPress={send}
            testID={`${testID}.send`}
          />
        ) : undefined
      }
      wide
      testID={testID}
    >
      {link.state === 'on' && link.canManage ? (
        <View style={styles.linkActions}>
          <TextButton
            label={tsales('sales.orderLink.replace')}
            onPress={() => onAsk('replace')}
            edge="start"
            testID={`${testID}.replace`}
          />
          <TextButton
            label={tsales('sales.orderLink.off')}
            onPress={() => onAsk('off')}
            tone="danger"
            testID={`${testID}.off`}
          />
        </View>
      ) : null}
      {sendFailed ? (
        <Text style={styles.billProblem} testID={`${testID}.sendFailed`}>
          {tsales('sales.receipt.sendFailed')}
        </Text>
      ) : null}
    </Fact>
  );
}

/** "Terima pembayaran" from their page: everything they owe here, servisan included. */
function PayStep({
  chrome,
  customerId,
  printer,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly customerId: string;
  readonly printer: ReceiptPrinter | null;
  readonly onDone: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const customer = useCustomer(customerId);
  const name = customer.status === 'ready' && customer.data !== null ? customer.data.name : '';
  const owed = useCustomerOwed(customerId, name);
  const money = useCustomerMoneyRuntime();
  return (
    <CustomerPayStep
      chrome={chrome}
      owed={name === '' ? { status: 'loading' } : owed}
      money={money}
      customerId={customerId}
      printer={printer}
      onDone={onDone}
      testID={testID}
    />
  );
}

/** Umum by its name, when a customer buys at it. */
function categoryNameOf(categories: readonly PriceCategoryRow[], row: CustomerRow): string {
  const category = categories.find((one) => one.id === row.categoryId);
  return category === undefined ? tsales('sales.category.umum') : categoryName(category);
}

/** "Gabungkan pelanggan yang sama": pick the other record of the same person, then a yes. */
function JoinStep({
  chrome,
  customerId,
  categories,
  find,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly customerId: string;
  readonly categories: readonly PriceCategoryRow[];
  readonly find: string | undefined;
  readonly onDone: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const customer = useCustomer(customerId);
  const row = customer.status === 'ready' ? customer.data : null;
  const picker = useJoinPicker(row ?? { id: customerId, name: '', phone: null }, find);
  const joining = useJoinCustomers();
  const { say } = useDoneNote();
  const [chosen, setOther] = useState<CustomerListRow | null | undefined>(undefined);
  // Come from a number typed that one other record has: that record is the one meant.
  const [only, ...more] =
    find !== undefined && picker.found.status === 'ready' ? picker.found.data : [];
  const other =
    chosen !== undefined
      ? chosen
      : picker.text === find && more.length === 0
        ? (only ?? null)
        : null;
  const ask = other === null || picker.mine === null ? null : joinAsk(picker.mine, other);
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.join.action')}
      dirty={false}
      onBack={onDone}
      busy={joining.runner.busy}
      errorCode={joining.runner.errorCode}
      onClearError={joining.runner.clearError}
      overlay={
        other === null || ask === null ? undefined : (
          <ConfirmSheet
            title={ask.title}
            message={[ask.people, ask.losesBon, ask.effect]
              .filter((part) => part !== null)
              .join('\n\n')}
            confirmLabel={tsales('sales.join.confirm')}
            tone="primary"
            onConfirm={() => {
              setOther(null);
              joining.join(other.id, customerId, () => {
                say(tsales('sales.join.joined', { other: other.name, name: row?.name ?? '' }));
                onDone();
              });
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setOther(null)}
            testID={`${testID}.confirm`}
          />
        )
      }
      testID={testID}
    >
      <Text style={styles.note}>{tsales('sales.join.pickHint', { name: row?.name ?? '' })}</Text>
      <SearchField
        placeholder={tsales('sales.customerList.search')}
        accessibilityLabel={t('core.action.search')}
        clearLabel={t('core.action.clearSearch')}
        value={picker.text}
        onChangeText={picker.setText}
        testID={`${testID}.search`}
      />
      <QueryView
        query={picker.found}
        onBack={onDone}
        onRetry={picker.retry}
        testID={`${testID}.query`}
      >
        {(rows) =>
          rows.length === 0 ? (
            <Text style={styles.joinNone} testID={`${testID}.none`}>
              {picker.none}
            </Text>
          ) : (
            <>
              {picker.heading === null ? null : (
                <Text style={styles.joinLikely} testID={`${testID}.likely`}>
                  {picker.heading}
                </Text>
              )}
              <Rows style={[styles.bleed, styles.joinRows]}>
                {rows.map((found) => (
                  <ListRow
                    key={found.id}
                    primaryText={found.name}
                    secondaryText={joinOptionFacts(found, categories)}
                    onPress={() => setOther(found)}
                    testID={`${testID}.option.${found.id}`}
                  />
                ))}
              </Rows>
            </>
          )
        }
      </QueryView>
    </FlowScreen>
  );
}

/** "Tambah pelanggan": the till's own form, opening the customer's page once saved. */
function NewStep({
  chrome,
  searched,
  onBack,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly searched: string;
  readonly onBack: () => void;
  readonly onDone: (customerId: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  const { say } = useDoneNote();
  const form = useNewCustomer(
    (customer) => onDone(customer.id),
    () => say(tsales('sales.customers.added')),
    searched,
  );
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.customers.newTitle')}
      dirty={form.dirty}
      onBack={onBack}
      // Whoever has the number is most likely this same person, so opening them leads.
      {...(form.holder === null
        ? {
            primaryLabel: tsales('sales.customerList.save'),
            onPrimary: form.save,
            primaryDisabled: !form.ready,
          }
        : {
            primaryLabel: tsales('sales.customers.openHolder', { name: form.holder.name }),
            onPrimary: form.pickHolder,
            primaryDisabled: form.holderFresh,
            secondary: {
              label: tsales('sales.customers.saveNew'),
              onPress: form.save,
              disabled: !form.ready,
              testID: `${testID}.saveNew`,
            },
          })}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <NewCustomerFields form={form} testID={testID} />
    </FlowScreen>
  );
}

/** Fixing their name or number. */
function EditStep({
  chrome,
  customerId,
  onJoin,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly customerId: string;
  /** "Gabungkan" with whoever has the number typed, found by it. */
  readonly onJoin: (find: string) => void;
  readonly onDone: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const customer = useCustomer(customerId);
  const form = useCustomerEditForm();
  const { canJoin } = useJoinCustomers();
  const { say } = useDoneNote();
  const row = customer.status === 'ready' ? customer.data : null;
  const [joinAsked, setJoinAsked] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (row !== null && !started.current) {
      started.current = true;
      form.start(row);
    }
  }, [row, form]);
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.customerList.editTitle')}
      dirty={form.changed}
      onBack={onDone}
      overlay={
        // Joining leaves this form, and what was typed with it.
        joinAsked ? (
          <ConfirmSheet
            title={tsales('sales.join.leaveTitle')}
            message={tsales('sales.join.leaveHint')}
            confirmLabel={tsales('sales.join.leaveConfirm')}
            tone="primary"
            onConfirm={() => onJoin(form.phone.trim())}
            cancelLabel={tsales('sales.customerList.discard.keep')}
            onCancel={() => setJoinAsked(false)}
            testID={`${testID}.join.confirm`}
          />
        ) : undefined
      }
      primaryLabel={tsales('sales.customerList.save')}
      primaryDisabled={!form.ready}
      onPrimary={() => {
        if (row === null) return;
        form.save(row, () => {
          say(tsales('sales.customerList.editSaved'));
          onDone();
        });
      }}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View style={styles.fields}>
        <TextInput
          label={tsales('sales.customers.name')}
          value={form.name}
          onChangeText={form.setName}
          maxLength={200}
          autoCapitalize="words"
          testID={`${testID}.name`}
        />
        <TextInput
          label={tsales('sales.customers.phone')}
          value={form.phone}
          onChangeText={form.setPhone}
          keyboardType="phone-pad"
          maxLength={40}
          errorMessage={form.phoneProblem ?? undefined}
          testID={`${testID}.phone`}
        />
        {form.holders.length === 0 ? null : (
          <SameNumber
            name={form.holders.map((one) => one.name).join(', ')}
            action={tsales('sales.join.confirm')}
            onAct={
              !canJoin
                ? undefined
                : () => {
                    // The number typed is on the other record already; only a new name is lost.
                    if (form.name.trim() === (row?.name ?? '')) onJoin(form.phone.trim());
                    else setJoinAsked(true);
                  }
            }
            testID={`${testID}.sameNumber`}
          />
        )}
      </View>
    </FlowScreen>
  );
}

/** Choosing their category, or typing their own bon limit. */
function TermsStep({
  chrome,
  kind,
  customerId,
  categories,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly kind: 'category' | 'bon';
  readonly customerId: string;
  readonly categories: readonly PriceCategoryRow[];
  readonly onDone: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const customer = useCustomer(customerId);
  const form = useCustomerTermsForm(customerId);
  const { say } = useDoneNote();
  const row = customer.status === 'ready' ? customer.data : null;
  const [picked, setPicked] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (row !== null && !started.current) {
      started.current = true;
      form.startBon(row);
    }
  }, [row, form]);
  const done = (note: string) => () => {
    say(note);
    onDone();
  };
  if (kind === 'category') {
    const chosen = categories.find((one) => one.id === (picked ?? row?.categoryId));
    const changed = row !== null && chosen !== undefined && chosen.id !== row.categoryId;
    return (
      <FlowScreen
        chrome={chrome}
        title={tsales('sales.customerList.chooseCategory')}
        dirty={changed}
        onBack={onDone}
        primaryLabel={tsales('sales.customerList.save')}
        primaryDisabled={!changed}
        onPrimary={() => {
          if (chosen === undefined) return;
          form.setCategory(
            chosen.isUmum ? null : chosen.id,
            done(tsales('sales.customerList.categorySaved')),
          );
        }}
        busy={form.runner.busy}
        errorCode={form.runner.errorCode}
        onClearError={form.runner.clearError}
        testID={testID}
      >
        {row !== null && row.phone === null ? (
          <Text style={styles.note} testID={`${testID}.needsPhone`}>
            {tsales('sales.refusal.needsPhone')}
          </Text>
        ) : null}
        <Rows style={styles.bleed}>
          {categories.map((category) => (
            <ListRow
              key={category.id}
              primaryText={categoryName(category)}
              secondaryText={categoryBonOption(category)}
              selected={chosen?.id === category.id}
              onPress={() => setPicked(category.id)}
              testID={`${testID}.option.${category.id}`}
            />
          ))}
        </Rows>
      </FlowScreen>
    );
  }
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.customerList.bonTitle')}
      dirty={form.bonDirty}
      onBack={onDone}
      primaryLabel={tsales('sales.customerList.save')}
      onPrimary={() => form.saveBon(done(tsales('sales.customerList.bonSaved')))}
      primaryDisabled={!form.bonReady || !form.bonDirty}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View style={styles.fields}>
        <SegmentedControl
          options={BON_MODES.map((value) => ({
            value,
            label: tsales(BON_MODE_LABEL[value]),
          }))}
          value={form.bonMode}
          onChange={form.setBonMode}
          testID={`${testID}.mode`}
        />
        {/* What their category gives, so "Ikut kategori" says what it means. */}
        {row === null || form.bonMode !== 'category' ? null : (
          <Text style={styles.muted} testID={`${testID}.categoryBon`}>
            {categoryBonText(row, categories)}
          </Text>
        )}
        {form.bonMode !== 'own' ? null : (
          <TextInput
            label={tsales('sales.customerList.bonField', { name: row?.name ?? '' })}
            value={groupedRupiah(form.bonDigits)}
            onChangeText={(text) => {
              if (acceptsRupiahText(text, MAX_BON_LIMIT)) form.setBonDigits(text);
            }}
            keyboardType="number-pad"
            prefix={tsales('sales.amount.currency')}
            testID={`${testID}.amount`}
          />
        )}
      </View>
    </FlowScreen>
  );
}

/** "Janji bayar": the day the customer said they will pay, or taking it off again. */
function PromiseStep({
  chrome,
  customerId,
  now,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly customerId: string;
  readonly now: () => number;
  /** What to say once kept; null when left as it was. */
  readonly onDone: (said: string | null) => void;
  readonly testID: string;
}): React.JSX.Element {
  const billing = useCustomerBilling(customerId, now);
  const form = usePromiseForm(customerId, billing?.promisedOn ?? null, now, onDone);
  const [removing, setRemoving] = useState(false);
  const name = billing?.name ?? '';
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.billing.promise')}
      dirty={form.changed}
      onBack={() => onDone(null)}
      primaryLabel={t('core.action.save')}
      onPrimary={form.save}
      primaryDisabled={!form.changed}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      overlay={
        removing && form.remove !== null ? (
          <ConfirmSheet
            title={tsales('sales.billing.promiseRemoveTitle')}
            message={tsales('sales.billing.promiseRemoveHint', { name })}
            confirmLabel={tsales('sales.billing.promiseRemove')}
            onConfirm={() => {
              setRemoving(false);
              form.remove?.();
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setRemoving(false)}
            testID={`${testID}.remove.confirm`}
          />
        ) : undefined
      }
      testID={testID}
    >
      {billing === null ? null : (
        <View style={styles.fields}>
          {form.before === null ? null : (
            <Text style={styles.late} testID={`${testID}.before`}>
              {form.before}
            </Text>
          )}
          <Text style={styles.phone}>{tsales('sales.billing.promiseDay', { name })}</Text>
          <SegmentedControl
            options={form.quick.options}
            value={form.quick.value}
            onChange={form.quick.pick}
            testID={`${testID}.quick`}
          />
          <DayField
            label={tsales('sales.billing.promiseDate')}
            value={form.day}
            onChange={form.setDay}
            now={form.now}
            min={form.now}
            max={form.max}
            testID={`${testID}.day`}
          />
          {form.remove === null ? null : (
            <View style={styles.remove}>
              <TextButton
                label={tsales('sales.billing.promiseRemove')}
                tone="danger"
                onPress={() => setRemoving(true)}
                testID={`${testID}.remove`}
              />
            </View>
          )}
        </View>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  // For all that is owed, so clear of the last debt.
  billActions: { marginTop: space.md },
  // Choice rows reach through the gutter, so their text sits on the column's edge.
  bleed: { marginHorizontal: -space.lg },
  top: { gap: space.lg },
  depositHeld: { ...type.bodyBold, ...numeric, color: color.text },
  // Taking a promise off stands apart from noting one, at the page's end.
  remove: { alignItems: 'center', marginTop: space.xl },
  shown: { marginTop: space.sm, marginBottom: space.sm },
  phone: { ...type.bodyBold, color: color.text },
  muted: { ...type.body, color: color.textMuted },
  since: { ...type.bodySm, color: color.textMuted },
  clear: { marginTop: space.md, alignItems: 'flex-start' },
  fields: { gap: space.lg },
  joinNone: { ...type.body, color: color.textMuted, marginTop: space.lg },
  joinLikely: { ...type.bodyBold, color: color.text, marginTop: space.lg },
  joinRows: { marginTop: space.sm },
  note: { ...type.body, color: color.textMuted, marginBottom: space.md },
  warning: { ...type.caption, color: color.warning, marginTop: space.xs },
  linkActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, marginTop: space.xs },
  late: { ...type.bodySm, fontWeight: '600', color: color.danger },
  billProblem: { ...type.bodySm, color: color.danger, marginTop: space.sm },
});
