// Perlu dicek on the counter PC: the same sections in the same order as the phone
// (`ATTENTION_SECTIONS`), as tabs over one table at a time that fills the page and keeps its header.
// Every section's table has the same columns: what, what it is on, why, who and when, and the value. A request
// or a part in another Kualitas opens its servisan beside the table; a flagged cash record or stock
// count opens beside it too, with "Tandai sudah dicek" there, and ticked rows are marked together;
// a price under the owner's margin opens beside it with its answers.
// What else waits sits under the table as links to the page where it is worked off. One search
// runs over the section open, and requests filter by kind, in the shared table.
import type { MoneyEntryRow } from '../../money/queries.js';
import type { OpenedReturn } from '../../purchasing/claims/claim-list.js';
import { holdLastWord, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Menu,
  Chip,
  ConfirmDialog,
  Fact,
  FactGrid,
  IconButton,
  LIST_PANE,
  listPaneGrid,
  OverflowText,
  PageHeader,
  PhotoFace,
  PhotoViewer,
  SearchField,
  StatePanel,
  Tabs,
  type ColumnDef,
} from '@bolusi/ui-web';
import { useDataArriving, useDataStalled } from '@bolusi/ui/arrival';
import {
  Banknote,
  ChartNoAxesColumn,
  Check,
  CheckCheck,
  ClipboardCheck,
  Clock,
  CloudOff,
  FileText,
  RefreshCw,
  ShoppingCart,
  SkipForward,
  TriangleAlert,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { ApprovalDialog } from '../../approvals/desktop/ApprovalViews.js';
import { approvalKindKey, ta } from '../../approvals/i18n.js';
import { useApprovalAnswers } from '../../approvals/decide.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { useKeptPane } from '../../screen-kit/desktop/kept-pane.js';
import { PaneActions } from '../../screen-kit/desktop/pane-actions.js';
import { ChoiceFacet, TableFrame } from '../../screen-kit/desktop/table.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import { changeView, tableView, useTableView, viewRows } from '../../screen-kit/table-view.js';
import { refusedMessage, useDoneNote, useLeftAs, useTick } from '../../screen-kit/index.js';
import {
  ATTENTION_SECTION_COPY,
  VISIT_DECIDES,
  attentionEmpty,
  askedItem,
  attentionGroups,
  comparePhotos,
  flaggedPhotoCopy,
  attentionTime,
  describeAttentionRequest,
  pricesWaitText,
  useAttention,
  unbrokenParts,
  useMarkAllCountsChecked,
  useChangeRusakCause,
  useMarkCountChecked,
  type AttentionCount,
  type AttentionItem,
  type AttentionLine,
  type AttentionRequest,
  type AttentionSection,
  recordLeads,
  useOpenRecord,
  type ReportSpot,
  type FlaggedRow,
} from '../attention.js';
import {
  ATTENTION_BAND_TITLE,
  ATTENTION_BANDS,
  type AttentionBand,
  SECTION_BAND,
  attentionLists,
  bandOf,
  rankedAttention,
  rankedKinds,
  kindTitle,
  RANKED_SEARCH,
  rankedRowId,
  type RankedRow,
  type ServerRow,
} from '../attention-rank.js';
import type { RusakCause } from '../../inventory/constants.js';
import { RusakCausePicker } from '../../inventory/desktop/RusakCausePicker.js';
import { UNCOLLECTED_REFRESH_MS } from '../flows.js';
import { heldLine, type HeldWork } from '../held-work.js';
import type { HeldWorkGroup } from '@bolusi/schemas';
import { setupTitle, useStoreSetup, type StoreSetup } from '../store-setup.js';
import { StoreSetupGuide } from './StoreSetupList.js';
import { waitingBrowserLine, type WaitingBrowser } from '../waiting-browsers.js';
import { tn } from '../i18n.js';
import { answersInPlace } from '../approval-copy.js';
import { moneyRuntimeOf, useRepairRuntime } from '../runtime.js';
import { photoLabels, usePhotoState } from './parts.js';
import { capturedThumbnailRef, type ThumbnailRef } from '../../screen-kit/index.js';
import type { MediaRef } from '@bolusi/schemas';
import type { IntakeDraft } from '../flows.js';
import { useMarginAnswers } from '../price-margins.js';
import type { CostPrefill } from '../../money/kas.js';
import { tm } from '../../money/i18n.js';
import {
  keepsRecurringCosts,
  recurringDueCopy,
  recurringPrefill,
  useSkipRecurringMonth,
  type RecurringDue,
} from '../../money/recurring-forms.js';
import {
  HANDOVER_ANSWER_KEY,
  handoverAnswers,
  handoverCopy,
  useHandoverAnswer,
} from '../../money/handovers.js';
import type { PaymentCheckOutcome } from '../../money/constants.js';
import { MoneyRuntimeProvider } from '../../money/runtime.js';
import { SettleDepositDialog } from '../../money/desktop/PaymentChecks.js';
import { HeldWorkPanel } from './HeldWorkPanel.js';
import { MarginPane } from './MarginPane.js';
import { TicketPane } from './TicketPane.js';

/** Every line of the table: what this device holds, and what only the server does. */
type DeskRow = RankedRow | ServerRow;

const LOADING = { status: 'loading' } as const;

export interface AttentionPageProps {
  /** Whether this store keeps servisan; a Gudang does not, so search names no servisan. */
  readonly servisan?: boolean;
  readonly now: () => number;
  /** This person's own changes the server refused, still to be looked at. */
  readonly refused: number;
  readonly onOpenList: (list: AttentionCount) => void;
  /**
   * A request or a flag to open as its row would (a clicked notification), once Perlu dicek has it:
   * one still on its way opens when it arrives, unless this person opened something else first.
   */
  readonly openId?: string | undefined;
  /** A supplier order a flagged delivery came on; absent where Belanja does not open. */
  readonly onOpenOrder?: ((orderId: string) => void) | undefined;
  /** Opens someone's pay in Gaji; absent where this person does not run it. */
  readonly onOpenPay?: ((userId: string) => void) | undefined;
  /** A cash record opened in Kas, to cancel it or to read it; absent where Kas does not open from here. */
  readonly onOpenEntry?: ((entry: MoneyEntryRow, opensTo: 'cancel' | 'read') => void) | undefined;
  /** The report behind a flagged record; absent where Laporan does not open. */
  readonly onOpenReport?: ((report: ReportSpot) => void) | undefined;
  /** Opens a servisan a flagged record is on. */
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  /** A customer's page, from their bon to follow up; absent where Pelanggan does not open. */
  readonly onOpenCustomer?: ((customerId: string) => void) | undefined;
  /**
   * Kas's store-cost form filled in for a month of a monthly cost ("Biaya rutin"), where the receipt
   * photo is taken and it is saved; absent where Kas does not open from here.
   */
  readonly onRecordCost?: ((prefill: CostPrefill) => void) | undefined;
  /**
   * Belanja's Retur with one return open, or one supplier's parts of "Siap diklaim"; absent where
   * Belanja does not open.
   */
  readonly onOpenReturns?: ((open: OpenedReturn) => void) | undefined;
  readonly onOpenSyncStatus?: (() => void) | undefined;
  readonly onStartClaim?: ((draft: IntakeDraft) => void) | undefined;
  /** Opens a part taken for a servisan on its Barang page; without it the part's name only reads. */
  readonly onOpenPart?: ((itemId: string) => void) | undefined;
  /**
   * Another store's Perlu dicek, opened from this PC (a store visit): every request is answered in
   * its dialog, naming its servisan; its owner decisions open where they are made, and the rest,
   * worked on with hands at the store, only counts.
   */
  readonly visiting?: boolean | undefined;
  /** Work of staff who have since left, for an owner who may take it in; online only. */
  readonly heldWork?: HeldWork | undefined;
  /** Browsers waiting for this owner's approval, opened on Perangkat; online only. */
  readonly browsers?:
    { readonly waiting: readonly WaitingBrowser[]; readonly onOpen: () => void } | undefined;
  /** What the store still lacks before its first day, for an owner (store-setup.tsx). */
  readonly setup?: StoreSetup | undefined;
  /** A note from the app above the lists, such as the web app's offer of notifications; it
   *  brings its own room (px-6 pb-3, as the held work below). */
  readonly notice?: ReactNode;
}

const TEST_ID = 'repair.desk.attention';
const SETUP_ID = `${TEST_ID}.setup`;
const NO_KINDS: { readonly kinds: readonly string[] } = { kinds: [] };

export function AttentionPage({
  now,
  refused,
  onOpenList,
  openId,
  onOpenOrder,
  onOpenPay,
  onOpenEntry,
  onOpenReport,
  onOpenTicket,
  onOpenCustomer,
  onRecordCost,
  onOpenReturns,
  onOpenSyncStatus,
  onStartClaim,
  onOpenPart,
  heldWork,
  browsers,
  setup,
  notice,
  servisan = true,
  visiting = false,
}: AttentionPageProps): React.JSX.Element {
  const [reloadNonce, setReloadNonce] = useState(0);
  const hour = useTick(UNCOLLECTED_REFRESH_MS);
  const { query, prices } = useAttention(
    now,
    `desk.attention:${String(reloadNonce)}:${String(hour)}`,
  );
  const reload = (): void => setReloadNonce((n) => n + 1);
  const runtime = useRepairRuntime();
  // A request about a person (a kasbon) has no servisan to open: it is answered in a dialog here.
  // A request with no servisan (a kasbon, a cash-out) is answered over Perlu dicek itself.
  const [deciding, setDeciding] = useState<AttentionRequest | null>(null);
  // The row open beside the table.
  const [open, setOpen] = useState<AttentionItem | null>(null);
  // The one kind being read, or null for all of them ranked.
  // Still picked, and as far down, on the way back from what a row opened.
  const [chosen, setChosen] = useLeftAs<AttentionSection | AttentionBand | null>(
    visiting ? 'attention.visit.kind' : 'attention.kind',
    null,
  );
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const tableRef = useRef<HTMLDivElement>(null);
  const loaded = query.status === 'ready' ? query.data : null;
  const readAt = now();
  // The held records being read.
  const [reading, setReading] = useState<HeldWorkGroup | null>(null);
  const onServer = useMemo(
    (): readonly ServerRow[] => [
      ...(heldWork?.groups ?? []).map((group) => ({
        section: 'heldWork' as const,
        id: heldId(group),
        stake: null,
        line: heldRowLine(group, readAt),
      })),
      ...(browsers?.waiting ?? []).map((browser) => ({
        section: 'browser' as const,
        id: browser.id,
        stake: null,
        line: { ...waitingBrowserLine(browser), note: browser.detail, meta: '' },
      })),
    ],
    [heldWork?.groups, browsers?.waiting, readAt],
  );
  // A new PC's first sync is still bringing the store's records: an empty worklist is not news yet.
  const arriving = useDataArriving();
  const stalled = useDataStalled();
  const { steps: setupSteps, limitRoles } = useStoreSetup(setup?.port, now);
  // A first sync still bringing the store's records would list them as missing.
  const setupShown = !arriving && setup !== undefined && setupSteps.length > 0;
  const nothingElse = onServer.length === 0 && loaded !== null && attentionEmpty(loaded, refused);
  const setupAlone = setupShown && nothingElse;
  const waitingForData =
    arriving && loaded !== null && attentionEmpty(loaded, refused) && onServer.length === 0;
  const groups = useMemo(
    () => (loaded === null ? [] : rankedKinds(attentionGroups(loaded, readAt))),
    [loaded, readAt],
  );
  const lists = useMemo(
    () => (loaded === null ? [] : attentionLists(loaded, refused)),
    [loaded, refused],
  );
  // On a store visit the owner's decisions open; the rest stay with the store's own devices.
  const atStore = visiting ? lists.filter((list) => !VISIT_DECIDES.has(list.id)) : [];
  // Everything that waits in one ranked list, as on the phone.
  const ranked = useMemo(
    (): readonly DeskRow[] => [
      // People wait on these, as on a request: they lead the list.
      ...onServer,
      ...rankedAttention(
        groups,
        lists.filter((list) => !visiting || VISIT_DECIDES.has(list.id)),
      ).flatMap((band) => band.rows),
    ],
    [onServer, groups, lists, visiting],
  );
  // The kind picked, or all of them once it has emptied.
  const current = groups.find((group) => group.section === chosen) ?? null;
  const held = ATTENTION_BANDS.filter((one) => ranked.some((row) => bandOf(row) === one));
  // One group alone is all of the list.
  const bands = held.length > 1 ? held : [];
  const band = bands.find((one) => one === chosen) ?? null;
  const kindsByBand = ATTENTION_BANDS.flatMap((one) =>
    groups.filter((group) => SECTION_BAND[group.section] === one),
  );
  // A price under the margin is read again once its part is named, so its pane shows the row as it
  // is now, and closes once the row has left the section.
  const shownOpen =
    open?.section === 'margins'
      ? (groups
          .flatMap((group) => group.items)
          .find((item) => rankedRowId(item) === rankedRowId(open)) ?? null)
      : open;
  // What a row is on and why get columns of their own, so a section reads across like a table; a
  // column out of sight (folded beside an open pane, or hidden) moves back under the row's title.
  const [hiddenColumns, setHiddenColumns] = useState<readonly string[]>([]);
  // Among all kinds an open pane says who and when, so its row stays short enough to read on past.
  const foldedUnder =
    current === null && shownOpen !== null
      ? hiddenColumns.filter((column) => column !== 'meta')
      : hiddenColumns;
  // A column no row in the section fills (no reasons on cash records) is left out, its room going
  // to the others.
  const sectionItems: readonly DeskRow[] = useMemo(
    () => current?.items ?? (band === null ? ranked : ranked.filter((row) => bandOf(row) === band)),
    [current, band, ranked],
  );
  const filled = useMemo(
    () => ({
      on: sectionItems.some((item) => item.line.on !== null),
      note: sectionItems.some((item) => item.line.note !== null),
      meta: sectionItems.some((item) => item.line.meta !== ''),
      wideValue: sectionItems.some((item) => (item.line.value?.length ?? 0) > PLAIN_AMOUNT),
    }),
    [sectionItems],
  );
  // A request this person may answer is approved or rejected on its row, with no note; the row
  // still opens it in full. One beyond their limit only opens, to say why.
  const done = useDoneNote();
  const inline = useApprovalAnswers(runtime.approvals, (notice) => {
    done.say(notice);
    setOpen(null);
    reload();
  });
  const answersHere = (item: DeskRow): boolean =>
    item.section === 'requests' && inline.answerable(item.request.request);
  const answerCell =
    // Among other kinds the buttons would take their room from every row: a request opens there.
    current !== null && sectionItems.some(answersHere)
      ? (item: DeskRow): ReactNode =>
          !answersHere(item) || item.section !== 'requests' ? null : (
            <RowAnswer
              what={item.line.what}
              busy={inline.answering === item.request.request.id}
              disabled={inline.runner.busy}
              onAnswer={(approve) => inline.answer(item.request.request, approve)}
              testId={`${TEST_ID}.answer.${item.id}`}
            />
          )
      : null;
  const synonyms = useShopSynonyms();
  const [view, setView] = useTableView('repair.attention.items', () =>
    tableView<typeof NO_KINDS>(NO_KINDS),
  );
  // The kind filter narrows only requests; every other section reads whole.
  const kindFiltered = current?.section === 'requests' && view.facets.kinds.length > 0;
  const shown = useMemo(
    () =>
      // A worklist read whole, so a tick is never left on a page out of sight.
      viewRows(
        sectionItems,
        { ...view, page: 1, pageSize: Number.MAX_SAFE_INTEGER },
        {
          ...RANKED_SEARCH,
          matches: (item, facets) =>
            item.section !== 'requests' ||
            facets.kinds.length === 0 ||
            facets.kinds.includes(item.request.request.kind),
        },
        synonyms,
      ),
    [sectionItems, view, synonyms],
  );
  // The groups of the ranked list, each named with its count on the first of its rows.
  const leads = new Map<DeskRow, BandLead>();
  if (current === null && band === null) {
    shown.rows.forEach((row, n) => {
      const band = bandOf(row);
      const before = shown.rows[n - 1];
      if (before !== undefined && bandOf(before) === band) return;
      const title = tn(ATTENTION_BAND_TITLE[band]);
      const count = ranked.filter((other) => bandOf(other) === band).length;
      leads.set(row, { title, count: view.text === '' ? count : null });
    });
  }
  useKeptPane(
    tableRef,
    `${visiting ? 'attention.visit' : 'attention'}.scroll.${current?.section ?? 'all'}`,
    shown.rows.length > 0,
  );
  const columns = attentionColumns(foldedUnder, filled, answerCell, current === null);
  const kindOptions =
    current?.section === 'requests'
      ? [
          ...new Set(
            current.items.flatMap((item) =>
              item.section === 'requests' ? [item.request.request.kind] : [],
            ),
          ),
        ].map((kind) => ({ value: kind, label: ta(approvalKindKey(kind)) }))
      : [];
  const check = useMarkCountChecked(() => {
    setOpen(null);
    reload();
  });
  const rusakCause = useChangeRusakCause(reload);
  const checkAll = useMarkAllCountsChecked(() => {
    setTicked(new Set());
    reload();
  });
  const answers = useMarginAnswers(() => {
    setOpen(null);
    reload();
  });
  const [askingAll, setAskingAll] = useState<readonly FlaggedRow[] | null>(null);
  // Each row opens where it is worked off.
  const [asked, setAsked] = useState(openId);
  const select = (item: DeskRow): void => {
    setAsked(undefined);
    if (item.section === 'heldWork')
      setReading(heldWork?.groups.find((group) => heldId(group) === item.id) ?? null);
    // Approved on Perangkat, where its confirmation lives.
    else if (item.section === 'browser') browsers?.onOpen();
    else if (item.section === 'list') onOpenList(item.id);
    else if (item.section === 'requests' && (visiting || answersInPlace(item.request.request)))
      setDeciding(item.request);
    // A customer's bon is followed up on their page.
    else if (item.section === 'bon') onOpenCustomer?.(item.bon.customerId);
    // The order takes the price and the bill.
    else if (item.section === 'incomplete') onOpenOrder?.(item.delivery.id);
    // A THR is paid on the person's page in Gaji.
    else if (item.section === 'thr') onOpenPay?.(item.thr.userId);
    // A claim is sent from Belanja's "Siap diklaim"; a return is chased there.
    else if (item.section === 'claimSoon') onOpenReturns?.({ claimsOf: item.claim.key });
    else if (item.section === 'unanswered') onOpenReturns?.({ returnId: item.waiting.id });
    // Another store's servisan is worked on its own devices.
    else if (!(visiting && (item.section === 'wrongGrades' || item.section === 'outsidePay')))
      setOpen(item);
  };
  useEffect(() => {
    if (asked === undefined || loaded === null) return;
    const item = askedItem(loaded, readAt, asked);
    if (item !== undefined) select(item);
    // Looked up again each time the list is read; the handlers of that moment open it.
  }, [asked, loaded]);
  const close = (): void => {
    setOpen(null);
    tableRef.current?.focus();
  };
  // A month of a monthly cost an owner is asked to skip.
  const [skipping, setSkipping] = useState<RecurringDue | null>(null);
  const skipper = useSkipRecurringMonth(runtime.money, () => {
    setOpen(null);
    reload();
  });
  const skips = !visiting && keepsRecurringCosts(runtime.money);
  // Cash handed to the owner: their answer, and the one that never came being settled.
  const handover = useHandoverAnswer(runtime.money, () => {
    setOpen(null);
    reload();
  });
  const [settling, setSettling] = useState<MoneyEntryRow | null>(null);
  const settleRuntime = useMemo(() => moneyRuntimeOf(runtime, () => null), [runtime]);

  const flaggedRows =
    current === null
      ? []
      : current.items.flatMap((item) => ('flagged' in item ? [item.flagged] : []));
  const tickedRows = flaggedRows.filter((row) => ticked.has(row.conflictId));
  const section =
    current === null
      ? `${TEST_ID}.all`
      : `${TEST_ID}.${ATTENTION_SECTION_COPY[current.section].id}s`;

  // Under the list: the step for ticked rows, else browsers waiting on Perangkat, and on
  // a store visit what only that store's own devices can work on. One line, so the table above keeps its height on a short window.
  const waitingNav = (): React.JSX.Element | null =>
    tickedRows.length > 0 ? (
      // Ticked flagged rows are marked together, after a yes; the step keeps one place, in sight
      // however many kinds the tabs hold.
      <div className="flex justify-end border-t border-border px-6 py-3">
        <Button
          label={tn('repair.attention.countChanges.checkTicked', { count: tickedRows.length })}
          variant="primary"
          disabled={check.runner.busy || checkAll.bulk.busy}
          onClick={() => setAskingAll(tickedRows)}
          data-testid={`${section}.checkTicked`}
        />
      </div>
    ) : atStore.length === 0 ? null : (
      <nav
        aria-label={tn('repair.attention.atStore')}
        // One line beside an open pane, scrolling sideways like the table's toolbar, so it never
        // stands taller than the pane's action bar.
        data-scroll-x="row"
        className={`flex items-center gap-6 overflow-x-auto whitespace-nowrap px-6 py-3 ${ranked.length === 0 ? '' : 'border-t border-border'} [mask-image:linear-gradient(to_right,black_calc(100%-32px),transparent)] [scrollbar-width:none]`}
        data-testid={`${TEST_ID}.lists`}
      >
        {atStore.length === 0 ? null : (
          // Worked on with hands at that store, on its own devices: said once, counted only.
          <span
            className="flex shrink-0 items-center gap-6 text-body text-text-muted"
            data-testid={`${TEST_ID}.atStore`}
          >
            <span className="text-small font-semibold">{tn('repair.attention.atStore')}</span>
            {atStore.map((list) => (
              <span
                key={list.id}
                className="flex min-h-8 items-center gap-2"
                data-testid={`${TEST_ID}.list.${list.id}`}
              >
                {list.line.what}
                <span className="tabular rounded-full bg-surface-alt px-2 text-small font-semibold">
                  {list.line.value}
                </span>
              </span>
            ))}
          </span>
        )}
      </nav>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
      <PageHeader
        // A new store has nothing to check yet: the page is its setup.
        title={tn(setupAlone ? 'repair.setup.title' : 'repair.attention.title')}
      >
        {groups.length === 0 ? null : (
          <SearchField
            value={view.text}
            onChange={(text) => setView(changeView(view, { text }))}
            placeholder={tn(
              servisan ? 'repair.attention.searchHint' : 'repair.attention.searchHintGudang',
            )}
            label={t('core.action.search')}
            clearLabel={t('core.table.clearSearch')}
            shortcut="/"
            className="w-full max-w-[520px]"
            testId={`${TEST_ID}.search`}
          />
        )}
      </PageHeader>
      <div className="flex min-h-0 flex-1 flex-col @container">
        <div className={listPaneGrid(shownOpen !== null)}>
          <div className="flex min-h-0 min-w-0 flex-col">
            {notice}
            {heldWork === undefined ? null : (
              <HeldWorkPanel
                held={heldWork}
                open={reading}
                onOpen={setReading}
                readAt={readAt}
                testId={TEST_ID}
              />
            )}
            {waitingForData && stalled ? (
              <StatePanel
                icon={CloudOff}
                title={t('sync.firstSync.stalled')}
                hint={t('sync.firstSync.stalledHint')}
                testId={`${TEST_ID}.stalled`}
              />
            ) : query.status !== 'ready' || waitingForData ? (
              <QueryPanel query={waitingForData ? LOADING : query} onRetry={reload}>
                {() => null}
              </QueryPanel>
            ) : nothingElse ? (
              setupShown ? (
                // Nothing else waits: the list has the page, all of it in sight.
                <>
                  <div className="min-h-0 scroll-pane-6 pb-6" data-testid={SETUP_ID}>
                    <p className="pb-4 text-body text-text-muted">{tn('repair.setup.lead')}</p>
                    <StoreSetupGuide
                      steps={setupSteps}
                      limitRoles={limitRoles}
                      onOpen={setup.onOpen}
                      testId={SETUP_ID}
                    />
                  </div>
                  {waitingNav()}
                </>
              ) : prices !== null ? (
                // Not empty news before the prices are looked at.
                <QueryPanel query={prices} onRetry={reload}>
                  {() => null}
                </QueryPanel>
              ) : (
                <StatePanel
                  icon={ClipboardCheck}
                  title={tn('repair.attention.empty')}
                  testId={`${TEST_ID}.empty`}
                />
              )
            ) : (
              <>
                {setupShown ? (
                  // One line over the work that waits: the next step, and the rest in a menu.
                  <nav
                    aria-label={tn('repair.setup.title')}
                    data-scroll-x="row"
                    className="flex shrink-0 items-center gap-6 overflow-x-auto whitespace-nowrap px-6 pb-3 [mask-image:linear-gradient(to_right,black_calc(100%-32px),transparent)] [scrollbar-width:none]"
                    data-testid={SETUP_ID}
                  >
                    <span className="shrink-0 text-small font-semibold text-text-muted">
                      {tn('repair.setup.title')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setup.onOpen(setupSteps[0]!)}
                      className="flex min-h-8 shrink-0 items-center rounded-xs text-body text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                      data-testid={`${SETUP_ID}.${setupSteps[0]!}`}
                    >
                      {setupTitle(setupSteps[0]!, limitRoles)}
                    </button>
                    {setupSteps.length === 1 ? null : (
                      <Menu
                        align="start"
                        trigger={
                          <Button
                            label={tn('repair.setup.more', { count: setupSteps.length - 1 })}
                            variant="text"
                            size="sm"
                            data-testid={`${SETUP_ID}.more`}
                          />
                        }
                        items={setupSteps.slice(1).map((step) => ({
                          key: step,
                          label: setupTitle(step, limitRoles),
                          onSelect: () => setup.onOpen(step),
                          testId: `${SETUP_ID}.${step}`,
                        }))}
                      />
                    )}
                  </nav>
                ) : null}
                {ranked.length === 0 ? null : (
                  <>
                    <div className="flex flex-col gap-2 px-6 pb-2 empty:hidden">
                      <ActionError
                        errorCode={check.runner.errorCode}
                        onDismiss={check.runner.clearError}
                      />
                      <ActionError
                        errorCode={inline.runner.errorCode}
                        onDismiss={inline.runner.clearError}
                      />
                      {checkAll.bulk.refused.length === 0 ? null : (
                        <Banner
                          tone="danger"
                          message={refusedMessage(checkAll.bulk.refused)}
                          onDismiss={checkAll.bulk.clear}
                          dismissLabel={t('core.action.close')}
                        />
                      )}
                    </div>
                    <section className="flex min-h-0 flex-1 flex-col">
                      <TableFrame
                        listKey={current?.section ?? band ?? 'all'}
                        view={view}
                        onViewChange={setView}
                        rows={shown.rows}
                        total={shown.total}
                        loading={false}
                        paged={false}
                        columns={columns}
                        lockedColumns={['kind', 'what']}
                        getRowId={rankedRowId}
                        // A worklist being checked off, not a record to take away.
                        download={null}
                        lead={
                          <Tabs
                            items={[
                              {
                                value: 'all' as const,
                                label: tn('repair.attention.all'),
                                count: ranked.length,
                              },
                              ...bands.map((value) => ({
                                value,
                                label: tn(ATTENTION_BAND_TITLE[value]),
                                count: ranked.filter((row) => bandOf(row) === value).length,
                              })),
                              ...(current === null
                                ? []
                                : [
                                    {
                                      value: current.section,
                                      label: tn(ATTENTION_SECTION_COPY[current.section].title),
                                      count: current.items.length,
                                    },
                                  ]),
                            ]}
                            more={
                              kindsByBand.length === 0
                                ? undefined
                                : {
                                    label: tn('repair.attention.kinds'),
                                    items: kindsByBand.map(({ section: value, items }, n) => ({
                                      value,
                                      label: tn(ATTENTION_SECTION_COPY[value].title),
                                      count: items.length,
                                      separated:
                                        n > 0 &&
                                        SECTION_BAND[value] !==
                                          SECTION_BAND[kindsByBand[n - 1]!.section],
                                    })),
                                  }
                            }
                            value={current?.section ?? band ?? 'all'}
                            onChange={(next) => {
                              setChosen(next === 'all' ? null : next);
                              setOpen(null);
                              setTicked(new Set());
                            }}
                            label={tn('repair.attention.title')}
                            testId={`${TEST_ID}.tabs`}
                          />
                        }
                        filters={
                          kindOptions.length < 2 ? null : (
                            <ChoiceFacet
                              label={tn('repair.attention.filter.kind')}
                              options={kindOptions}
                              selected={view.facets.kinds}
                              onChange={(kinds) => setView(changeView(view, { facets: { kinds } }))}
                              testId={`${TEST_ID}.filter.kind`}
                            />
                          )
                        }
                        filtered={kindFiltered}
                        onResetFilters={() => setView(changeView(view, { facets: NO_KINDS }))}
                        selectedId={
                          current === null || shownOpen?.section === current.section
                            ? shownOpen === null
                              ? null
                              : rankedRowId(shownOpen)
                            : null
                        }
                        onSelect={select}
                        bodyRef={tableRef}
                        // Two lines a row when some text in the section wraps, one when all of
                        // it is short; a line more for each column whose text moved under the title.
                        rowHeight={56}
                        rowAlign="start"
                        rowHeading={
                          current === null
                            ? (item) => {
                                const lead = leads.get(item);
                                return lead === undefined ? null : <BandTitle lead={lead} />;
                              }
                            : undefined
                        }
                        onHiddenChange={setHiddenColumns}
                        empty={null}
                        label={
                          current === null
                            ? tn('repair.attention.title')
                            : tn(ATTENTION_SECTION_COPY[current.section].title)
                        }
                        checks={
                          flaggedRows.length === 0
                            ? undefined
                            : {
                                ids: ticked,
                                onChange: setTicked,
                                rowLabel: (item) => item.line.what,
                                allLabel: tn('repair.attention.countChanges.checkAll'),
                              }
                        }
                        testId={section}
                      />
                    </section>
                  </>
                )}
                {waitingNav()}
                {prices === null ? null : (
                  <p
                    className="flex shrink-0 items-center gap-2 px-6 pb-4 pt-2 text-small text-text-muted"
                    data-testid={`${TEST_ID}.prices`}
                  >
                    {prices.status === 'loading' ? (
                      <RefreshCw className="size-4 shrink-0" aria-hidden />
                    ) : (
                      <CloudOff className="size-4 shrink-0" aria-hidden />
                    )}
                    {pricesWaitText(prices)}
                  </p>
                )}
              </>
            )}
          </div>
          {deciding === null ? null : (
            <ApprovalDialog
              port={runtime.approvals}
              request={deciding.request}
              description={describeAttentionRequest(deciding, { namesTicket: visiting })}
              askedAt={attentionTime(deciding.request.requestedAt, readAt)}
              onDone={(notice) => {
                done.say(notice);
                setDeciding(null);
                reload();
              }}
              onClose={() => {
                setDeciding(null);
                tableRef.current?.focus();
              }}
            />
          )}
          {shownOpen === null ? null : (
            <div className={LIST_PANE}>
              {'flagged' in shownOpen ? (
                <FlaggedPane
                  key={rankedRowId(shownOpen)}
                  why={kindTitle(shownOpen)}
                  row={shownOpen.flagged}
                  busy={check.runner.busy}
                  cause={
                    shownOpen.flagged.rusak?.mayChange === true
                      ? {
                          value: rusakCause.causeOf(shownOpen.flagged),
                          onChange: (cause) => rusakCause.change(shownOpen.flagged, cause),
                        }
                      : null
                  }
                  onCheck={() => void check.mark(shownOpen.flagged)}
                  onOpenOrder={
                    onOpenOrder === undefined || shownOpen.flagged.orderId === undefined
                      ? null
                      : () => {
                          if (shownOpen.flagged.orderId !== undefined) {
                            onOpenOrder(shownOpen.flagged.orderId);
                          }
                        }
                  }
                  onOpenPay={
                    onOpenPay === undefined || shownOpen.flagged.payUserId === undefined
                      ? null
                      : () => {
                          if (shownOpen.flagged.payUserId !== undefined) {
                            onOpenPay(shownOpen.flagged.payUserId);
                          }
                        }
                  }
                  onOpenEntry={
                    onOpenEntry === undefined || shownOpen.flagged.kasEntry === undefined
                      ? null
                      : () => {
                          if (shownOpen.flagged.kasEntry !== undefined) {
                            onOpenEntry(
                              shownOpen.flagged.kasEntry,
                              shownOpen.flagged.kasFor ?? 'cancel',
                            );
                          }
                        }
                  }
                  opensRecord={!visiting}
                  onOpenReport={
                    onOpenReport === undefined || shownOpen.flagged.report === undefined
                      ? null
                      : () => {
                          if (shownOpen.flagged.report !== undefined) {
                            onOpenReport(shownOpen.flagged.report);
                          }
                        }
                  }
                  onOpenTicket={
                    onOpenTicket === undefined || shownOpen.flagged.ticketId === undefined
                      ? null
                      : () => {
                          if (shownOpen.flagged.ticketId !== undefined) {
                            onOpenTicket(shownOpen.flagged.ticketId);
                          }
                        }
                  }
                  onClose={close}
                />
              ) : shownOpen.section === 'recurring' ? (
                <RecurringPane
                  key={rankedRowId(shownOpen)}
                  due={shownOpen.due}
                  busy={skipper.runner.busy}
                  onRecord={
                    onRecordCost === undefined || visiting
                      ? null
                      : () => onRecordCost(recurringPrefill(shownOpen.due))
                  }
                  onSkip={skips ? () => setSkipping(shownOpen.due) : null}
                  onClose={close}
                />
              ) : shownOpen.section === 'handover' || shownOpen.section === 'handoverMissing' ? (
                <HandoverPane
                  key={rankedRowId(shownOpen)}
                  entry={shownOpen.entry}
                  busy={handover.runner.busy}
                  onAnswer={(outcome) => handover.answer(shownOpen.entry, outcome)}
                  onSettle={() => setSettling(shownOpen.entry)}
                  onClose={close}
                />
              ) : shownOpen.section === 'margins' ? (
                <MarginPane
                  key={rankedRowId(shownOpen)}
                  flag={shownOpen.margin}
                  answers={answers}
                  now={now}
                  onChanged={reload}
                  onClose={close}
                />
              ) : (
                <TicketPane
                  // A fresh pane per row: a request's opens on that request's answer.
                  key={rankedRowId(shownOpen)}
                  ticketId={
                    shownOpen.section === 'requests'
                      ? shownOpen.request.request.targetId
                      : shownOpen.section === 'wrongGrades'
                        ? shownOpen.ticket.ticket.id
                        : shownOpen.section === 'outsidePay'
                          ? shownOpen.job.ticketId
                          : ''
                  }
                  answerRequestId={shownOpen.section === 'requests' ? shownOpen.id : undefined}
                  now={now}
                  onClose={close}
                  onOpenSyncStatus={onOpenSyncStatus}
                  onStartClaim={onStartClaim}
                  onOpenPart={onOpenPart}
                  onRecordCost={visiting ? undefined : onRecordCost}
                />
              )}
            </div>
          )}
        </div>
      </div>
      {settling === null ? null : (
        <MoneyRuntimeProvider runtime={settleRuntime}>
          <SettleDepositDialog
            entry={settling}
            accounts={[]}
            onClose={() => setSettling(null)}
            onDone={(note) => {
              setSettling(null);
              setOpen(null);
              done.say(note);
              reload();
            }}
          />
        </MoneyRuntimeProvider>
      )}
      <ConfirmDialog
        open={skipping !== null}
        title={
          skipping === null
            ? ''
            : tm('money.recurring.skipTitle', {
                name: skipping.cost.name,
                month: recurringDueCopy(skipping).month,
              })
        }
        message={
          skipping === null
            ? ''
            : tm('money.recurring.skipMessage', {
                name: skipping.cost.name,
                month: recurringDueCopy(skipping).month,
              })
        }
        confirmLabel={tm('money.recurring.skip')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        onConfirm={() => {
          const due = skipping;
          setSkipping(null);
          if (due !== null) skipper.skip(due);
        }}
        onCancel={() => setSkipping(null)}
        testId={`${TEST_ID}.recurringCost.skipAsk`}
      />
      <ConfirmDialog
        open={askingAll !== null}
        title={tn('repair.attention.countChanges.checkAllAsk', { count: askingAll?.length ?? 0 })}
        message={tn('repair.attention.countChanges.checkAllBody')}
        confirmLabel={tn('repair.attention.countChanges.checkAll')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        onConfirm={() => {
          const rows = askingAll ?? [];
          setAskingAll(null);
          checkAll.markAll(rows);
        }}
        onCancel={() => setAskingAll(null)}
        testId={`${section}.checkAllAsk`}
      />
    </div>
  );
}

/**
 * A month of a monthly cost open beside the table: what it usually costs, the month and its due
 * day, with "Catat", which opens Kas's store-cost form filled in, and for an owner a quiet skip.
 */
function RecurringPane({
  due,
  busy,
  onRecord,
  onSkip,
  onClose,
}: {
  readonly due: RecurringDue;
  readonly busy: boolean;
  readonly onRecord: (() => void) | null;
  readonly onSkip: (() => void) | null;
  readonly onClose: () => void;
}): React.JSX.Element {
  const copy = recurringDueCopy(due);
  const testId = `${TEST_ID}.recurringCost.open`;
  return (
    <section
      aria-label={copy.title}
      data-testid={testId}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col focus:outline-none"
    >
      <header className="flex flex-col gap-4 border-b border-border px-6 pb-4 pt-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-title font-bold text-text">{copy.title}</h2>
            <p className="mt-1 text-body text-text-muted">{copy.month}</p>
          </div>
          <IconButton
            icon={X}
            label={t('core.action.close')}
            onClick={onClose}
            className="-mr-2"
            data-testid={`${testId}.close`}
          />
        </div>
        <PaneActions>
          {onRecord === null ? null : (
            <Button
              label={tm('money.recurring.record')}
              icon={Banknote}
              variant="primary"
              disabled={busy}
              onClick={onRecord}
              data-testid={`${testId}.record`}
            />
          )}
          {onSkip === null ? null : (
            <Button
              label={tm('money.recurring.skip')}
              icon={SkipForward}
              disabled={busy}
              onClick={onSkip}
              data-testid={`${testId}.skip`}
            />
          )}
        </PaneActions>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-6 scroll-pane-6 py-4">
        <FactGrid>
          <Fact label={tm('money.recurring.amount')} value={copy.amount} />
          <Fact label={tm('money.recurring.dueLabel')} value={copy.dueDate} />
        </FactGrid>
      </div>
    </section>
  );
}

/**
 * Cash someone handed to the owner, open beside the table: how much, from whom and when, with the
 * owner's answer. One already answered "Belum" can still come, or be settled.
 */
function HandoverPane({
  entry,
  busy,
  onAnswer,
  onSettle,
  onClose,
}: {
  readonly entry: MoneyEntryRow;
  readonly busy: boolean;
  readonly onAnswer: (outcome: PaymentCheckOutcome) => void;
  readonly onSettle: () => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const copy = handoverCopy(entry);
  const testId = `${TEST_ID}.handover.open`;
  return (
    <section
      aria-label={copy.title}
      data-testid={testId}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col focus:outline-none"
    >
      <header className="flex flex-col gap-4 border-b border-border px-6 pb-4 pt-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-title font-bold text-text">{copy.title}</h2>
            <p className="mt-1 text-body text-text-muted">{copy.status}</p>
          </div>
          <IconButton
            icon={X}
            label={t('core.action.close')}
            onClick={onClose}
            className="-mr-2"
            data-testid={`${testId}.close`}
          />
        </div>
        <PaneActions>
          {[...handoverAnswers(entry)]
            .sort((a, b) => Number(b === 'matched') - Number(a === 'matched'))
            .map((outcome) => (
              <Button
                key={outcome}
                label={tm(HANDOVER_ANSWER_KEY[outcome])}
                icon={outcome === 'matched' ? Check : X}
                variant={outcome === 'matched' ? 'primary' : 'secondary'}
                disabled={busy}
                onClick={() => onAnswer(outcome)}
                data-testid={`${testId}.${outcome}`}
              />
            ))}
          {copy.settles ? (
            <Button
              label={tm('money.handover.settle')}
              icon={CheckCheck}
              disabled={busy}
              onClick={onSettle}
              data-testid={`${testId}.settle`}
            />
          ) : null}
        </PaneActions>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-6 scroll-pane-6 py-4">
        <FactGrid>
          {copy.facts.map((fact) => (
            <Fact key={fact.label} label={fact.label} value={fact.value} />
          ))}
        </FactGrid>
      </div>
    </section>
  );
}

/** A flagged record open beside the table: what it is, and marking it checked as the step. */
function FlaggedPane({
  why,
  row,
  busy,
  cause,
  onCheck,
  onOpenOrder,
  onOpenPay,
  onOpenEntry,
  opensRecord,
  onOpenReport,
  onOpenTicket,
  onClose,
}: {
  /** Why it waits: the kind of record it is. */
  readonly why: string;
  readonly row: FlaggedRow;
  readonly busy: boolean;
  /** A move into Rusak an owner has open: why it broke, changed by picking the other. */
  readonly cause: {
    readonly value: RusakCause | null;
    readonly onChange: (cause: RusakCause) => void;
  } | null;
  readonly onCheck: () => void;
  /** Opens the supplier order a delivery came on, to send the extra back; null when none. */
  readonly onOpenOrder: (() => void) | null;
  /** Opens the person's pay in Gaji, to put it right there; null when it is not about pay. */
  readonly onOpenPay: (() => void) | null;
  /** Opens the cash record in Kas; null when it is not about one. */
  readonly onOpenEntry: (() => void) | null;
  /** False on a store visit: the record is the other store's. */
  readonly opensRecord: boolean;
  readonly onOpenReport: (() => void) | null;
  readonly onOpenTicket: (() => void) | null;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { line } = row;
  const recordOf = useOpenRecord();
  const record = opensRecord ? recordOf(row) : null;
  const testId = `${TEST_ID}.flagged`;
  const opensOther =
    onOpenTicket !== null || onOpenPay !== null || onOpenEntry !== null || onOpenReport !== null;
  const opensFirst = (opensOther || record !== null) && recordLeads(row);
  const checkButton = (
    <Button
      label={tn('repair.attention.countChanges.check')}
      icon={Check}
      variant={opensFirst ? 'secondary' : 'primary'}
      disabled={busy}
      onClick={onCheck}
      data-testid={`${testId}.check`}
    />
  );
  return (
    <section
      aria-label={line.what}
      data-testid={testId}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col focus:outline-none"
    >
      <header className="flex flex-col gap-4 border-b border-border px-6 pb-4 pt-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-title font-bold text-text">{why}</h2>
            <p
              className={
                line.tone === 'struck'
                  ? 'mt-1 break-words text-body font-semibold text-text-muted line-through'
                  : 'mt-1 break-words text-body font-semibold text-text'
              }
            >
              {line.what}
            </p>
            {line.value === null ? null : (
              <p
                className={`tabular mt-1 text-title font-bold ${line.tone === 'struck' ? 'text-text-muted line-through' : 'text-text'}`}
              >
                {line.value}
              </p>
            )}
          </div>
          <IconButton
            icon={X}
            label={t('core.action.close')}
            onClick={onClose}
            className="-mr-2"
            data-testid={`${testId}.close`}
          />
        </div>
        <PaneActions>
          {opensFirst ? null : checkButton}
          {onOpenTicket === null ? null : (
            <Button
              label={tn('repair.attention.openTicket')}
              icon={Wrench}
              variant={opensFirst ? 'primary' : 'secondary'}
              onClick={onOpenTicket}
              data-testid={`${testId}.openTicket`}
            />
          )}
          {onOpenPay === null ? null : (
            <Button
              label={tn('repair.attention.openPay')}
              icon={Wallet}
              variant={opensFirst ? 'primary' : 'secondary'}
              onClick={onOpenPay}
              data-testid={`${testId}.openPay`}
            />
          )}
          {onOpenEntry === null ? null : (
            <Button
              label={tn('repair.attention.openEntry')}
              icon={Banknote}
              variant={opensFirst ? 'primary' : 'secondary'}
              onClick={onOpenEntry}
              data-testid={`${testId}.openEntry`}
            />
          )}
          {onOpenOrder === null ? null : (
            <Button
              label={tn('repair.attention.orderOver.open')}
              icon={ShoppingCart}
              variant="secondary"
              onClick={onOpenOrder}
              data-testid={`${testId}.openOrder`}
            />
          )}
          {onOpenReport === null ? null : (
            <Button
              label={tn('repair.attention.oftenFaulty.open')}
              icon={ChartNoAxesColumn}
              variant={opensFirst ? 'primary' : 'secondary'}
              onClick={onOpenReport}
              data-testid={`${testId}.openReport`}
            />
          )}
          {record === null ? null : (
            <Button
              label={record.label}
              icon={FileText}
              variant={opensFirst && !opensOther ? 'primary' : 'secondary'}
              onClick={record.open}
              data-testid={`${testId}.openRecord`}
            />
          )}
          {opensFirst ? checkButton : null}
        </PaneActions>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-6 scroll-pane-6 py-4">
        {line.on === null && line.note === null ? null : (
          <div className="flex flex-col gap-1">
            {line.on === null ? null : (
              <p className="break-words text-body text-text-muted">{line.on}</p>
            )}
            {line.note === null ? null : line.noteChip !== undefined ? (
              <NoteChip label={line.note} tone={line.noteChip} />
            ) : (
              <p
                className={
                  line.noteWarns === true
                    ? 'break-words text-body font-semibold text-warning'
                    : 'break-words text-body text-text'
                }
              >
                {line.note}
              </p>
            )}
          </div>
        )}
        {row.compare === undefined ? null : (
          <ComparePhotos compare={row.compare} record={row.label} testId={`${testId}.compare`} />
        )}
        {row.photo === null ? null : (
          <FlaggedPhoto
            photo={row.photo}
            caption={flaggedPhotoCopy(row).label}
            record={row.label}
            detail={line.on ?? line.meta}
            testId={`${testId}.photo`}
          />
        )}
        {cause === null ? null : (
          <RusakCausePicker
            value={cause.value}
            onChange={cause.onChange}
            testId={`${testId}.cause`}
          />
        )}
        <FactGrid>
          {row.facts.map((fact, n) => (
            <Fact
              key={fact.label}
              label={fact.label}
              value={fact.value}
              testId={`${testId}.fact.${String(n)}`}
            />
          ))}
        </FactGrid>
      </div>
    </section>
  );
}

/**
 * The photo a flagged record is checked against (a store cost's nota, a damaged part), whole and
 * large enough to read its figures; pressing it opens the viewer to zoom further.
 */
function FlaggedPhoto({
  photo,
  caption,
  record,
  detail,
  testId,
}: {
  readonly photo: MediaRef | ThumbnailRef;
  /** What the photo is of ("Foto nota"), over it. */
  readonly caption: string;
  /** The record it is the photo of and what it was for, which the viewer names under it. */
  readonly record: string;
  readonly detail: string;
  readonly testId: string;
}): React.JSX.Element {
  const state = usePhotoState('kind' in photo ? photo : capturedThumbnailRef(photo));
  const [open, setOpen] = useState(false);
  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="text-small text-text-muted">{caption}</figcaption>
      <button
        type="button"
        aria-label={`${tn('repair.photo.open')}: ${caption}`}
        onClick={() => setOpen(true)}
        data-testid={testId}
        className="h-[360px] w-full cursor-zoom-in overflow-hidden rounded-sm border border-border bg-surface-alt"
      >
        <PhotoFace state={state} labels={photoLabels()} alt={caption} whole />
      </button>
      <PhotoViewer
        photos={[{ key: photo.mediaId, caption, group: record, state }]}
        index={open ? 0 : null}
        onIndexChange={() => undefined}
        onClose={() => setOpen(false)}
        labels={{
          ...photoLabels(),
          close: t('core.action.close'),
          previous: tn('repair.desk.photoPrevious'),
          next: tn('repair.desk.photoNext'),
          download: tn('repair.desk.photoDownload'),
          position: () => detail,
        }}
      />
    </figure>
  );
}

/**
 * A pair of servisan photos side by side (the phone as it was left, then as it was handed back),
 * so the owner's eye goes from one to the other; pressing either opens the viewer on it, with the
 * other one step away.
 */
function ComparePhotos({
  compare,
  record,
  testId,
}: {
  readonly compare: NonNullable<FlaggedRow['compare']>;
  /** The servisan they are photos of, which the viewer names under them. */
  readonly record: string;
  readonly testId: string;
}): React.JSX.Element {
  const sides = comparePhotos(compare);
  const before = usePhotoState(compare.before);
  const after = usePhotoState(compare.after);
  const states = { before, after };
  const [open, setOpen] = useState<number | null>(null);
  const shown = sides.filter((side) => side.photo !== null);
  return (
    <div className="grid grid-cols-2 gap-3" data-testid={testId}>
      {sides.map((side) => (
        <figure key={side.key} className="flex min-w-0 flex-col gap-1">
          <figcaption className="text-small text-text-muted">{side.label}</figcaption>
          {side.photo === null ? (
            <div className="flex h-[280px] items-center justify-center rounded-sm border border-border bg-surface-alt text-small text-text-muted">
              {tn('repair.attention.handoverPhoto.missing')}
            </div>
          ) : (
            <button
              type="button"
              aria-label={`${tn('repair.photo.open')}: ${side.label}`}
              onClick={() => setOpen(shown.indexOf(side))}
              data-testid={`${testId}.${side.key}`}
              className="h-[280px] w-full cursor-zoom-in overflow-hidden rounded-sm border border-border bg-surface-alt"
            >
              <PhotoFace state={states[side.key]} labels={photoLabels()} alt={side.label} whole />
            </button>
          )}
        </figure>
      ))}
      <PhotoViewer
        photos={shown.map((side) => ({
          key: side.photo!.mediaId,
          caption: side.label,
          group: record,
          state: states[side.key],
        }))}
        index={open}
        onIndexChange={setOpen}
        onClose={() => setOpen(null)}
        labels={{
          ...photoLabels(),
          close: t('core.action.close'),
          previous: tn('repair.desk.photoPrevious'),
          next: tn('repair.desk.photoNext'),
          download: tn('repair.desk.photoDownload'),
          position: (index) => shown[index]?.label ?? '',
        }}
      />
    </div>
  );
}

/**
 * What happened, bold: warning-coloured for what went wrong, muted for a voided record, whose value
 * is struck. What went wrong, what it is on, why, and who and when follow under it only while their
 * own columns are out of sight.
 */
function WhatCell({
  line,
  withOn,
  withNote,
  withMeta,
  alone = false,
  testId,
}: {
  readonly testId: string;
  /** The row says no more than its title and value: the title runs on over the empty columns. */
  readonly alone?: boolean;
  readonly line: AttentionLine;
  readonly withOn: boolean;
  readonly withNote: boolean;
  readonly withMeta: boolean;
}): React.JSX.Element {
  const warns = line.note !== null && line.noteWarns === true;
  return (
    <span className={alone ? 'block w-max' : 'block min-w-0'} data-testid={testId}>
      <OverflowText
        text={line.what}
        lines={alone ? undefined : 2}
        className={
          line.tone === 'warning'
            ? 'text-body font-semibold text-warning'
            : line.tone === 'struck'
              ? 'text-body text-text-muted'
              : 'text-body font-semibold text-text'
        }
      />
      {!withNote || !warns ? null : <WarningNote text={line.note!} className="text-small" />}
      {!withNote || line.note === null || warns ? null : line.noteChip !== undefined ? (
        <NoteChip label={line.note} tone={line.noteChip} />
      ) : (
        <OverflowText text={line.note} lines={3} className="text-small text-text" />
      )}
      {!withOn || line.on === null ? null : (
        <OverflowText
          text={unbrokenParts(line.on)}
          lines={2}
          className="text-small text-text-muted"
        />
      )}
      {!withMeta || line.meta === '' ? null : <MetaLine meta={line.meta} />}
    </span>
  );
}

/** What went wrong and what to do about it, whole on its row: never cut. */
function WarningNote({
  text,
  className,
}: {
  readonly text: string;
  readonly className: string;
}): React.JSX.Element {
  return (
    <span className={`block break-words font-semibold text-warning ${className}`}>
      {holdLastWord(text)}
    </span>
  );
}

/** Who and when on one line under the title: a long name gives way, the time at its end never. */
function MetaLine({ meta }: { readonly meta: string }): React.JSX.Element {
  const at = meta.lastIndexOf(' · ');
  return (
    <span className="flex text-small text-text-muted">
      <OverflowText text={at < 0 ? meta : meta.slice(0, at)} className="min-w-0" />
      {at < 0 ? null : <span className="shrink-0 whitespace-pre">{meta.slice(at)}</span>}
    </span>
  );
}

/** A group of the ranked list as the heading over its first row names it; no count while a search narrows it. */
interface BandLead {
  readonly title: string;
  readonly count: number | null;
}

function BandTitle({ lead }: { readonly lead: BandLead }): React.JSX.Element {
  return (
    <span className="text-body font-semibold text-text">
      {/* The count stays with the title's last word when the title wraps. */}
      {lead.title}
      {lead.count === null ? null : (
        <>
          {'\u00A0'}
          <span className="tabular rounded-full bg-surface-alt px-2 text-small text-text-muted">
            {lead.count}
          </span>
        </>
      )}
    </span>
  );
}

/** A deadline as its chip: a clock while it is close, the warning sign once it has passed. */
function NoteChip({
  label,
  tone,
}: {
  label: string;
  tone: 'warning' | 'danger';
}): React.JSX.Element {
  return (
    <span className="flex">
      <Chip label={label} icon={tone === 'danger' ? TriangleAlert : Clock} tone={tone} />
    </span>
  );
}

/** A held line in the table: why it waits has the wide column, what it is about goes under the name. */
function heldRowLine(group: HeldWorkGroup, readAt: number): AttentionLine {
  const line = heldLine(group, readAt);
  return { ...line, note: line.meta, meta: line.note ?? '' };
}

/** One person's held records from one device at one store. */
const heldId = (group: HeldWorkGroup): string =>
  `${group.userId}.${group.deviceId}.${group.storeId}`;

/**
 * The same columns in every section: what, what it is on, why, who and when, then the value. Beside
 * an open pane who and when goes first (the pane says it), then why, then what it is on; `hidden`
 * names the ones out of sight, which the first column then carries.
 */
function attentionColumns(
  hidden: readonly string[],
  filled: {
    readonly on: boolean;
    readonly note: boolean;
    readonly meta: boolean;
    readonly wideValue: boolean;
  },
  answer: ((item: DeskRow) => ReactNode) | null,
  /** All kinds together: each row says which kind it is. */
  saysKind: boolean,
): ColumnDef<DeskRow, unknown>[] {
  const columns: ColumnDef<DeskRow, unknown>[] = [
    ...(saysKind
      ? [
          {
            id: 'kind',
            header: tn('repair.attention.col.kind'),
            enableSorting: false,
            meta: { track: 'minmax(150px, 1.5fr)', fold: 4 },
            cell: ({ row: { original: item } }) => (
              <span className="block min-w-0">
                <OverflowText
                  text={kindTitle(item)}
                  lines={2}
                  className="text-small text-text-muted"
                />
              </span>
            ),
          } satisfies ColumnDef<DeskRow, unknown>,
        ]
      : []),
    {
      id: 'what',
      header: tn('repair.attention.col.what'),
      enableSorting: false,
      meta: { track: 'minmax(180px, 1.5fr)' },
      cell: ({ row: { original: item } }) => (
        <WhatCell
          line={item.line}
          testId={`${TEST_ID}.${item.section}.what.${item.id}`}
          withOn={hidden.includes('on')}
          withNote={hidden.includes('note')}
          withMeta={hidden.includes('meta')}
          alone={
            saysKind &&
            item.section === 'list' &&
            item.line.on === null &&
            item.line.note === null &&
            !hidden.includes('on')
          }
        />
      ),
    },
    {
      id: 'on',
      header: tn('repair.attention.col.on'),
      enableSorting: false,
      meta: { track: 'minmax(200px, 3fr)', fold: 3 },
      // Three lines at most, wrapping between its parts, the whole of it in a tooltip.
      cell: ({ row: { original: item } }) =>
        item.line.on === null ? null : (
          <OverflowText
            text={unbrokenParts(item.line.on)}
            lines={3}
            className="text-body text-text"
          />
        ),
    },
    {
      id: 'note',
      header: tn('repair.attention.col.note'),
      enableSorting: false,
      meta: { track: 'minmax(220px, 3fr)', fold: 2 },
      cell: ({ row: { original: item } }) =>
        item.line.note === null ? null : item.line.noteChip !== undefined ? (
          <NoteChip label={item.line.note} tone={item.line.noteChip} />
        ) : item.line.noteWarns === true ? (
          <WarningNote text={item.line.note} className="text-body" />
        ) : (
          <OverflowText text={item.line.note} lines={3} className="text-body text-text-muted" />
        ),
    },
    {
      id: 'meta',
      header: tn('repair.attention.col.meta'),
      enableSorting: false,
      meta: { track: 'minmax(190px, 2fr)', fold: 1 },
      cell: ({ row: { original: item } }) => (
        // Never cut: when it was asked is at its end.
        <OverflowText
          text={unbrokenParts(item.line.meta)}
          lines={2}
          className="text-small text-text-muted"
        />
      ),
    },
    {
      id: 'value',
      header: tn('repair.attention.col.value'),
      enableSorting: false,
      meta: {
        track: filled.wideValue ? 'minmax(184px, 1fr)' : 'minmax(120px, 1fr)',
        align: 'end',
      },
      cell: ({ row: { original: item } }) =>
        item.line.value === null ? null : (
          <span
            className={
              item.line.tone === 'struck'
                ? 'tabular text-body text-text-muted line-through'
                : 'tabular text-body font-semibold text-text'
            }
          >
            {item.section === 'list' ? item.counted : item.line.value}
          </span>
        ),
    },
    ...(answer === null
      ? []
      : [
          {
            id: 'answer',
            header: tn('repair.attention.col.answer'),
            enableSorting: false,
            enableHiding: false,
            meta: { track: '216px', align: 'end' },
            cell: ({ row: { original: item } }) => answer(item),
          } satisfies ColumnDef<DeskRow, unknown>,
        ]),
  ];
  return columns.filter(
    (column) =>
      (column.id !== 'on' || filled.on) &&
      (column.id !== 'note' || filled.note) &&
      (column.id !== 'meta' || filled.meta),
  );
}

/** A value longer than an amount in the millions ("Lebih Rp 200.000") never wraps, so its column is wider. */
const PLAIN_AMOUNT = 13;

/**
 * A request answered on its row: Tolak beside Setujui, each naming the row to a screen reader. Both
 * are outlined, since a list of rows would otherwise show many filled buttons at once; the red cross
 * and green tick tell them apart at a glance.
 * A click here answers; it does not also open the row.
 */
function RowAnswer({
  what,
  busy,
  disabled,
  onAnswer,
  testId,
}: {
  readonly what: string;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onAnswer: (approve: boolean) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <span className="flex justify-end gap-2" onClick={(event) => event.stopPropagation()}>
      <Button
        label={ta('approvals.action.reject')}
        size="sm"
        icon={X}
        aria-label={`${ta('approvals.action.reject')}: ${what}`}
        className="[&>svg]:text-danger"
        disabled={disabled}
        onClick={() => onAnswer(false)}
        data-testid={`${testId}.reject`}
      />
      <Button
        label={ta('approvals.action.approve')}
        size="sm"
        icon={Check}
        aria-label={`${ta('approvals.action.approve')}: ${what}`}
        className="[&>svg]:text-success"
        busy={busy}
        disabled={disabled}
        onClick={() => onAnswer(true)}
        data-testid={`${testId}.approve`}
      />
    </span>
  );
}
