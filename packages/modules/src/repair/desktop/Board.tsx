// The counter's main page: the store's repairs as a table, search first, with the selected repair
// open beside it. Typing searches every ticket with the shared fuzzy index (names with Indonesian
// spelling tolerance, any phone format, ticket number, IMEI, model); with no text the table shows
// one queue. Either way the toolbar's filters narrow it, a header sorts it and the footer pages it.
// Keyboard first: "/" searches, arrows move, Enter moves into the open servisan, Esc closes it, F2
// starts intake.
import { formatDay, formatMoney, formatPhone, formatTime, t } from '@bolusi/i18n';
import {
  Banner,
  BulkBar,
  Button,
  FilterToggle,
  PageHeader,
  SearchField,
  StatePanel,
  Tabs,
  Tooltip,
  type ColumnDef,
  LIST_PANE,
  listPaneGrid,
  RecordNumber,
} from '@bolusi/ui-web';
import {
  ClipboardList,
  CloudOff,
  Hand,
  ListChecks,
  Plus,
  TriangleAlert,
  UserRound,
  UsersRound,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ChoiceFacet, DayFacet, TableFrame } from '../../screen-kit/desktop/table.js';
import { changeView, pageWindow, tableView, type TableView } from '../../screen-kit/table-view.js';
import {
  statusesFor,
  useOnChange,
  useTick,
  refusedMessage,
  useTicked,
  type BulkRefusal,
  type EntitySyncStatuses,
} from '../../screen-kit/index.js';
import {
  amountOwed,
  owedAfterPickup,
  rowBalance,
  assignsInBulk,
  BOARD_EMPTY_KEY,
  boardFilter,
  boardTabs,
  boardViewLabel,
  countsPickup,
  pointsToPickup,
  pointsToUnassigned,
  UNCOLLECTED_REFRESH_MS,
  defaultBoardView,
  flagsMissing,
  flagsUncollected,
  checksPhones,
  readerAbilities,
  endedUnrepaired,
  ticketStatus,
  lateBefore,
  OVERDUE_KEY,
  overdue,
  bookedHour,
  customerWaits,
  uncollectedBefore,
  boardReminderStep,
  type Overdue,
  type BoardDue,
  type BoardView,
  type IntakeDraft,
  type RepairAbilities,
  type TicketStatus,
} from '../flows.js';
import type { CostPrefill } from '../../money/kas.js';
import { flaggedMissing, lastCheckText, showsPhoneCheck } from '../phone-check.js';
import { SEARCH_TICKETS_MAX, type PhoneCheckRow, type TicketSummaryRow } from '../queries.js';
import { tn } from '../i18n.js';
import {
  reminderNthLine,
  statusLabel,
  technicianLabel,
  outcomeText,
  outsideLine,
} from '../labels.js';
import { readApprovals, useRepairQuery, useRepairRuntime, type RepairRuntime } from '../runtime.js';
import { useNextTicket } from '../queue-hooks.js';
import { TechnicianWorkDialog } from './TechnicianWork.js';
import { ticketSheet } from '../sheets.js';
import { listDownload, readEveryPage, type ListDownload } from '../../screen-kit/sheet.js';
import type { ReminderStep } from '../reminders.js';
import {
  NO_FACETS,
  UNASSIGNED,
  facetCount,
  facetsFor,
  matchesFacets,
  statusChoices,
  sortRows,
  tableFilter,
  tableSort,
  technicianChoice,
  SORTABLE_COLUMNS,
  type SortableColumn,
  type TicketFacets,
} from '../table.js';

import {
  ActionError,
  QueryPanel,
  overlayOpen,
  typingInField,
} from '../../screen-kit/desktop/index.js';
import { StatusChip, TwoLines } from './parts.js';
import { useIncomingPhones } from '../store-jobs-view.js';
import { IncomingPhones } from './IncomingPhones.js';
import { AssignManyDialog } from './steps.js';
import { TicketPane } from './TicketPane.js';

/** Search is ranked, so its best matches are the ones worth filtering and paging. */
const SEARCH_LIMIT = SEARCH_TICKETS_MAX;

export interface RepairBoardPageProps {
  /** The repair open beside the table, owned by the app so a new intake can open its ticket. */
  readonly selectedTicketId: string | null;
  readonly onSelectTicket: (ticketId: string | null) => void;
  /** The servisan an intake opened just now: its number is stamped in when its pane shows. */
  readonly justOpenedTicketId?: string | null | undefined;
  /** The servisan an intake just opened, whose slip the pane offers at once. */
  readonly openedTicketId?: string | null | undefined;
  readonly onOpenedShown?: (() => void) | undefined;
  readonly onNewIntake: () => void;
  /** An unsaved intake or warranty claim this person left: "Servisan baru" says it carries on with it. */
  readonly waitingDraft?: 'intake' | 'claim' | null | undefined;
  /** Starts a warranty claim's intake from the open servisan. */
  readonly onStartClaim?: ((draft: IntakeDraft) => void) | undefined;
  /** Starts the intake of a phone another store sent here. */
  readonly onTakeStoreJob?: ((draft: IntakeDraft) => void) | undefined;
  /** Opens Kas's store-cost form filled in; absent for whoever does not record store costs. */
  readonly onRecordCost?: ((prefill: CostPrefill) => void) | undefined;
  /** Opens a part taken for a servisan on its Barang page; without it the part's name only reads. */
  readonly onOpenPart?: ((itemId: string) => void) | undefined;
  readonly onOpenSyncStatus?: (() => void) | undefined;
  /** Opens the check of the phones in the store, from Di toko and Tidak ditemukan. */
  readonly onCheckPhones?: (() => void) | undefined;
  /** The queue, search, filters, sort and page, owned by the app so they survive a trip to the
   * intake page. Null starts on the person's default queue. */
  readonly filters: BoardFilters | null;
  readonly onFiltersChange: (filters: BoardFilters) => void;
  /** The clock the date filter's quick choices count from. */
  readonly now?: (() => number) | undefined;
}

export interface BoardFilters extends TableView<TicketFacets, SortableColumn> {
  /** The queue shown while nothing is typed. */
  readonly view: BoardView;
}

/** A board on its usual queue, or on `view`, with nothing else narrowed. */
export function boardFilters(can: RepairAbilities, view?: BoardView): BoardFilters {
  return { ...tableView(NO_FACETS), view: view ?? defaultBoardView(can) };
}

/** The columns a remembered sort may name. */
export const BOARD_SORTABLE: readonly string[] = SORTABLE_COLUMNS;

/** The board moved to a queue with nothing typed or picked, keeping how the person set up the table. */
export function onQueue(filters: BoardFilters, view: BoardView): BoardFilters {
  return changeView(filters, { view, text: '', facets: NO_FACETS });
}

interface LoadedBoard {
  /** The queue or search these rows answer, so rows from the last one are never acted on. */
  readonly scope: string;
  readonly rows: readonly TicketSummaryRow[];
  /** Every row the filters let through, on all pages. */
  readonly total: number;
  readonly statuses: EntitySyncStatuses;
  /** The latest check of the phones, read on the views that start one. */
  readonly lastCheck: PhoneCheckRow | null;
  /** The store's not-collected and late limits in days, and the time the rows were read against them. */
  readonly uncollectedLimit: number;
  readonly lateLimit: number;
  readonly readAt: number;
  /** Servisan with a waiting request this user sees (asked, or theirs to answer in Perlu dicek). */
  readonly approvalWaiting: ReadonlySet<string>;
  /** Phones waiting for pickup, for the tab and an empty active queue; null when not counted. */
  readonly pickup: number | null;
  /** Customers due a pickup reminder today, for the tab; null when not counted. */
  readonly remind: number | null;
  /** Unfinished work past the late limit, for the tab; null while searching. */
  readonly late: number | null;
  /** Unfinished work nobody has claimed, for the tab and an empty Tugas saya; null while searching. */
  readonly unassigned: number | null;
  /** Whether the store asks for reviews after pickup (it has a review link). */
  readonly asksReviews: boolean;
  /** What the reminder view counts against. */
  readonly due: BoardDue;
}

export function RepairBoardPage({
  selectedTicketId,
  onSelectTicket,
  justOpenedTicketId = null,
  openedTicketId = null,
  onOpenedShown,
  onNewIntake,
  waitingDraft = null,
  onStartClaim,
  onTakeStoreJob,
  onOpenPart,
  onRecordCost,
  onOpenSyncStatus,
  onCheckPhones,
  filters,
  onFiltersChange,
  now: clock = Date.now,
}: RepairBoardPageProps): React.JSX.Element {
  const runtime = useRepairRuntime();
  const can = useMemo(() => readerAbilities(runtime), [runtime]);
  const next = useNextTicket(onSelectTicket);
  const [teamOpen, setTeamOpen] = useState(false);
  const state = filters ?? boardFilters(can);
  const { view, text, facets, sort, page, pageSize } = state;
  /** Any change but a page turn starts again from the first page. */
  const update = (patch: Partial<BoardFilters>): void => onFiltersChange(changeView(state, patch));
  const setFacets = (patch: Partial<TicketFacets>): void =>
    update({ facets: { ...facets, ...patch } });
  const [reloadNonce, setReloadNonce] = useState(0);
  const tableRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  // Closing the pane hands the keyboard back to the table, where the person left it.
  const closePane = (): void => {
    onSelectTicket(null);
    tableRef.current?.focus();
  };
  const searching = text.trim() !== '';
  const incoming = useIncomingPhones(
    onTakeStoreJob !== undefined && can.intake && (searching || view === 'active')
      ? text.trim()
      : null,
  );
  // Re-read now and then, so a phone passes into "not collected" on a board nobody touches.
  const hour = useTick(UNCOLLECTED_REFRESH_MS);
  const scope = JSON.stringify([
    searching ? `q:${text.trim()}` : view,
    facets,
    sort,
    page,
    pageSize,
  ]);
  // Ticked servisan for a bulk step: only in the lists of work still in the store, and cleared
  // whenever the list shown changes, so nothing off screen is ever acted on.
  const ticked = useTicked();
  const [assigningMany, setAssigningMany] = useState(false);
  const [refused, setRefused] = useState<readonly BulkRefusal[]>([]);
  const bulkAssign = assignsInBulk(can, view, searching);
  const clearTicks = ticked.clear;
  useOnChange(() => {
    clearTicks();
    setRefused([]);
  }, [scope, clearTicks]);

  // Search ranks across every ticket; the filters and sort then apply to its matches.
  const searchedRows = async (rt: RepairRuntime): Promise<readonly TicketSummaryRow[]> => {
    const found = (await rt.query('searchTickets', { text: text.trim(), limit: SEARCH_LIMIT }))
      .rows;
    return sortRows(
      found.filter((row) => matchesFacets(row, facets)),
      sort,
    );
  };
  const listFilter = (userId: string, uncollectedLimit: number, readAt: number, due: BoardDue) =>
    tableFilter(view, userId, uncollectedBefore(uncollectedLimit, readAt), facets, due);
  const query = useRepairQuery<LoadedBoard>(
    async (rt) => {
      let rows: readonly TicketSummaryRow[];
      let total: number;
      const uncollectedLimit = (await rt.query('uncollectedDays', {})).rows[0]!.days;
      const lateLimit = (await rt.query('lateDays', {})).rows[0]!.days;
      const reminders = (await rt.query('reminderSettings', {})).rows[0]!;
      const readAt = clock();
      const due: BoardDue = {
        now: readAt,
        pickupDays: reminders.pickupDays,
        reviewDays: reminders.reviewDays,
        lateBefore: lateBefore(lateLimit, readAt),
      };
      const requests = await readApprovals(rt, readAt);
      const approvalWaiting = new Set(requests.map((row) => row.targetId));
      if (searching) {
        const kept = await searchedRows(rt);
        total = kept.length;
        const { offset, limit } = pageWindow(state);
        rows = kept.slice(offset, offset + limit);
      } else {
        const filter = listFilter(rt.userId, uncollectedLimit, readAt, due);
        const [list, count] = await Promise.all([
          rt.query('listTickets', {
            filter,
            sort: tableSort(view, sort),
            ...pageWindow(state),
          }),
          // Counted exactly as listed: the cancel-date order also leaves out undated cancels.
          rt.query('countTickets', {
            filter,
            cancelledOnly: tableSort(view, sort) === 'cancelledAt.desc',
          }),
        ]);
        rows = list.rows;
        total = count.rows[0]?.count ?? 0;
      }
      const statuses = await rt.ticketSyncStatuses(rows.map((row) => row.id));
      // The tabs are hidden while searching, so the count waits until the search is cleared.
      const pickup =
        !searching && countsPickup(can)
          ? ((await rt.query('countTickets', { filter: boardFilter('pickup', rt.userId, 0) }))
              .rows[0]?.count ?? 0)
          : null;
      // Late work carries its count, so it shows from any queue.
      const late = searching
        ? null
        : ((await rt.query('countTickets', { filter: boardFilter('late', rt.userId, 0, due) }))
            .rows[0]?.count ?? 0);
      // Work nobody has claimed carries its count, so a technician sees it from their own queue.
      const unassigned = searching
        ? null
        : ((await rt.query('countTickets', { filter: boardFilter('unassigned', rt.userId, 0) }))
            .rows[0]?.count ?? 0);
      // Customers due a reminder today carry their count, so the counter sees them from any queue.
      const remind =
        !searching && flagsUncollected(can)
          ? ((
              await rt.query('countTickets', {
                filter: boardFilter(
                  'remind',
                  rt.userId,
                  uncollectedBefore(uncollectedLimit, readAt),
                  due,
                ),
              })
            ).rows[0]?.count ?? 0)
          : null;
      const lastCheck = showsPhoneCheck(view, searching)
        ? ((await rt.query('lastPhoneCheck', {})).rows[0] ?? null)
        : null;
      return {
        scope,
        pickup,
        remind,
        late,
        unassigned,
        lastCheck,
        asksReviews: reminders.reviewLink !== null,
        due,
        rows,
        total,
        statuses,
        uncollectedLimit,
        lateLimit,
        readAt,
        approvalWaiting,
      };
    },
    `desk.board:${scope}:${String(reloadNonce)}:${String(hour)}`,
  );
  const loaded = query.status === 'ready' ? query.data : null;
  const views = boardTabs(
    can,
    view,
    {
      pickup: loaded?.pickup ?? null,
      remind: loaded?.remind ?? null,
      late: loaded?.late ?? null,
      unassigned: loaded?.unassigned ?? null,
    },
    loaded?.asksReviews ?? false,
  );
  // Every row the list shows, on all pages, as the last read counted them.
  const download: ListDownload | null =
    loaded === null
      ? null
      : listDownload(
          ticketSheet(searching ? null : tn(boardViewLabel(view, { pickup: null }).key)),
          () => {
            if (searching) return searchedRows(runtime);
            const filter = listFilter(
              runtime.userId,
              loaded.uncollectedLimit,
              loaded.readAt,
              loaded.due,
            );
            return readEveryPage(async (window) => {
              const list = await runtime.query('listTickets', {
                filter,
                sort: tableSort(view, sort),
                ...window,
              });
              return list.rows;
            });
          },
        );
  // The last page's rows stay up while the next one reads, so the table does not flash; they
  // cannot be opened meanwhile, and the count waits for the new rows.
  const stale = loaded !== null && loaded.scope !== scope;
  const tickedRows = (loaded?.rows ?? [])
    .filter((row) => ticked.ids.has(row.id))
    .map((row) => ({ id: row.id, name: row.ticketNumber }));

  const options = useRepairQuery(
    async (rt) => {
      const [technicians, brands] = await Promise.all([
        rt.technicians(),
        rt.query('ticketBrands', {}),
      ]);
      return { technicians, brands: brands.rows };
    },
    `desk.board.options:${String(reloadNonce)}`,
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      // Page shortcuts are off while a dialog or menu is up; it owns the keyboard, Escape included.
      // Listening in the capture phase sees the key before the dialog closes itself on it.
      // (A filter's popover is a dialog too; a tooltip is not, so hovering never mutes the keys.)
      if (overlayOpen()) return;
      if (event.key === 'F2' && can.intake) {
        event.preventDefault();
        onNewIntake();
      } else if (
        event.key === 'Escape' &&
        selectedTicketId !== null &&
        !typingInField(event.target)
      ) {
        closePane();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [can.intake, onNewIntake, onSelectTicket, selectedTicketId]);

  const showCancel = !searching && view === 'cancelled';
  const columns = useMemo(
    () =>
      boardColumns({
        statuses: loaded?.statuses ?? {},
        showCancel,
        nobodys: !searching && view === 'unassigned',
        searching,
        // Late work to everyone; the counter and owners call the customer about a phone left too long.
        overdue:
          loaded !== null
            ? (row) =>
                overdue(row, {
                  late: loaded.lateLimit,
                  uncollected: flagsUncollected(can) ? loaded.uncollectedLimit : null,
                  now: loaded.readAt,
                })
            : () => null,
        approvalWaiting: (row) => loaded?.approvalWaiting.has(row.id) === true,
        // The counter and owners answer for a phone the last check did not find.
        missing: flagsMissing(can) ? flaggedMissing : () => false,
        outside: (row) => (loaded === null ? null : outsideLine(row, loaded.readAt)),
        // How often a waiting customer was told already, where the counter decides whom to message.
        showOutside: !searching && view === 'outside',
        showReminded: !searching && (view === 'remind' || view === 'uncollected'),
        // The reminder view dates each phone by when it was ready, and names the reminder due.
        step: (row) =>
          searching || loaded === null ? null : boardReminderStep(view, row, loaded.due),
        showReady: !searching && view === 'remind',
      }),
    [loaded, showCancel, searching, can, view],
  );

  // Search and filters that leave nothing say so in the frame; a queue says what it lacks.
  const problem =
    query.status === 'unauthorized' || query.status === 'error' ? (
      <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
        {() => null}
      </QueryPanel>
    ) : undefined;
  const empty = (
    <StatePanel
      icon={ClipboardList}
      title={tn(BOARD_EMPTY_KEY[view])}
      hint={view === 'active' && can.intake ? tn('repair.board.emptyHint') : undefined}
      {...(pointsToPickup(view, searching, loaded?.pickup ?? null)
        ? {
            // Nothing being worked on, but customers are due: the way to them, not a dead end.
            action: (
              <Button
                label={tn('repair.board.pickupWaiting', { count: loaded?.pickup ?? 0 })}
                onClick={() => update({ view: 'pickup', facets: facetsFor('pickup', facets) })}
                data-testid="repair.desk.board.toPickup"
              />
            ),
          }
        : pointsToUnassigned(view, searching, loaded?.unassigned ?? null)
          ? {
              // A technician with nothing of their own: the phones waiting for one.
              action: (
                <Button
                  label={tn('repair.board.unassignedWaiting', { count: loaded?.unassigned ?? 0 })}
                  onClick={() =>
                    update({ view: 'unassigned', facets: facetsFor('unassigned', facets) })
                  }
                  data-testid="repair.desk.board.toUnassigned"
                />
              ),
            }
          : {})}
    />
  );

  const statusOptions = statusChoices(searching ? 'search' : view);
  const now = clock();
  const facetFilters = (
    <>
      {statusOptions.length > 0 ? (
        <ChoiceFacet
          label={tn('repair.desk.filter.status')}
          options={statusOptions.map((status) => ({ value: status, label: statusLabel(status) }))}
          selected={facets.statuses}
          onChange={(statuses) => setFacets({ statuses: statuses as TicketStatus[] })}
          testId="repair.desk.filter.status"
        />
      ) : null}
      {searching || technicianChoice(view) ? (
        <ChoiceFacet
          label={tn('repair.desk.filter.technician')}
          options={[
            { value: UNASSIGNED, label: tn('repair.ticket.unassigned') },
            ...(options.status === 'ready' ? options.data.technicians : []).map((person) => ({
              value: person.id,
              label: person.name,
            })),
          ]}
          selected={facets.technicians}
          onChange={(technicians) => setFacets({ technicians })}
          testId="repair.desk.filter.technician"
        />
      ) : null}
      <DayFacet
        label={tn('repair.desk.filter.received')}
        value={facets.received}
        onChange={(received) => setFacets({ received })}
        now={now}
        testId="repair.desk.filter.received"
      />
      <ChoiceFacet
        label={tn('repair.desk.filter.brand')}
        // Keyed by the brand in lower case, the way the query compares brands, so a later
        // "SAMSUNG" spelling never unticks a chosen "Samsung".
        options={(options.status === 'ready' ? options.data.brands : []).map((row) => ({
          value: row.brand.toLowerCase(),
          label: row.brand,
          count: row.count,
        }))}
        selected={facets.brands}
        onChange={(brands) => setFacets({ brands })}
        testId="repair.desk.filter.brand"
      />
      <FilterToggle
        label={tn('repair.board.priceChangeWaiting')}
        shortLabel={tn('repair.board.priceChangeShort')}
        icon={TriangleAlert}
        pressed={facets.priceWaiting}
        onChange={(priceWaiting) => setFacets({ priceWaiting })}
        collapse
        testId="repair.desk.filter.priceWaiting"
      />
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="repair.desk.board">
      {teamOpen ? (
        <TechnicianWorkDialog
          now={clock()}
          onShowTechnician={(userId) =>
            update({ view: 'active', text: '', facets: { ...NO_FACETS, technicians: [userId] } })
          }
          onShowUnassigned={() => update({ view: 'unassigned', text: '', facets: NO_FACETS })}
          onClose={() => setTeamOpen(false)}
        />
      ) : null}
      <PageHeader
        title={tn('repair.board.title')}
        actions={
          <>
            {/* Everyone's open work is for owners and Manajer, who also choose who repairs what. */}
            {can.setSkills ? (
              <Button
                label={tn('repair.team.title')}
                variant="secondary"
                icon={UsersRound}
                onClick={() => setTeamOpen(true)}
                data-testid="repair.desk.board.team"
              />
            ) : null}
            {next.next === null ||
            (can.intake && view !== 'mine' && view !== 'unassigned') ? null : (
              // "Ambil servisan berikutnya": the technician's own next job, on their work lists.
              <Button
                label={tn('repair.queue.takeNext')}
                variant={can.intake || selectedTicketId !== null ? 'secondary' : 'primary'}
                icon={Hand}
                onClick={next.take}
                busy={next.runner.busy}
                data-testid="repair.desk.board.takeNext"
              />
            )}
            {can.intake ? (
              <Button
                label={tn(
                  waitingDraft === 'claim'
                    ? 'repair.action.resumeClaim'
                    : waitingDraft === 'intake'
                      ? 'repair.action.resumeIntake'
                      : 'repair.action.newIntake',
                )}
                // One filled button on screen: an open servisan has its own next step.
                variant={selectedTicketId === null ? 'primary' : 'secondary'}
                icon={Plus}
                shortcut="F2"
                onClick={onNewIntake}
                data-testid="repair.desk.board.newIntake"
              />
            ) : null}
          </>
        }
      >
        <SearchField
          value={text}
          onChange={(next) =>
            update(
              next.trim() === ''
                ? // Back to the queue: drop what only search offered, and keep the queue's order.
                  { text: next, facets: facetsFor(view, facets), sort: null }
                : { text: next, sort: searching ? sort : null },
            )
          }
          placeholder={tn('repair.board.searchHint')}
          label={t('core.action.search')}
          clearLabel={tn('repair.board.clearSearch')}
          shortcut="/"
          // Straight from typing to the first result: it opens, and the arrows go on from there.
          onPick={() => {
            const first = loaded?.rows[0];
            if (first === undefined || stale) return;
            onSelectTicket(first.id);
            tableRef.current?.focus();
          }}
          className="w-full max-w-[520px]"
          testId="repair.desk.board.search"
        />
      </PageHeader>

      {/* The servisan opens beside the table when both fit: a 400 px pane next to a table folded
          down to number, customer and status (about 530 px), which a 1024 px window with the
          sidebar down to icons holds. Narrower than that (the sidebar opened wide on a small
          screen), it covers the whole board rather than half of it, so no column is cut. */}
      <div className="flex min-h-0 flex-1 flex-col @container">
        <div className={listPaneGrid(selectedTicketId !== null)}>
          <div className="flex min-h-0 min-w-0 flex-col">
            <div className="px-6">
              {/* A phone waiting to be taken in was found instead: no "0" over it. */}
              {searching && loaded?.total === 0 && incoming.phones.length > 0 ? null : searching ? (
                <p
                  role="status"
                  className="flex h-10 items-center text-body text-text-muted"
                  data-testid="repair.desk.board.results"
                >
                  {loaded === null || stale
                    ? ''
                    : tn('repair.desk.results', { count: loaded.total })}
                </p>
              ) : (
                <Tabs
                  items={views.shown}
                  more={
                    views.more.length === 0
                      ? undefined
                      : { label: tn('repair.action.more'), items: views.more }
                  }
                  value={view}
                  onChange={(next) =>
                    update({
                      view: next,
                      // A status the new queue cannot hold is dropped, so the filter never hides
                      // everything for a reason the toolbar no longer shows.
                      facets: facetsFor(next, facets),
                      sort: next === 'cancelled' && sort?.column === 'received' ? null : sort,
                    })
                  }
                  label={tn('repair.board.title')}
                  testId="repair.desk.board.views"
                />
              )}
            </div>
            {showsPhoneCheck(view, searching) ? (
              <div
                className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 pt-3"
                data-testid="repair.desk.board.check"
              >
                <span
                  className="text-body text-text-muted"
                  data-testid="repair.desk.board.check.last"
                >
                  {loaded === null || stale ? '' : lastCheckText(loaded.lastCheck)}
                </span>
                {checksPhones(can) && onCheckPhones !== undefined ? (
                  <Button
                    label={tn('repair.check.start')}
                    icon={ListChecks}
                    size="sm"
                    onClick={onCheckPhones}
                    data-testid="repair.desk.board.check.start"
                  />
                ) : null}
              </div>
            ) : null}
            {onTakeStoreJob === undefined ? null : (
              <IncomingPhones onTake={onTakeStoreJob} incoming={incoming} />
            )}
            <TableFrame
              view={state}
              onViewChange={onFiltersChange}
              rows={loaded?.rows ?? []}
              total={loaded === null || stale ? (loaded?.total ?? null) : loaded.total}
              stale={stale}
              loading={query.status === 'loading'}
              columns={columns}
              lockedColumns={LOCKED_COLUMNS}
              getRowId={(row) => row.id}
              filters={facetFilters}
              filtered={facetCount(facets) > 0}
              download={download}
              onResetFilters={() => update({ facets: NO_FACETS })}
              selectedId={selectedTicketId}
              onSelect={(row) => onSelectTicket(row.id)}
              // Enter (or a double click) moves the keyboard into the open servisan.
              onActivate={() => paneRef.current?.querySelector<HTMLElement>('section')?.focus()}
              bodyRef={tableRef}
              empty={empty}
              problem={
                problem ??
                // The phone searched for is the one waiting above the table.
                (searching && facetCount(facets) === 0 && incoming.phones.length > 0 ? (
                  <StatePanel icon={ClipboardList} title={tn('repair.board.noOtherMatches')} />
                ) : undefined)
              }
              label={tn('repair.board.title')}
              testId="repair.desk.board.table"
              checks={
                bulkAssign && !stale
                  ? {
                      ids: ticked.ids,
                      onChange: ticked.set,
                      rowLabel: (row) => t('core.bulk.checkRow', { name: row.ticketNumber }),
                      allLabel: t('core.bulk.checkAll'),
                    }
                  : undefined
              }
            />
            {next.runner.errorCode === null ? null : (
              <div className="mx-6 my-2" data-testid="repair.desk.board.takeNext.error">
                <ActionError errorCode={next.runner.errorCode} onDismiss={next.runner.clearError} />
              </div>
            )}
            {refused.length === 0 ? null : (
              <Banner
                tone="danger"
                message={refusedMessage(refused)}
                onDismiss={() => setRefused([])}
                dismissLabel={t('core.action.close')}
                className="mx-6 my-2"
              />
            )}
            <BulkBar
              count={tickedRows.length}
              countLabel={t('core.bulk.selected', { count: tickedRows.length })}
              actions={
                <Button
                  label={tn('repair.action.assign')}
                  size="sm"
                  onClick={() => setAssigningMany(true)}
                  data-testid="repair.desk.board.bulk.assign"
                />
              }
              clearLabel={t('core.bulk.clear')}
              onClear={ticked.clear}
              testId="repair.desk.board.bulk"
            />
            {assigningMany ? (
              <AssignManyDialog
                tickets={tickedRows}
                now={clock()}
                onClose={() => setAssigningMany(false)}
                onDone={(outcome) => {
                  setAssigningMany(false);
                  setRefused(outcome.refused);
                  // What the server refused stays ticked, so it can be looked at or tried again.
                  ticked.set(new Set(outcome.refused.map((row) => row.id)));
                  setReloadNonce((n) => n + 1);
                }}
              />
            ) : null}
          </div>
          {selectedTicketId === null ? null : (
            <div ref={paneRef} className={LIST_PANE}>
              <TicketPane
                // A fresh pane per ticket: nothing said about the last one carries over.
                key={selectedTicketId}
                ticketId={selectedTicketId}
                justOpened={selectedTicketId === justOpenedTicketId}
                now={clock}
                onClose={closePane}
                onOpenSyncStatus={onOpenSyncStatus}
                onStartClaim={onStartClaim}
                onOpenTicket={onSelectTicket}
                onOpenPart={onOpenPart}
                onRecordCost={onRecordCost}
                printFirst={openedTicketId === selectedTicketId}
                onPrintOffered={onOpenedShown}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Columns the table cannot do without: which servisan it is, and whose. */
const LOCKED_COLUMNS: readonly string[] = ['number', 'customer'];

type Column = ColumnDef<TicketSummaryRow, unknown>;

function boardColumns({
  statuses,
  showCancel,
  nobodys,
  searching,
  overdue: overdueOf,
  approvalWaiting,
  missing,
  outside,
  showOutside,
  showReminded,
  step,
  showReady,
}: {
  readonly statuses: EntitySyncStatuses;
  readonly searching: boolean;
  /** A request on it waits on an owner's answer (one this user asked, or may give). */
  readonly approvalWaiting: (row: TicketSummaryRow) => boolean;
  /** The latest check of the phones did not find it, and this user answers for that. */
  readonly missing: (row: TicketSummaryRow) => boolean;
  /** Who has it for repair elsewhere and for how long; null while it is in the store. */
  readonly outside: (row: TicketSummaryRow) => string | null;
  /** Work gone late, or a finished phone waiting past the store's limit; null when neither. */
  readonly overdue: (row: TicketSummaryRow) => Overdue | null;
  /** The list of phones out for repair elsewhere: who has each comes before any other line. */
  readonly showOutside: boolean;
  /** Say under the status how often the customer was reminded. */
  readonly showReminded: boolean;
  /** How long a phone on the reminder view waited and which reminder is due; null elsewhere. */
  readonly step: (row: TicketSummaryRow) => ReminderStep | null;
  /** The date column says when the phone was ready instead of when it came in. */
  readonly showReady: boolean;
  /** The owners' cancelled view: who cancelled and why, and the fee charged. */
  readonly showCancel: boolean;
  /** "Belum ada teknisi": a name here is who held it before they left. */
  readonly nobodys: boolean;
}): Column[] {
  const device = (row: TicketSummaryRow): string =>
    [row.deviceBrand, row.deviceModel].filter((s) => s !== '').join(' ');
  return [
    {
      id: 'number',
      accessorFn: (row) => row.ticketNumber,
      header: tn('repair.desk.col.number'),
      meta: { track: '96px' },
      cell: ({ row: { original: row } }) => {
        const pending = statusesFor(statuses, row.id).includes('local');
        return (
          <span className="flex items-center gap-1">
            <RecordNumber value={row.ticketNumber} />
            {pending ? (
              <Tooltip label={t('sync.chip.pending')}>
                <span role="img" aria-label={t('sync.chip.pending')} className="text-text-muted">
                  <CloudOff size={14} aria-hidden />
                </span>
              </Tooltip>
            ) : null}
          </span>
        );
      },
    },
    {
      id: 'customer',
      accessorFn: (row) => row.customerName,
      header: tn('repair.desk.col.customer'),
      // Names are encrypted on the device, so only search results (decrypted) sort by name.
      enableSorting: searching,
      // The name is how the counter finds a servisan, so it gets as much room as the device and a
      // minimum that holds a typical full name.
      meta: { track: 'minmax(168px, 2fr)' },
      // With the device column folded away (a narrow window, or the pane open) the device takes the
      // phone number's place under the name.
      cell: ({ row: { original: row }, table }) => (
        <TwoLines
          first={row.customerName}
          second={
            table.getColumn('device')?.getIsVisible() === false
              ? device(row)
              : row.customerPhone === null
                ? ''
                : formatPhone(row.customerPhone)
          }
          strong
        />
      ),
    },
    {
      id: 'device',
      accessorFn: (row) => device(row),
      header: tn('repair.desk.col.device'),
      meta: { track: 'minmax(148px, 3fr)', fold: 3 },
      enableSorting: false,
      cell: ({ row: { original: row } }) => (
        <TwoLines
          first={device(row)}
          second={showCancel ? (outcomeText(row) ?? '') : row.complaint}
        />
      ),
    },
    {
      id: 'technician',
      accessorFn: (row) => (showCancel ? row.cancelledByName : row.technicianName) ?? '',
      header: tn(showCancel ? 'repair.desk.col.cancelledBy' : 'repair.desk.col.technician'),
      meta: { track: 'minmax(132px, 1fr)', fold: 2 },
      enableSorting: false,
      cell: ({ row: { original: row } }) =>
        showCancel ? (
          <span className="text-body text-text">{row.cancelledByName ?? '–'}</span>
        ) : row.technicianId === null ? (
          <span className="whitespace-nowrap text-body text-text-muted">
            {tn('repair.ticket.unassigned')}
          </span>
        ) : (
          <span className="text-body text-text">
            {nobodys
              ? tn('repair.leaver.before', { name: technicianLabel(row) })
              : technicianLabel(row)}
          </span>
        ),
    },
    {
      id: 'status',
      accessorFn: (row) => statusLabel(ticketStatus(row)),
      header: tn('repair.desk.col.status'),
      meta: { track: 'minmax(196px, 1fr)' },
      enableSorting: false,
      cell: ({ row: { original: row }, table }) => {
        const feeChanged =
          showCancel &&
          row.cancelFee !== null &&
          row.cancelStandardFee !== null &&
          row.cancelFee !== row.cancelStandardFee;
        const late = overdueOf(row);
        const lost = missing(row);
        const due = step(row);
        const away = outside(row);
        const ended = endedUnrepaired(row);
        const warning = lost
          ? tn('repair.board.missing')
          : row.failedMessage !== null
            ? tn('repair.messages.untold')
            : approvalWaiting(row)
              ? tn('repair.board.approvalWaiting')
              : row.pendingProposals > 0
                ? tn('repair.board.priceChangeWaiting')
                : feeChanged
                  ? tn('repair.board.feeChanged')
                  : late !== null
                    ? tn(OVERDUE_KEY[late.kind], { days: late.days })
                    : owedAfterPickup(row) > 0
                      ? tn('repair.board.unpaid')
                      : null;
        // The Siap column folded away, the days ready ride beside the status, as they read there.
        const folded = table.getColumn('received')?.getIsVisible() === false;
        const bookedFor = bookedHour(row);
        // A row is two lines high: the status, then the one line that matters most.
        const second =
          warning !== null && !(showOutside && away !== null) ? (
            <span
              className={`flex items-center gap-1 text-small font-semibold ${lost ? 'text-danger' : 'text-warning'}`}
            >
              <TriangleAlert size={14} aria-hidden />
              {warning}
            </span>
          ) : away !== null ? (
            <span className="text-small text-text-muted" data-testid="repair.desk.board.outside">
              {away}
            </span>
          ) : customerWaits(row) ? (
            // The customer waits in the store: this goes first.
            <span
              className="flex items-center gap-1 text-small font-semibold text-warning"
              data-testid="repair.desk.board.waiting"
            >
              <UserRound size={14} aria-hidden />
              {tn('repair.board.waiting')}
            </span>
          ) : bookedFor !== null ? (
            <span className="text-small text-text-muted" data-testid="repair.desk.board.booked">
              {tn('repair.booking.queue', { time: formatTime(bookedFor) })}
            </span>
          ) : due !== null ? (
            <span className="text-small text-text-muted" data-testid="repair.desk.board.due">
              {reminderNthLine(due)}
            </span>
          ) : showReminded && row.reminders > 0 ? (
            <span className="text-small text-text-muted" data-testid="repair.desk.board.reminded">
              {tn('repair.board.reminded', { count: row.reminders })}
            </span>
          ) : ended !== null ? (
            // Under "Sudah diambil": why it is charged a fee, or nothing.
            <span className="text-small text-text-muted" data-testid="repair.desk.board.ended">
              {statusLabel(ended)}
            </span>
          ) : null;
        return (
          <span className="flex flex-col items-start gap-1">
            <span className="flex items-center gap-2">
              <StatusChip status={ticketStatus(row)} />
              {due === null || !folded ? null : (
                <span className="whitespace-nowrap text-small text-text-muted">
                  {tn('repair.board.readyDaysAgo', { days: due.waited })}
                </span>
              )}
            </span>
            {second}
          </span>
        );
      },
    },
    {
      id: 'received',
      accessorFn: (row) =>
        showCancel ? (row.cancelledAt ?? 0) : showReady ? (row.readyAt ?? 0) : row.createdAt,
      header: tn(
        showCancel
          ? 'repair.desk.col.cancelledAt'
          : showReady
            ? 'repair.desk.col.readyAt'
            : 'repair.desk.col.received',
      ),
      meta: { track: '104px', fold: 1 },
      // The cancelled and reminder views list by their own date, which the query sorts its own way.
      enableSorting: !showCancel && !showReady,
      cell: ({ row: { original: row } }) => {
        const at = showCancel ? row.cancelledAt : showReady ? row.readyAt : row.createdAt;
        return at === null ? null : <TwoLines first={formatDay(at)} second={formatTime(at)} />;
      },
    },
    {
      id: 'total',
      // A cancelled servisan costs the customer its fee, never the repair price.
      accessorFn: amountOwed,
      header: tn('repair.price.total'),
      // The last to give way: beside an open servisan, whose pane shows the price, on a small screen.
      meta: { track: '132px', align: 'end', fold: 4 },
      cell: ({ row: { original: row } }) => {
        const rest = rowBalance(row);
        return (
          <span className="flex flex-col items-end">
            <span className="tabular text-body font-semibold text-text">
              {formatMoney(amountOwed(row))}
            </span>
            {rest === null ? null : (
              <span
                className={`tabular whitespace-nowrap text-small ${rest.kind === 'owed' ? 'font-semibold text-warning' : 'text-text-muted'}`}
                data-testid={`repair.desk.board.${rest.kind}`}
              >
                {tn('repair.board.collect', { amount: formatMoney(rest.amount) })}
              </span>
            )}
          </span>
        );
      },
    },
  ];
}
