/**
 * RepairBoard — the store's repairs, search first. Typing searches every ticket with the fuzzy index
 * (name with Indonesian spelling tolerance, any phone format, ticket number, IMEI, model); with no
 * text the board shows one view of the queue. Technicians open on their own queue, everyone else on
 * all active repairs. A denied read is the Unauthorized state, never an empty board (FR-1036).
 */
import {
  formatDayTime,
  formatTime,
  formatMoney,
  keepNumbersWhole,
  t,
  translateErrorCode,
} from '@bolusi/i18n';
import {
  Amount,
  AppShell,
  Banner,
  BottomActions,
  BulkBar,
  Button,
  Chip,
  color,
  EmptyState,
  FreshGlow,
  Icon,
  List,
  type ListState,
  type OperationSyncStatus,
  SegmentedControl,
  size,
  space,
  SyncStatusChip,
  resolveSyncChip,
  Text,
  TextButton,
  touch,
  type,
  ValueText,
  CoachedPressable,
  type IconName,
} from '@bolusi/ui';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { pagesByOffset, SEARCH_TICKETS_MAX, type TicketSummaryRow } from '../queries.js';
import {
  refusedMessage,
  statusesFor,
  useSettledValue,
  useTick,
  type BulkRow,
  type EntitySyncStatuses,
} from '../../screen-kit/index.js';

import { tn } from '../i18n.js';
import {
  BOARD_EMPTY_KEY,
  boardFilter,
  amountOwed,
  rowBalance,
  assignsInBulk,
  boardSort,
  boardTabs,
  boardViewLabel,
  boardViews,
  checksPhones,
  countsPickup,
  defaultBoardView,
  flagsMissing,
  readerAbilities,
  endedUnrepaired,
  ticketStatus,
  UNCOLLECTED_REFRESH_MS,
  flagsUncollected,
  pointsToPickup,
  pointsToUnassigned,
  lateBefore,
  OVERDUE_KEY,
  overdue,
  bookedHour,
  customerWaits,
  uncollectedBefore,
  boardReminderStep,
  type Overdue,
  VIEW_STATUS,
  type BoardDue,
  type BoardView,
  type IntakeDraft,
  type TicketStatus,
} from '../flows.js';
import {
  reminderStepLine,
  statusLabel,
  technicianLabel,
  outcomeText,
  outsideLine,
} from '../labels.js';
import { flaggedMissing, lastCheckText, showsPhoneCheck } from '../phone-check.js';
import type { PhoneCheckRow } from '../queries.js';
import { ActionErrorBanner, StatusChip, repairStyles } from './parts.js';
import { useBookingsToday } from '../bookings-view.js';
import { BookingsTodayStrip } from './Bookings.js';
import { useIncomingPhones } from '../store-jobs-view.js';
import { IncomingPhones } from './IncomingPhones.js';
import { TechnicianWorkSheet } from './TechnicianWorkSheet.js';
import {
  TickMark,
  tickPressProps,
  useListTicking,
  type ListTicks,
  type RowTick,
} from '../../screen-kit/screens/ticking.js';
import { readApprovals, useRepairQuery, useRepairRuntime, type RepairRuntime } from '../runtime.js';
import { facetCount, facetsFor, matchesFacets, tableFilter } from '../table.js';
import { BoardFilterStep, facetsOf, NOT_NARROWED, type BoardNarrowing } from './BoardFilterStep.js';
import { useNextTicket } from '../queue-hooks.js';
import { ticketSheet } from '../sheets.js';
import {
  ListSearchBar,
  useFilterStep,
  type OnFilterStep,
} from '../../screen-kit/screens/list-tools.js';
import { listDownload, readEveryPage } from '../../screen-kit/sheet.js';
import { MoreSheet } from '../../screen-kit/screens/views.js';
import type { ReminderStep } from '../reminders.js';

/** Each list's picture in the sheet of the lists opened less often. */
const VIEW_ICON: Readonly<Record<BoardView, IconName>> = {
  active: 'repair',
  mine: 'myList',
  unassigned: 'customer',
  late: 'clock',
  pickup: 'handPhone',
  remind: 'notifications',
  uncollected: 'hold',
  inStore: 'store',
  outside: 'shipping',
  missing: 'unrepairable',
  returned: 'check',
  review: 'helpful',
  cancelled: 'ban',
};

const PAGE = 50;
/** Search is ranked, so its best matches come first and one page is enough. */
const SEARCH_LIMIT = 100;

export interface RepairBoardProps {
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  /** The clock a phone's wait is counted against (phones not collected). */
  readonly now: () => number;
  readonly onOpenTicket: (ticketId: string) => void;
  readonly onNewIntake: () => void;
  /** Walk the shelves and tick off the phones (the Di toko view offers it to whoever may). */
  readonly onCheckPhones?: (() => void) | undefined;
  /** An unfinished intake or claim waits on this device: the button carries on with it. */
  readonly waitingDraft?: 'intake' | 'claim' | null | undefined;
  readonly onOpenSyncStatus: () => void;
  /**
   * The ticket open beside the board on a tablet, marked so the eye finds it in the list. Its next
   * step is then the screen's primary action, so "Servisan baru" steps back to an outlined button.
   */
  readonly selectedTicketId?: string | null | undefined;
  /**
   * The picked view, kept by the screen that holds the board, so opening a servisan and coming
   * back lands on the same queue (an owner working through Persetujuan). Without it the board
   * keeps its own and opens on its default.
   */
  readonly view?: BoardView | null | undefined;
  readonly onViewChange?: ((view: BoardView) => void) | undefined;
  /** What the board is narrowed to, kept by the same screen; without it the board keeps its own. */
  readonly narrowing?: BoardNarrowing | undefined;
  readonly onNarrow?: ((narrowing: BoardNarrowing) => void) | undefined;
  /** Told while the filter step is open, so back closes it and the place hides its tabs. */
  readonly onFilterStep?: OnFilterStep | undefined;
  /** The switch to the Servisan place's other sections (Janji, Harga), above the search. */
  readonly sections?: ReactNode;
  /** Opens "Janji", from the line that says who booked for today. */
  readonly onOpenBookings?: (() => void) | undefined;
  /** Starts the intake of a phone another store sent here. */
  readonly onTakeStoreJob?: ((draft: IntakeDraft) => void) | undefined;
  /**
   * Ticking servisan (a long press) to give them to one technician together. Held by the screen
   * above, so the ticks outlive the step that gives them. Left out, the board ticks nothing.
   */
  readonly bulk?: BoardBulk | undefined;
  /** Told whether the list shows its empty state, so a tablet leaves the pane beside it blank. */
  readonly onEmptyChange?: ((empty: boolean) => void) | undefined;
  readonly testID?: string | undefined;
}

export interface BoardBulk extends ListTicks {
  /** Opens the step that gives the ticked servisan (only those still listed) to a technician. */
  readonly onAssign: (tickets: readonly BulkRow[]) => void;
}

interface LoadedBoard {
  readonly rows: readonly TicketSummaryRow[];
  readonly statuses: EntitySyncStatuses;
  readonly hasMore: boolean;
  /** The store's not-collected and late limits in days, and the time the board was read against them. */
  readonly uncollectedLimit: number;
  readonly lateLimit: number;
  readonly readAt: number;
  /** Servisan with a waiting request this user sees (asked, or theirs to answer in Perlu dicek). */
  readonly approvalWaiting: ReadonlySet<string>;
  /** Phones waiting for pickup, for the tab and an empty active queue; null when not counted. */
  readonly pickup: number | null;
  /** The store's latest check of its phones, read for the views of the phones in the store. */
  readonly lastCheck: PhoneCheckRow | null;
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

export function RepairBoard({
  syncChip,
  avatar,
  now,
  onOpenTicket,
  onNewIntake,
  onCheckPhones,
  waitingDraft = null,
  onOpenSyncStatus,
  selectedTicketId = null,
  view: heldView,
  onViewChange,
  narrowing: heldNarrowing,
  onNarrow,
  onFilterStep,
  sections,
  onOpenBookings,
  onTakeStoreJob,
  bulk,
  onEmptyChange,
  testID = 'repair.board',
}: RepairBoardProps): React.JSX.Element {
  const runtime = useRepairRuntime();
  const can = useMemo(() => readerAbilities(runtime), [runtime]);
  const next = useNextTicket(onOpenTicket);
  const [teamOpen, setTeamOpen] = useState(false);
  const [moreViews, setMoreViews] = useState(false);
  // A kept view this user may not see (a colleague took the phone over) is not offered.
  const kept =
    heldView !== null && heldView !== undefined && boardViews(can, true).includes(heldView)
      ? heldView
      : null;
  const [ownView, setOwnView] = useState<BoardView>(() => kept ?? defaultBoardView(can));
  const view = kept ?? ownView;
  const [ownNarrowing, setOwnNarrowing] = useState(NOT_NARROWED);
  const narrowing = heldNarrowing ?? ownNarrowing;
  const narrow = useCallback(
    (next: BoardNarrowing) => {
      setOwnNarrowing(next);
      onNarrow?.(next);
      setPages(1);
    },
    [onNarrow],
  );
  const setView = useCallback(
    (next: BoardView) => {
      setOwnView(next);
      onViewChange?.(next);
      // A queue is never narrowed by a choice its filter step does not show.
      narrow(facetsFor(next, narrowing));
    },
    [onViewChange, narrow, narrowing],
  );
  const { open: filtering, show: showFilter, close: closeFilter } = useFilterStep(onFilterStep);
  const [text, setText] = useState('');
  const [pages, setPages] = useState(1);
  const [reloadNonce, setReloadNonce] = useState(0);
  // Search once the user pauses, not on every key; clearing the box shows the queue at once.
  const typed = text.trim();
  const settledText = useSettledValue(typed);
  const searchText = typed === '' ? '' : settledText;
  const searching = searchText !== '';
  const filterCount = facetCount(narrowing);
  const narrowed = filterCount > 0;
  const narrowKey = JSON.stringify(narrowing);
  // The list shown: a new one starts at its top, with nothing ticked.
  const incoming = useIncomingPhones(
    onTakeStoreJob !== undefined && can.intake && (searching || view === 'active')
      ? searchText
      : null,
  );
  const incomingFound = searching && incoming.phones.length > 0;
  const scope = `${searching ? `q:${searchText}` : view}:${narrowed ? narrowKey : ''}`;
  // Search ranks every servisan; the filters then apply to its matches.
  const searched = async (rt: RepairRuntime): Promise<readonly TicketSummaryRow[]> => {
    const found = await rt.query('searchTickets', {
      text: searchText,
      limit: narrowed ? SEARCH_TICKETS_MAX : SEARCH_LIMIT,
    });
    const facets = facetsOf(narrowing, now());
    return found.rows.filter((row) => matchesFacets(row, facets));
  };
  // Re-read now and then, so a phone passes into "not collected" on a board nobody touches.
  const hour = useTick(UNCOLLECTED_REFRESH_MS);

  const query = useRepairQuery<LoadedBoard>(
    async (rt) => {
      let rows: TicketSummaryRow[] = [];
      let hasMore = false;
      const uncollectedLimit = (await rt.query('uncollectedDays', {})).rows[0]!.days;
      const lateLimit = (await rt.query('lateDays', {})).rows[0]!.days;
      const reminders = (await rt.query('reminderSettings', {})).rows[0]!;
      const readAt = now();
      const due: BoardDue = {
        now: readAt,
        pickupDays: reminders.pickupDays,
        reviewDays: reminders.reviewDays,
        lateBefore: lateBefore(lateLimit, readAt),
      };
      const requests = await readApprovals(rt, readAt);
      const approvalWaiting = new Set(requests.map((row) => row.targetId));
      if (searching) {
        rows = [...(await searched(rt))];
      } else {
        // Every page the user has scrolled to, re-read on each refresh so the live board stays whole.
        // The work queues page by place in the queue, every other list by cursor.
        const sort = boardSort(view);
        const byOffset = pagesByOffset(sort);
        let cursor: string | null = null;
        for (let n = 0; n < pages; n += 1) {
          const page: {
            readonly rows: readonly TicketSummaryRow[];
            readonly nextCursor: string | null;
          } = await rt.query('listTickets', {
            filter: tableFilter(
              view,
              rt.userId,
              uncollectedBefore(uncollectedLimit, readAt),
              facetsOf(narrowing, readAt),
              due,
            ),
            sort,
            limit: PAGE,
            ...(byOffset ? { offset: n * PAGE } : cursor === null ? {} : { cursor }),
          });
          rows = [...rows, ...page.rows];
          cursor = byOffset ? (page.rows.length === PAGE ? 'more' : null) : page.nextCursor;
          if (cursor === null) break;
        }
        hasMore = cursor !== null;
      }
      const statuses = await rt.ticketSyncStatuses(rows.map((row) => row.id));
      // The tabs are hidden while searching, so the count waits until the search is cleared.
      const pickup =
        !searching && countsPickup(can)
          ? ((
              await rt.query('countTickets', {
                filter: boardFilter('pickup', rt.userId, 0),
              })
            ).rows[0]?.count ?? 0)
          : null;
      const lastCheck = showsPhoneCheck(view, searching)
        ? ((await rt.query('lastPhoneCheck', {})).rows[0] ?? null)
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
      return {
        rows,
        statuses,
        hasMore,
        uncollectedLimit,
        lateLimit,
        readAt,
        approvalWaiting,
        pickup,
        lastCheck,
        remind,
        late,
        unassigned,
        asksReviews: reminders.reviewLink !== null,
        due,
      };
    },
    `board:${scope}:${String(pages)}:${String(reloadNonce)}:${String(hour)}`,
  );
  // "Unduh Excel": the search's matches, or every servisan in the queue open, on all pages.
  const board = query.status === 'ready' ? query.data : null;
  const download =
    board === null
      ? null
      : listDownload(
          ticketSheet(searching ? null : tn(boardViewLabel(view, { pickup: null }).key)),
          () =>
            searching
              ? Promise.resolve(board.rows)
              : readEveryPage(
                  async (window) =>
                    (
                      await runtime.query('listTickets', {
                        filter: tableFilter(
                          view,
                          runtime.userId,
                          uncollectedBefore(board.uncollectedLimit, board.readAt),
                          facetsOf(narrowing, board.readAt),
                          board.due,
                        ),
                        sort: boardSort(view),
                        ...window,
                      })
                    ).rows,
                ),
        );

  // Recomputed only when the read settles, so typing re-renders the search box, not the list.
  const listState = useMemo((): ListState<TicketSummaryRow> => {
    switch (query.status) {
      case 'loading':
        return { kind: 'loading' };
      case 'unauthorized':
        return {
          kind: 'unauthorized',
          unauthorized: {
            title: t('core.errors.PERMISSION_DENIED'),
            hint: t('core.unauthorized.askOwner'),
            // A new grant arrives by sync, so the way forward is checking that this device is current.
            backLabel: tn('repair.board.checkSync'),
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
            onRetry: () => setReloadNonce((current) => current + 1),
          },
        };
      case 'ready': {
        if (query.data.rows.length > 0) return { kind: 'ready', items: query.data.rows };
        if (narrowed) {
          return {
            kind: 'empty',
            empty: {
              title: t('core.table.filter.empty'),
              createLabel: t('core.list.clearFilters'),
              onCreate: () => narrow(NOT_NARROWED),
              ctaVariant: 'secondary',
            },
          };
        }
        // The phone searched for is the one waiting above the list.
        if (incomingFound) {
          return { kind: 'empty', empty: { title: tn('repair.board.noOtherMatches') } };
        }
        const { pickup, unassigned } = query.data;
        return {
          kind: 'empty',
          empty: {
            title: tn(searching ? 'repair.board.noMatches' : BOARD_EMPTY_KEY[view]),
            // Nothing being worked on, but customers are due: the way to them, not a dead end.
            ...(pointsToPickup(view, searching, pickup)
              ? {
                  createLabel: tn('repair.board.pickupWaiting', { count: pickup ?? 0 }),
                  onCreate: () => {
                    setView('pickup');
                    setPages(1);
                  },
                  ctaVariant: 'secondary' as const,
                }
              : pointsToUnassigned(view, searching, unassigned)
                ? {
                    // A technician with nothing of their own: the phones waiting for one.
                    createLabel: tn('repair.board.unassignedWaiting', { count: unassigned ?? 0 }),
                    onCreate: () => {
                      setView('unassigned');
                      setPages(1);
                    },
                    ctaVariant: 'secondary' as const,
                  }
                : searching
                  ? { hint: tn('repair.board.noMatchesHint') }
                  : {}),
          },
        };
      }
    }
  }, [query, searching, incomingFound, narrowed, narrow, setView, view, onOpenSyncStatus]);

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
  // On the open work alone: over a list picked for something else it only pushes that down, and the
  // count on Janji stays in sight.
  const showsBookings =
    onOpenBookings !== undefined && can.intake && !searching && view === 'active';
  const bookingsToday = useBookingsToday(now, showsBookings);
  const statuses = loaded?.statuses;
  const empty = listState.kind === 'empty';
  useEffect(() => {
    onEmptyChange?.(empty);
  }, [empty, onEmptyChange]);

  // Ticks only in the lists of work still in the store, never off screen.
  const ticking = useListTicking(bulk, {
    enabled: assignsInBulk(can, view, searching),
    rows: loaded?.rows ?? null,
    scope,
    idOf: (row) => row.id,
    nameOf: (row) => row.ticketNumber,
  });
  const { tickedRows, selecting, tickOf, toggle: toggleTick } = ticking;
  const approvalWaiting = loaded?.approvalWaiting;
  const showCancel = !searching && view === 'cancelled';
  // "Punya saya" and "Belum ada teknisi" already say whose each row is.
  const viewNamesTechnician = !searching && (view === 'mine' || view === 'unassigned');
  // How often a waiting customer was told already, where the counter decides whom to message.
  const showReminded = !searching && (view === 'remind' || view === 'uncollected');
  // The counter and owners call the customer about a phone left too long; technicians need not.
  const flagUncollected = flagsUncollected(can);
  const flagMissing = flagsMissing(can);
  // The parent may pass new callbacks each render; rows keep one stable handler that calls the latest.
  const handlers = useRef({ onOpenTicket, onOpenSyncStatus });
  handlers.current = { onOpenTicket, onOpenSyncStatus };
  const openTicket = useCallback((id: string) => handlers.current.onOpenTicket(id), []);
  const openSyncStatus = useCallback(() => handlers.current.onOpenSyncStatus(), []);
  const renderRow = useCallback(
    (row: TicketSummaryRow) => (
      <TicketRow
        row={row}
        selected={row.id === selectedTicketId}
        showCancel={showCancel}
        showTechnician={!viewNamesTechnician}
        nobodys={!searching && view === 'unassigned'}
        viewStatus={searching ? null : (VIEW_STATUS[view] ?? null)}
        overdue={
          loaded === null
            ? null
            : overdue(row, {
                late: loaded.lateLimit,
                uncollected: flagUncollected ? loaded.uncollectedLimit : null,
                now: loaded.readAt,
              })
        }
        syncStatuses={statusesFor(statuses ?? {}, row.id)}
        approvalWaiting={approvalWaiting?.has(row.id) === true}
        tick={tickOf(row.id)}
        onTick={toggleTick}
        missing={flagMissing && flaggedMissing(row)}
        outside={loaded === null ? null : outsideLine(row, loaded.readAt)}
        reminded={showReminded && row.reminders > 0 ? row.reminders : null}
        step={searching || loaded === null ? null : boardReminderStep(view, row, loaded.due)}
        onOpen={openTicket}
        onOpenSyncStatus={openSyncStatus}
        testID={`${testID}.row.${row.id}`}
        syncTestID={`${testID}.sync.${row.id}`}
      />
    ),
    [
      selectedTicketId,
      showCancel,
      viewNamesTechnician,
      searching,
      view,
      showReminded,
      flagUncollected,
      flagMissing,
      loaded,
      statuses,
      approvalWaiting,
      tickOf,
      toggleTick,
      openTicket,
      openSyncStatus,
      testID,
    ],
  );

  // "Ambil servisan berikutnya": a technician's own next job, on their work lists (or always, for someone who
  // only repairs). Hidden when nothing waiting is theirs to take.
  const takeNext =
    next.next === null || (can.intake && view !== 'mine' && view !== 'unassigned') ? null : (
      <Button
        label={tn('repair.queue.takeNext')}
        variant={can.intake || selectedTicketId !== null ? 'secondary' : 'primary'}
        onPress={next.take}
        busy={next.runner.busy}
        testID={`${testID}.takeNext`}
      />
    );

  if (filtering) {
    return (
      <BoardFilterStep
        chrome={{ syncChip, avatar: null }}
        view={searching ? 'search' : view}
        narrowing={narrowing}
        onApply={(next) => {
          narrow(next);
          closeFilter();
        }}
        onCancel={closeFilter}
        testID={`${testID}.filter`}
      />
    );
  }

  return (
    <AppShell
      title={tn('repair.board.title')}
      titleVariant="root"
      syncChip={syncChip}
      avatar={avatar}
      bottomAction={
        selecting && bulk !== undefined ? (
          <BulkBar
            countLabel={t('core.bulk.selected', { count: tickedRows.length })}
            clearLabel={t('core.bulk.clear')}
            onClear={ticking.clear}
            testID={`${testID}.bulk`}
          >
            <Button
              label={tn('repair.action.assign')}
              onPress={() => bulk.onAssign(tickedRows)}
              testID={`${testID}.bulk.assign`}
            />
          </BulkBar>
        ) : (
          <BottomActions
            primary={
              can.intake ? (
                <Button
                  label={tn(
                    waitingDraft === 'claim'
                      ? 'repair.action.resumeClaim'
                      : waitingDraft === 'intake'
                        ? 'repair.action.resumeIntake'
                        : 'repair.action.newIntake',
                  )}
                  // One primary on screen: with a ticket open beside the board, its next step leads.
                  variant={selectedTicketId === null ? 'primary' : 'secondary'}
                  onPress={onNewIntake}
                  testID={`${testID}.newIntake`}
                />
              ) : (
                takeNext
              )
            }
            more={can.intake ? takeNext : undefined}
          />
        )
      }
      overlay={
        teamOpen ? (
          <TechnicianWorkSheet
            now={now()}
            onOpenTicket={onOpenTicket}
            onClose={() => setTeamOpen(false)}
            testID={`${testID}.teamSheet`}
          />
        ) : moreViews ? (
          <MoreSheet
            title={tn('repair.board.moreViews')}
            moves={views.more.map(({ value, label, detail }) => ({
              key: value,
              label,
              icon: VIEW_ICON[value],
              detail,
              onPress: () => setView(value),
            }))}
            onClose={() => setMoreViews(false)}
            testID={`${testID}.views`}
          />
        ) : null
      }
      testID={testID}
    >
      {sections}
      <View style={styles.search}>
        <ListSearchBar
          placeholder={tn('repair.board.searchHint')}
          clearLabel={tn('repair.board.clearSearch')}
          value={text}
          onChangeText={setText}
          actions={[
            {
              icon: 'filter',
              label: t('core.list.filter'),
              onPress: showFilter,
              badge: filterCount,
              testID: `${testID}.filterOpen`,
            },
            // Everyone's open work is for owners and Manajer, who also choose who repairs what.
            ...(can.setSkills
              ? ([
                  {
                    icon: 'staff',
                    label: tn('repair.team.title'),
                    onPress: () => setTeamOpen(true),
                    testID: `${testID}.team`,
                  },
                ] as const)
              : []),
          ]}
          download={download}
          narrowed={searching || narrowed}
          testID={testID}
        />
      </View>
      {searching ? null : (
        <View style={styles.views}>
          <SegmentedControl
            options={views.shown}
            value={view}
            // One compact row that scrolls sideways and runs to the screen edges: the cut-off pill
            // at the edge shows there are more queues, and the list keeps the screen.
            size="compact"
            layout="scroll"
            bleed
            onChange={setView}
            more={
              views.more.length === 0
                ? undefined
                : { label: tn('repair.action.more'), onPress: () => setMoreViews(true) }
            }
            testID={`${testID}.views`}
          />
        </View>
      )}

      {next.runner.errorCode === null ? null : (
        <View style={styles.refused}>
          <ActionErrorBanner
            errorCode={next.runner.errorCode}
            onDismiss={next.runner.clearError}
            testID={`${testID}.takeNext.error`}
          />
        </View>
      )}
      {bulk === undefined || bulk.refused.length === 0 ? null : (
        <View style={styles.refused}>
          <Banner
            variant="danger"
            message={refusedMessage(bulk.refused)}
            actionLabel={t('core.action.close')}
            onAction={bulk.onClearRefused}
            testID={`${testID}.bulk.refused`}
          />
        </View>
      )}
      <List
        // A new view or search starts at the top, not at the depth the last list was scrolled to.
        key={scope}
        state={listState}
        keyExtractor={(row) => row.id}
        onEndReached={
          !searching && loaded?.hasMore === true
            ? () => setPages((current) => current + 1)
            : undefined
        }
        renderRow={renderRow}
        // The strips scroll away with the rows: on a small phone with large text they would leave the
        // list no room.
        header={
          <>
            {showsPhoneCheck(view, searching) ? (
              <CheckStrip
                lastCheck={loaded?.lastCheck ?? null}
                loaded={loaded !== null}
                onCheck={checksPhones(can) ? onCheckPhones : undefined}
                testID={`${testID}.check`}
              />
            ) : null}
            {!showsBookings ? null : (
              <BookingsTodayStrip
                today={bookingsToday}
                onOpen={onOpenBookings}
                testID={`${testID}.today`}
              />
            )}
            {onTakeStoreJob === undefined ? null : (
              <IncomingPhones
                onTake={onTakeStoreJob}
                incoming={incoming}
                testID={`${testID}.incoming`}
              />
            )}
          </>
        }
        edgeToEdge
        testID={`${testID}.items`}
      />
    </AppShell>
  );
}

/**
 * The space beside the board on a tablet before a ticket is picked. Blank while the board itself
 * says it is empty: one empty state on screen, not two side by side.
 */
export function NoTicketOpen({ boardEmpty }: { readonly boardEmpty: boolean }): React.JSX.Element {
  return boardEmpty ? (
    <View testID="repair.board.noTicketOpen" />
  ) : (
    <EmptyState title={tn('repair.board.pickTicket')} testID="repair.board.noTicketOpen" />
  );
}

interface TicketRowProps {
  readonly row: TicketSummaryRow;
  /** The ticket open beside the board on a tablet. */
  readonly selected: boolean;
  /** The owners' cancelled view: who cancelled, why, and a fee that differs from the store's. */
  readonly showCancel: boolean;
  /** False in a view whose name already says whose the rows are. */
  readonly showTechnician: boolean;
  /** In "Belum ada teknisi", whose row says who held it before they left. */
  readonly nobodys: boolean;
  /** The status the view's name already says; a row in it shows no chip for it. */
  readonly viewStatus: TicketStatus | null;
  /** Work gone late, or a finished phone waiting past the store's limit; null when neither. */
  readonly overdue: Overdue | null;
  readonly syncStatuses: readonly OperationSyncStatus[];
  /** A request on it waits on an owner's answer (one this user asked, or may give). */
  readonly approvalWaiting: boolean;
  readonly tick: RowTick;
  readonly onTick: (ticketId: string) => void;
  /** The latest check of the phones did not find it, and this user answers for that. */
  readonly missing: boolean;
  /** Who has it for repair elsewhere and for how long; null while it is in the store. */
  readonly outside: string | null;
  /** How often the customer was reminded since it was ready; null where the view does not say. */
  readonly reminded: number | null;
  /** On the reminder view: how long it waited and which reminder is due, in the technician's place. */
  readonly step: ReminderStep | null;
  readonly onOpen: (ticketId: string) => void;
  readonly onOpenSyncStatus: () => void;
  readonly testID: string;
  readonly syncTestID: string;
}

/**
 * Every live re-read brings new row objects, so rows compare by content: a change to one ticket
 * redraws that row only. Summary rows hold only primitives, so a shallow compare is exact.
 */
function sameRow(prev: TicketRowProps, next: TicketRowProps): boolean {
  const keys = Object.keys(next.row) as (keyof TicketSummaryRow)[];
  return (
    prev.selected === next.selected &&
    prev.showCancel === next.showCancel &&
    prev.showTechnician === next.showTechnician &&
    prev.nobodys === next.nobodys &&
    prev.viewStatus === next.viewStatus &&
    prev.overdue?.kind === next.overdue?.kind &&
    prev.overdue?.days === next.overdue?.days &&
    prev.reminded === next.reminded &&
    prev.step?.waited === next.step?.waited &&
    prev.step?.nth === next.step?.nth &&
    prev.approvalWaiting === next.approvalWaiting &&
    prev.tick === next.tick &&
    prev.onTick === next.onTick &&
    prev.missing === next.missing &&
    prev.outside === next.outside &&
    prev.onOpen === next.onOpen &&
    prev.onOpenSyncStatus === next.onOpenSyncStatus &&
    prev.testID === next.testID &&
    prev.syncTestID === next.syncTestID &&
    prev.syncStatuses.length === next.syncStatuses.length &&
    prev.syncStatuses.every((status, i) => status === next.syncStatuses[i]) &&
    keys.length === Object.keys(prev.row).length &&
    keys.every((key) => Object.is(prev.row[key], next.row[key]))
  );
}

/**
 * One repair on the board, readable at a glance: number and status, who it belongs to and what it
 * costs, the device and its technician, and a price change waiting on the counter. A plain list row
 * truncated all of that into one line.
 */
const TicketRow = memo(function TicketRow({
  row,
  selected,
  showCancel,
  showTechnician,
  nobodys,
  viewStatus,
  overdue: late,
  syncStatuses,
  approvalWaiting,
  tick,
  onTick,
  missing,
  outside,
  reminded,
  step,
  onOpen,
  onOpenSyncStatus,
  testID,
  syncTestID,
}: TicketRowProps): React.JSX.Element {
  const device = [row.deviceBrand, row.deviceModel].filter((s) => s !== '').join(' ');
  const who = showCancel
    ? row.cancelledByName === null
      ? null
      : tn('repair.board.cancelledBy', { name: row.cancelledByName })
    : step !== null
      ? reminderStepLine(step)
      : showTechnician
        ? technicianLabel(row)
        : nobodys && row.technicianName !== null
          ? tn('repair.leaver.before', { name: row.technicianName })
          : null;
  const details = [device, who].filter((s) => s !== null && s !== '').join(' · ');
  const reason = showCancel ? outcomeText(row) : null;
  // Not yet sent is a quiet mark beside the number; a refusal keeps its chip, to open and fix.
  const syncKind = resolveSyncChip(syncStatuses);
  // A cancelled servisan costs the customer its fee, never the repair price (none before fees).
  const amount = amountOwed(row);
  const rest = rowBalance(row);
  const restText =
    rest === null
      ? null
      : tn(rest.kind === 'owed' ? 'repair.board.owed' : 'repair.board.collect', {
          amount: formatMoney(rest.amount),
        });
  const ended = endedUnrepaired(row);
  const bookedFor = bookedHour(row);
  const booked =
    bookedFor === null ? null : tn('repair.booking.queue', { time: formatTime(bookedFor) });
  const feeChanged =
    showCancel &&
    row.cancelFee !== null &&
    row.cancelStandardFee !== null &&
    row.cancelFee !== row.cancelStandardFee;
  // The label replaces what a screen reader would read from the row, so it says everything shown.
  const label = [
    row.ticketNumber,
    statusLabel(ticketStatus(row)),
    ended === null ? '' : statusLabel(ended),
    row.customerName,
    formatMoney(amount),
    restText ?? '',
    details,
    reason ?? '',
    feeChanged ? tn('repair.board.feeChanged') : '',
    row.cancelledAt !== null && showCancel ? formatDayTime(row.cancelledAt) : '',
    customerWaits(row) ? tn('repair.board.waiting') : '',
    booked ?? '',
    row.pendingProposals > 0 ? tn('repair.board.priceChangeWaiting') : '',
    approvalWaiting ? tn('repair.board.approvalWaiting') : '',
    missing ? tn('repair.board.missing') : '',
    outside ?? '',
    row.failedMessage === null ? '' : tn('repair.messages.untold'),
    late === null ? '' : tn(OVERDUE_KEY[late.kind], { days: late.days }),
    reminded === null ? '' : tn('repair.board.reminded', { count: reminded }),
    syncKind === 'pending' ? t('sync.chip.pending') : '',
  ]
    .filter((s) => s !== '')
    .join(', ');
  // While rows are ticked, a tap ticks; otherwise it opens, and a long press starts ticking.
  return (
    <CoachedPressable
      testID={testID}
      accessibilityLabel={label}
      {...tickPressProps(
        tick,
        row.ticketNumber,
        () => onTick(row.id),
        () => onOpen(row.id),
        selected,
      )}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: pressed
            ? color.surfaceAlt
            : selected || tick === 'on'
              ? color.infoBg
              : color.surface,
        },
      ]}
    >
      <FreshGlow id={row.id} testID={`${testID}.fresh`} />
      <TickMark tick={tick} testID={`${testID}.tick`} />
      <View style={styles.rowBody}>
        <View style={[repairStyles.row, styles.nameRow]}>
          <Text style={[styles.customer, repairStyles.rowText]} testID={`${testID}.customer`}>
            {row.customerName}
          </Text>
          <Amount value={amount} testID={`${testID}.amount`} />
        </View>
        {/* The number sits under the amount, so chips below never push it onto a line of its own. */}
        <View style={styles.detailsRow}>
          {/* The phone, then the person on a line of their own on every row, marked by an icon. */}
          <View style={styles.facts}>
            {/* The model may wrap between words ("Xiaomi Redmi / Note 12") but never inside a
                model number: kept whole, a long model ran under the number at 360 dp. */}
            {device === '' ? null : (
              <Text style={[styles.details, styles.device]}>{keepNumbersWhole(device)}</Text>
            )}
            {who === null ? null : (
              <View style={styles.who}>
                <Icon
                  name={step === null ? 'staff' : 'notifications'}
                  size={size.iconChip}
                  color={color.textMuted}
                />
                <Text
                  style={[styles.details, styles.whoText]}
                  testID={step === null ? undefined : `${testID}.due`}
                >
                  {/* Alone on its line: joined whole, a name or "Belum ada teknisi" too long for
                      the line at a large font broke inside a word, with nowhere else to go. */}
                  {who}
                </Text>
              </View>
            )}
            {outside === null ? null : (
              <View style={styles.who}>
                <Icon name="shipping" size={size.iconChip} color={color.textMuted} />
                <Text style={[styles.details, styles.whoText]} testID={`${testID}.outside`}>
                  {outside}
                </Text>
              </View>
            )}
          </View>
          <View style={styles.numberRow}>
            {syncKind === 'pending' ? (
              <Icon
                name="syncOffline"
                size={size.iconChip}
                color={color.textMuted}
                testID={`${syncTestID}.pending`}
              />
            ) : null}
            <Text style={styles.number} testID={`${testID}.number`}>
              {showCancel && row.cancelledAt !== null
                ? `${formatDayTime(row.cancelledAt)} · ${row.ticketNumber}`
                : row.ticketNumber}
            </Text>
          </View>
        </View>
        {reason === null || reason === '' ? null : (
          <ValueText lines={2} style={styles.reason} testID={`${testID}.reason`}>
            {reason}
          </ValueText>
        )}
        <View style={styles.footer}>
          {ticketStatus(row) === viewStatus ? null : (
            <StatusChip status={ticketStatus(row)} testID={`${testID}.status`} />
          )}
          {ended === null ? null : <StatusChip status={ended} testID={`${testID}.ended`} />}
          {row.failedMessage === null ? null : (
            <Chip
              label={tn('repair.messages.untold')}
              icon="warning"
              tone="warning"
              testID={`${testID}.messageFailed`}
            />
          )}
          {/* The customer waits in the store: this goes before the rest. */}
          {customerWaits(row) ? (
            <Chip
              label={tn('repair.board.waiting')}
              icon="customer"
              tone="warning"
              testID={`${testID}.waiting`}
            />
          ) : null}
          {rest === null || restText === null ? null : (
            <Chip
              label={restText}
              icon="money"
              tone={rest.kind === 'owed' ? 'warning' : 'neutral'}
              testID={`${testID}.${rest.kind}`}
            />
          )}
          {booked === null ? null : (
            <Chip label={booked} icon="calendar" testID={`${testID}.booked`} />
          )}
          {feeChanged ? (
            <Chip
              label={tn('repair.board.feeChanged')}
              icon="warning"
              tone="warning"
              testID={`${testID}.feeChanged`}
            />
          ) : null}
          {row.pendingProposals > 0 ? (
            <Chip
              label={tn('repair.board.priceChangeWaiting')}
              icon="warning"
              tone="warning"
              testID={`${testID}.priceWaiting`}
            />
          ) : null}
          {approvalWaiting ? (
            <Chip
              label={tn('repair.board.approvalWaiting')}
              icon="pending"
              tone="warning"
              testID={`${testID}.approvalWaiting`}
            />
          ) : null}
          {missing ? (
            <Chip
              label={tn('repair.board.missing')}
              icon="warning"
              tone="danger"
              testID={`${testID}.missing`}
            />
          ) : null}
          {late === null ? null : (
            <Chip
              label={tn(OVERDUE_KEY[late.kind], { days: late.days })}
              icon="warning"
              tone="warning"
              testID={`${testID}.${late.kind}`}
            />
          )}
          {reminded === null ? null : (
            <Chip
              label={tn('repair.board.reminded', { count: reminded })}
              icon="notifications"
              testID={`${testID}.reminded`}
            />
          )}
          {syncKind === 'rejected' ? (
            <SyncStatusChip
              syncStatuses={syncStatuses}
              pendingLabel={t('sync.chip.pending')}
              rejectedLabel={t('sync.chip.rejected')}
              onPressRejected={onOpenSyncStatus}
              testID={syncTestID}
            />
          ) : null}
        </View>
      </View>
    </CoachedPressable>
  );
}, sameRow);

/**
 * Above the phones in the store: when the shelves were last checked and by whom, and the way to check
 * them now for whoever hands phones back.
 */
function CheckStrip({
  lastCheck,
  loaded,
  onCheck,
  testID,
}: {
  readonly lastCheck: PhoneCheckRow | null;
  readonly loaded: boolean;
  readonly onCheck: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.check}>
      <Text style={styles.checkText} testID={`${testID}.last`}>
        {loaded ? lastCheckText(lastCheck) : ''}
      </Text>
      {onCheck === undefined ? null : (
        // The action beside the fact it changes, quieter than a pill that reads as one more filter.
        <TextButton
          label={tn('repair.check.start')}
          onPress={onCheck}
          edge="end"
          testID={`${testID}.start`}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  search: { marginBottom: space.sm },
  // One line: when the check was on the left, "Cek HP" on the right. A long name wraps the text
  // beside the button, never the button under it.
  check: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginBottom: space.xs,
  },
  checkText: { ...type.bodySm, color: color.textMuted, flex: 1 },
  views: { marginBottom: space.xs },
  refused: { marginBottom: space.sm },
  row: {
    flexDirection: 'row',
    minHeight: touch.rowMin,
    // Rows run edge to edge so their pressed state spans the screen (the list's dividers too), while their text
    // lines up with the search field above.
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
  },
  rowBody: { flex: 1 },
  // The amount stands on the name's first line when a long name wraps.
  nameRow: { alignItems: 'baseline' },
  customer: { ...type.name, color: color.text },
  details: { ...type.bodySm, color: color.textMuted },
  reason: { ...type.bodySm, color: color.text, marginTop: space.xs },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    flexWrap: 'wrap',
    marginTop: space.sm,
  },
  detailsRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  facts: { flex: 1 },
  who: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  device: { flexShrink: 1 },
  whoText: { flexShrink: 1 },
  numberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginLeft: 'auto',
    flexShrink: 0,
  },
  number: { ...type.caption, color: color.textMuted },
});
