/**
 * RepairBoard — the store's repairs, search first. Typing searches every ticket with the fuzzy index
 * (name with Indonesian spelling tolerance, any phone format, ticket number, IMEI, model); with no
 * text the board shows one view of the queue. Technicians open on their own queue, everyone else on
 * all active repairs. A denied read is the Unauthorized state, never an empty board (FR-1036).
 */
import { formatDateTime, formatMoney, t, translateErrorCode } from '@bolusi/i18n';
import {
  Amount,
  AppShell,
  Banner,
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
  SearchField,
  SegmentedControl,
  space,
  size,
  SyncStatusChip,
  Text,
  touch,
  type,
  ValueText,
} from '@bolusi/ui';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { TicketSummaryRow } from '../queries.js';
import {
  refusedMessage,
  statusesFor,
  useSettledValue,
  useTick,
  type BulkRefusal,
  type BulkRow,
  type EntitySyncStatuses,
} from '../../screen-kit/index.js';

import { tn } from '../i18n.js';
import {
  BOARD_EMPTY_KEY,
  boardFilter,
  amountOwed,
  assignsInBulk,
  boardSort,
  boardViewLabel,
  boardViews,
  countsPickup,
  defaultBoardView,
  repairAbilities,
  ticketStatus,
  UNCOLLECTED_REFRESH_MS,
  flagsUncollected,
  pointsToPickup,
  uncollectedBefore,
  uncollectedDays,
  type BoardView,
} from '../flows.js';
import { statusLabel } from '../labels.js';
import { StatusChip, repairStyles } from './parts.js';
import { readApprovals, useRepairQuery, useRepairRuntime } from '../runtime.js';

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
  /**
   * Ticking servisan (a long press) to give them to one technician together. Held by the screen
   * above, so the ticks outlive the step that gives them. Left out, the board ticks nothing.
   */
  readonly bulk?: BoardBulk | undefined;
  readonly testID?: string | undefined;
}

export interface BoardBulk {
  readonly ticked: ReadonlySet<string>;
  readonly onTickedChange: (ids: ReadonlySet<string>) => void;
  /** Opens the step that gives the ticked servisan (only those still listed) to a technician. */
  readonly onAssign: (tickets: readonly BulkRow[]) => void;
  /** The ones the last bulk step could not change, and why. */
  readonly refused: readonly BulkRefusal[];
  readonly onClearRefused: () => void;
}

interface LoadedBoard {
  readonly rows: readonly TicketSummaryRow[];
  readonly statuses: EntitySyncStatuses;
  readonly hasMore: boolean;
  /** The store's not-collected limit in days, and the time the board was read against it. */
  readonly uncollectedLimit: number;
  readonly readAt: number;
  /** Servisan with a waiting request this user sees (asked, or theirs to answer in Perlu dicek). */
  readonly approvalWaiting: ReadonlySet<string>;
  /** Phones waiting for pickup, for the tab and an empty active queue; null when not counted. */
  readonly pickup: number | null;
}

export function RepairBoard({
  syncChip,
  avatar,
  now,
  onOpenTicket,
  onNewIntake,
  waitingDraft = null,
  onOpenSyncStatus,
  selectedTicketId = null,
  view: heldView,
  onViewChange,
  bulk,
  testID = 'repair.board',
}: RepairBoardProps): React.JSX.Element {
  const runtime = useRepairRuntime();
  const can = useMemo(() => repairAbilities(runtime.hasPermission), [runtime]);
  // A kept view this user may not see (a colleague took the phone over) is not offered.
  const kept =
    heldView !== null && heldView !== undefined && boardViews(can).includes(heldView)
      ? heldView
      : null;
  const [ownView, setOwnView] = useState<BoardView>(() => kept ?? defaultBoardView(can));
  const view = kept ?? ownView;
  const setView = useCallback(
    (next: BoardView) => {
      setOwnView(next);
      onViewChange?.(next);
    },
    [onViewChange],
  );
  const [text, setText] = useState('');
  const [pages, setPages] = useState(1);
  const [reloadNonce, setReloadNonce] = useState(0);
  // Search once the user pauses, not on every key; clearing the box shows the queue at once.
  const typed = text.trim();
  const settledText = useSettledValue(typed);
  const searchText = typed === '' ? '' : settledText;
  const searching = searchText !== '';
  // Re-read now and then, so a phone passes into "not collected" on a board nobody touches.
  const hour = useTick(UNCOLLECTED_REFRESH_MS);

  const query = useRepairQuery<LoadedBoard>(
    async (rt) => {
      let rows: TicketSummaryRow[] = [];
      let hasMore = false;
      const uncollectedLimit = (await rt.query('uncollectedDays', {})).rows[0]!.days;
      const readAt = now();
      const requests = await readApprovals(rt);
      const approvalWaiting = new Set(requests.map((row) => row.targetId));
      if (searching) {
        rows = [
          ...(await rt.query('searchTickets', { text: searchText, limit: SEARCH_LIMIT })).rows,
        ];
      } else {
        // Every page the user has scrolled to, re-read on each refresh so the live board stays whole.
        let cursor: string | null = null;
        for (let n = 0; n < pages; n += 1) {
          const page: {
            readonly rows: readonly TicketSummaryRow[];
            readonly nextCursor: string | null;
          } = await rt.query('listTickets', {
            filter: boardFilter(view, rt.userId, uncollectedBefore(uncollectedLimit, readAt)),
            sort: boardSort(view),
            limit: PAGE,
            ...(cursor === null ? {} : { cursor }),
          });
          rows = [...rows, ...page.rows];
          cursor = page.nextCursor;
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
      return {
        rows,
        statuses,
        hasMore,
        uncollectedLimit,
        readAt,
        approvalWaiting,
        pickup,
      };
    },
    `board:${searching ? `q:${searchText}` : view}:${String(pages)}:${String(reloadNonce)}:${String(hour)}`,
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
            retryLabel: t('core.action.retry'),
            onRetry: () => setReloadNonce((current) => current + 1),
          },
        };
      case 'ready': {
        if (query.data.rows.length > 0) return { kind: 'ready', items: query.data.rows };
        const { pickup } = query.data;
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
              : !searching && view === 'active'
                ? { hint: tn('repair.board.emptyHint') }
                : {}),
          },
        };
      }
    }
  }, [query, searching, view, onOpenSyncStatus]);

  const loaded = query.status === 'ready' ? query.data : null;
  const statuses = loaded?.statuses;

  // Ticks only in the lists of work still in the store, and dropped when another list shows, so
  // nothing off screen is ever acted on. Only a change of list clears them: coming back to the
  // board after the bulk step keeps what it could not change.
  const ticking = bulk !== undefined && assignsInBulk(can, view, searching);
  const scope = searching ? `q:${searchText}` : view;
  const shownScope = useRef(scope);
  const bulkRef = useRef(bulk);
  bulkRef.current = bulk;
  useEffect(() => {
    if (shownScope.current === scope) return;
    shownScope.current = scope;
    bulkRef.current?.onTickedChange(new Set());
    bulkRef.current?.onClearRefused();
  }, [scope]);
  const tickedRows =
    ticking && loaded !== null
      ? loaded.rows
          .filter((row) => bulk.ticked.has(row.id))
          .map((row) => ({ id: row.id, name: row.ticketNumber }))
      : [];
  const selecting = tickedRows.length > 0;
  const toggleTick = useCallback((id: string) => {
    const current = bulkRef.current;
    if (current === undefined) return;
    const next = new Set(current.ticked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    current.onTickedChange(next);
  }, []);
  const approvalWaiting = loaded?.approvalWaiting;
  const showCancel = !searching && view === 'cancelled';
  // The counter and owners call the customer about a phone left too long; technicians need not.
  const flagUncollected = flagsUncollected(can);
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
        waitedDays={
          flagUncollected && loaded !== null
            ? uncollectedDays(row, loaded.uncollectedLimit, loaded.readAt)
            : null
        }
        syncStatuses={statusesFor(statuses ?? {}, row.id)}
        approvalWaiting={approvalWaiting?.has(row.id) === true}
        tick={ticking ? (bulk.ticked.has(row.id) ? 'on' : selecting ? 'off' : 'offered') : null}
        onTick={toggleTick}
        onOpen={openTicket}
        onOpenSyncStatus={openSyncStatus}
        testID={`${testID}.row.${row.id}`}
        syncTestID={`${testID}.sync.${row.id}`}
      />
    ),
    [
      selectedTicketId,
      showCancel,
      flagUncollected,
      loaded,
      statuses,
      approvalWaiting,
      ticking,
      bulk?.ticked,
      selecting,
      toggleTick,
      openTicket,
      openSyncStatus,
      testID,
    ],
  );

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
            onClear={() => bulk.onTickedChange(new Set())}
            testID={`${testID}.bulk`}
          >
            <Button
              label={tn('repair.action.assign')}
              onPress={() => bulk.onAssign(tickedRows)}
              testID={`${testID}.bulk.assign`}
            />
          </BulkBar>
        ) : can.intake ? (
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
        ) : undefined
      }
      testID={testID}
    >
      <View style={styles.search}>
        <SearchField
          placeholder={tn('repair.board.searchHint')}
          accessibilityLabel={t('core.action.search')}
          clearLabel={tn('repair.board.clearSearch')}
          value={text}
          onChangeText={setText}
          testID={`${testID}.search`}
        />
      </View>
      {searching ? null : (
        <View style={styles.views}>
          <SegmentedControl
            options={boardViews(can).map((value) => {
              const label = boardViewLabel(value, {
                pickup: loaded?.pickup ?? null,
              });
              return { value, label: tn(label.key, { count: label.count }) };
            })}
            value={view}
            // One compact row that scrolls sideways and runs to the screen edges: the cut-off pill
            // at the edge shows there are more queues, and the list keeps the screen.
            size="compact"
            bleed
            onChange={(next) => {
              setView(next);
              setPages(1);
            }}
            testID={`${testID}.views`}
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
        key={searching ? `q:${searchText}` : view}
        state={listState}
        keyExtractor={(row) => row.id}
        onEndReached={
          !searching && loaded?.hasMore === true
            ? () => setPages((current) => current + 1)
            : undefined
        }
        renderRow={renderRow}
        edgeToEdge
        testID={`${testID}.items`}
      />
    </AppShell>
  );
}

/** The space beside the board on a tablet before a ticket is picked. */
export function NoTicketOpen(): React.JSX.Element {
  return <EmptyState title={tn('repair.board.pickTicket')} testID="repair.board.noTicketOpen" />;
}

interface TicketRowProps {
  readonly row: TicketSummaryRow;
  /** The ticket open beside the board on a tablet. */
  readonly selected: boolean;
  /** The owners' cancelled view: who cancelled, why, and a fee that differs from the store's. */
  readonly showCancel: boolean;
  /** Days a finished phone has waited past the store's limit; null when it is not flagged. */
  readonly waitedDays: number | null;
  readonly syncStatuses: readonly OperationSyncStatus[];
  /** A request on it waits on an owner's answer (one this user asked, or may give). */
  readonly approvalWaiting: boolean;
  /**
   * Ticking for a bulk step: `on` ticked; `off` not, while others are (a tap ticks it); `offered`
   * none ticked yet (a long press starts); null when this list ticks nothing.
   */
  readonly tick: 'on' | 'off' | 'offered' | null;
  readonly onTick: (ticketId: string) => void;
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
    prev.waitedDays === next.waitedDays &&
    prev.approvalWaiting === next.approvalWaiting &&
    prev.tick === next.tick &&
    prev.onTick === next.onTick &&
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
  waitedDays,
  syncStatuses,
  approvalWaiting,
  tick,
  onTick,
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
    : (row.technicianName ?? tn('repair.ticket.unassigned'));
  const details = [device, who].filter((s) => s !== null && s !== '').join(' · ');
  const reason = showCancel ? row.outcomeNote : null;
  // A cancelled servisan costs the customer its fee, never the repair price (none before fees).
  const amount = amountOwed(row);
  const feeChanged =
    showCancel &&
    row.cancelFee !== null &&
    row.cancelStandardFee !== null &&
    row.cancelFee !== row.cancelStandardFee;
  // The label replaces what a screen reader would read from the row, so it says everything shown.
  const label = [
    row.ticketNumber,
    statusLabel(ticketStatus(row)),
    row.customerName,
    formatMoney(amount),
    details,
    reason ?? '',
    feeChanged ? tn('repair.board.feeChanged') : '',
    row.cancelledAt !== null && showCancel ? formatDateTime(row.cancelledAt) : '',
    row.pendingProposals > 0 ? tn('repair.board.priceChangeWaiting') : '',
    approvalWaiting ? tn('repair.board.approvalWaiting') : '',
    waitedDays === null ? '' : tn('repair.board.waited', { days: waitedDays }),
  ]
    .filter((s) => s !== '')
    .join(', ');
  // While rows are ticked, a tap ticks; otherwise it opens, and a long press starts ticking.
  const choosing = tick === 'on' || tick === 'off';
  return (
    <Pressable
      testID={testID}
      accessibilityRole={choosing ? 'checkbox' : 'button'}
      accessibilityLabel={label}
      accessibilityState={choosing ? { checked: tick === 'on' } : { selected }}
      accessibilityActions={
        tick === 'offered'
          ? [{ name: 'longpress', label: t('core.bulk.checkRow', { name: row.ticketNumber }) }]
          : undefined
      }
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'longpress') onTick(row.id);
      }}
      onPress={() => (choosing ? onTick(row.id) : onOpen(row.id))}
      onLongPress={tick === null ? undefined : () => onTick(row.id)}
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
      {choosing ? (
        <View style={styles.tick} testID={`${testID}.tick`}>
          <Icon
            name={tick === 'on' ? 'ticked' : 'tickable'}
            size={size.iconInline}
            color={tick === 'on' ? color.primary : color.textMuted}
          />
        </View>
      ) : null}
      <View style={styles.rowBody}>
        <View style={repairStyles.row}>
          <Text style={[styles.customer, repairStyles.rowText]} testID={`${testID}.customer`}>
            {row.customerName}
          </Text>
          <Amount value={amount} testID={`${testID}.amount`} />
        </View>
        <Text style={styles.details}>{details}</Text>
        {reason === null || reason === '' ? null : (
          <ValueText lines={2} style={styles.reason} testID={`${testID}.reason`}>
            {reason}
          </ValueText>
        )}
        <View style={styles.footer}>
          <StatusChip status={ticketStatus(row)} testID={`${testID}.status`} />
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
          {waitedDays === null ? null : (
            <Chip
              label={tn('repair.board.waited', { days: waitedDays })}
              icon="warning"
              tone="warning"
              testID={`${testID}.uncollected`}
            />
          )}
          <SyncStatusChip
            syncStatuses={syncStatuses}
            pendingLabel={t('sync.chip.pending')}
            rejectedLabel={t('sync.chip.rejected')}
            onPressRejected={onOpenSyncStatus}
            testID={syncTestID}
          />
          <Text style={styles.number}>
            {showCancel && row.cancelledAt !== null
              ? `${formatDateTime(row.cancelledAt)} · ${row.ticketNumber}`
              : row.ticketNumber}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}, sameRow);

const styles = StyleSheet.create({
  search: { marginBottom: space.sm },
  views: { marginBottom: space.xs },
  refused: { marginBottom: space.sm },
  tick: { justifyContent: 'center', paddingRight: space.md },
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
  customer: { ...type.bodyBold, color: color.text },
  details: { ...type.bodySm, color: color.textMuted },
  reason: { ...type.bodySm, color: color.text, marginTop: space.xs },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    flexWrap: 'wrap',
    marginTop: space.sm,
  },
  number: { ...type.caption, color: color.textMuted, marginLeft: 'auto' },
});
