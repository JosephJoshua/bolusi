// "Janji" on the counter PC: the customers who will come, in the shared table, the next one first.
// A row takes the customer in on their day, answers one who asked on the store's page, or opens the
// WhatsApp message a booking is due; one picked opens beside the table, to answer, change, remind or
// cancel. "Janji baru" asks when, who and which phone in one dialog; "Link janji" is the page
// customers ask on. The rules live in `bookings-view`; this only draws them.
import type { StoreHours } from '@bolusi/schemas';
import { formatPhone, formatTime, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  type ColumnDef,
  ConfirmDialog,
  type Crumb,
  Dialog,
  Fact,
  FactGrid,
  IconButton,
  Menu,
  OverflowText,
  PageHeader,
  QrCode,
  SearchField,
  Segmented,
  LIST_PANE,
  listPaneGrid,
  StatePanel,
  Tabs,
} from '@bolusi/ui-web';
import {
  CalendarClock,
  CalendarPlus,
  Check,
  Clock,
  Copy,
  Ellipsis,
  LogIn,
  MessageCircle,
  Pencil,
  Share2,
  Trash2,
  TriangleAlert,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { DayField } from '../../screen-kit/desktop/day-field.js';
import { openLink } from '../../screen-kit/desktop/open-link.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import { InventoryRuntimeProvider } from '../../inventory/runtime.js';
import { useDoneNote, useToastScope } from '../../screen-kit/index.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import { changeView, tableView, useTableView, viewRows } from '../../screen-kit/table-view.js';
import {
  BOOKING_ROWS,
  bookingDayLabel,
  bookingFilterLabel,
  bookingFlag,
  bookingLog,
  bookingMoveLabel,
  bookingPartFlag,
  bookingStepLabel,
  owesMovedNews,
  bookingTime,
  bookingCancelAsk,
  proposeHint,
  useBookingForm,
  useBookingView,
  useBookings,
  useProposeTime,
  type BookingFilter,
  type BookingFlag,
  type BookingHour,
  type BookingMove,
  type BookingTimePick,
  type ListedBooking,
} from '../bookings-view.js';
import { bookingLinkShown, useBookingLinkForm } from '../booking-link-form.js';
import { INTAKE_PROBLEM_KEY, type IntakeDraft, type IntakeProblem } from '../flows.js';
import { CopyablePhone } from './parts.js';
import { tn } from '../i18n.js';
import { useRepairRuntime } from '../runtime.js';
import { ConditionFields, CustomerFields, DeviceFields } from './Intake.js';
import { AwaitedPartSearch } from './steps.js';
import { PaneActions } from '../../screen-kit/desktop/pane-actions.js';

const testId = 'repair.desk.bookings';
const SORTABLE = ['time'] as const;
/** The columns left beside an open booking. */
const BRIEF = new Set(['time', 'customer']);

export interface BookingsPageProps {
  readonly trail: readonly Crumb[];
  readonly now: () => number;
  /** The booking open at first (its notification, its customer's page). */
  readonly bookingId?: string | undefined;
  /** "Terima HP": the intake filled in from the booking. Absent on a store visit. */
  readonly onArrive?: ((draft: IntakeDraft) => void) | undefined;
  /** The servisan a booking became. */
  readonly onOpenTicket: (ticketId: string) => void;
}

/** The order a filter opens in: the next to come first, or the latest first once past. */
const sortOf = (filter: BookingFilter) =>
  ({ column: 'time', descending: filter === 'missed' || filter === 'done' }) as const;

export function BookingsPage({
  trail,
  now,
  bookingId,
  onArrive,
  onOpenTicket,
}: BookingsPageProps): React.JSX.Element {
  const bookings = useBookings(now, bookingId);
  const { filter, canBook } = bookings;
  const [selected, setSelected] = useState<string | null>(bookingId ?? null);
  /** The booking just moved and its new hour, until its customer is told. */
  const [moved, setMoved] = useState<{ readonly id: string; readonly at: number } | null>(null);
  const movedTo = (id: string | null): number | null => (moved?.id === id ? moved.at : null);
  const [form, setForm] = useState<{ readonly booking: ListedBooking | null } | null>(null);
  const [proposing, setProposing] = useState<ListedBooking | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  useToastScope(selected);
  const [view, setView] = useTableView('repair.bookings', () => tableView({}), {
    sortable: SORTABLE,
  });
  const synonyms = useShopSynonyms();
  const sorted = view.sort === null ? { ...view, sort: sortOf(filter) } : view;
  const shown = viewRows(bookings.inFilter, sorted, BOOKING_ROWS, synonyms);
  const act = (row: ListedBooking): void => {
    if (owesMovedNews(row, movedTo(row.id))) {
      void bookings.tellMoved(row, openLink).then((opened) => {
        if (opened === true) setMoved(null);
      });
    } else if (row.next === 'arrive') onArrive?.(bookings.intake(row));
    else if (row.next === 'propose') setProposing(row);
    else if (row.next === 'change') setForm({ booking: row });
    else if (row.next === 'confirm') void bookings.confirm(row, openLink);
    else void bookings.remind(row, openLink);
  };
  const columns: ColumnDef<ListedBooking, unknown>[] = [
    {
      id: 'time',
      accessorFn: (row) => row.at,
      header: tn('repair.booking.col.time'),
      meta: { track: '120px' },
      cell: ({ row: { original } }) => (
        <span className="flex flex-col">
          <span className="tabular text-body font-semibold text-text">
            {formatTime(original.at)}
          </span>
          <span className="text-small text-text-muted">{bookingDayLabel(original.at, now())}</span>
        </span>
      ),
    },
    {
      id: 'customer',
      header: tn('repair.booking.col.customer'),
      enableSorting: false,
      meta: { track: 'minmax(170px, 1.2fr)' },
      cell: ({ row: { original } }) => (
        <span className="flex min-w-0 flex-col">
          <span className="text-body font-semibold text-text">{original.customerName}</span>
          <span className="tabular text-small text-text-muted">
            {original.customerPhone === null
              ? tn('repair.booking.noPhone')
              : formatPhone(original.customerPhone)}
          </span>
        </span>
      ),
    },
    {
      id: 'work',
      header: tn('repair.booking.col.work'),
      enableSorting: false,
      meta: { track: 'minmax(150px, 2fr)' },
      cell: ({ row: { original } }) => (
        <span className="flex min-w-0 flex-col">
          <span className="text-balance text-body text-text">{original.device}</span>
          <OverflowText text={original.work} className="text-small text-text-muted" />
        </span>
      ),
    },
    {
      id: 'status',
      header: tn('repair.booking.col.status'),
      enableSorting: false,
      meta: { track: '170px' },
      cell: ({ row: { original } }) => (
        <span className="flex flex-col items-start gap-1">
          <BookingFlagChip flag={bookingFlag(original)} />
          <BookingFlagChip flag={bookingPartFlag(original, 'row')} />
        </span>
      ),
    },
    ...(canBook && filter !== 'done'
      ? [
          {
            id: 'act',
            header: '',
            enableSorting: false,
            meta: { track: '136px', align: 'end' as const, fold: 1 },
            cell: ({ row: { original } }: { row: { original: ListedBooking } }) => {
              const step = owesMovedNews(original, movedTo(original.id))
                ? 'tellMoved'
                : original.next;
              if (step === null || (step === 'arrive' && onArrive === undefined)) return null;
              const label =
                step === 'tellMoved'
                  ? bookingMoveLabel(step, original)
                  : bookingStepLabel(original);
              return (
                <Button
                  size="sm"
                  icon={MOVE_ICON[step]}
                  label={label}
                  aria-label={`${label}: ${original.customerName}`}
                  disabled={bookings.runner.busy}
                  onClick={(event) => {
                    event.stopPropagation();
                    act(original);
                  }}
                  data-testid={`${testId}.act.${original.id}`}
                />
              );
            },
          },
        ]
      : []),
  ];
  const status = bookings.query.status;
  return (
    <div className="relative flex min-h-0 flex-1" data-testid={testId}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <PageHeader
          title={tn('repair.booking.section')}
          trail={trail}
          trailLabel={t('core.nav.trail')}
          actions={
            canBook ? (
              <>
                <Button
                  label={tn('repair.booking.link.title')}
                  icon={Share2}
                  onClick={() => setLinkOpen(true)}
                  data-testid={`${testId}.openLink`}
                />
                <Button
                  label={tn('repair.booking.new')}
                  icon={CalendarPlus}
                  // One filled button on screen: with a booking open, its own next step leads.
                  variant={selected === null ? 'primary' : 'secondary'}
                  onClick={() => setForm({ booking: null })}
                  data-testid={`${testId}.new`}
                />
              </>
            ) : undefined
          }
        >
          <SearchField
            value={view.text}
            onChange={(text) => setView(changeView(view, { text }))}
            placeholder={tn('repair.booking.search')}
            label={t('core.action.search')}
            clearLabel={t('core.table.clearSearch')}
            shortcut="/"
            className="w-full max-w-[360px]"
            testId={`${testId}.search`}
          />
        </PageHeader>
        <ActionError errorCode={bookings.runner.errorCode} onDismiss={bookings.runner.clearError} />
        <div className="flex min-h-0 flex-1 flex-col @container">
          <div className={listPaneGrid(selected !== null)}>
            <div className="flex min-h-0 min-w-0 flex-col">
              <TableFrame
                view={sorted}
                onViewChange={setView}
                rows={shown.rows}
                total={status === 'ready' ? shown.total : null}
                loading={status === 'loading'}
                columns={
                  selected === null
                    ? columns
                    : columns.filter((column) => BRIEF.has(column.id ?? ''))
                }
                lockedColumns={['time', 'customer', 'act']}
                lead={
                  <Tabs
                    label={tn('repair.booking.title')}
                    items={bookings.filters.map((value) => ({
                      value,
                      label: bookingFilterLabel(value),
                      count: value === 'done' ? undefined : bookings.counts[value],
                    }))}
                    value={filter}
                    onChange={(next) => {
                      setSelected(null);
                      bookings.setFilter(next);
                      setView(changeView({ ...view, sort: null }, {}));
                    }}
                    testId={`${testId}.filter`}
                  />
                }
                getRowId={(row) => row.id}
                filtered={false}
                download={null}
                onResetFilters={() => setView(changeView(view, { text: '' }))}
                selectedId={selected}
                onSelect={(row) => setSelected(row.id)}
                activateOnClick
                onActivate={(row) => setSelected(row.id)}
                empty={
                  <StatePanel
                    icon={CalendarClock}
                    title={
                      status === 'ready' &&
                      bookings.query.data.length === 0 &&
                      filter === 'upcoming'
                        ? tn('repair.booking.none')
                        : view.text.trim() === ''
                          ? tn(`repair.booking.noneIn.${filter}`)
                          : tn('repair.booking.noMatches')
                    }
                    hint={
                      status === 'ready' &&
                      bookings.query.data.length === 0 &&
                      filter === 'upcoming' &&
                      canBook
                        ? tn('repair.booking.noneHint')
                        : undefined
                    }
                    testId={`${testId}.empty`}
                  />
                }
                problem={
                  bookings.query.status === 'unauthorized' || bookings.query.status === 'error' ? (
                    <QueryPanel query={bookings.query} onRetry={bookings.retry}>
                      {() => null}
                    </QueryPanel>
                  ) : undefined
                }
                label={tn('repair.booking.title')}
                testId={`${testId}.table`}
              />
            </div>
            {selected === null ? null : (
              <BookingPane
                key={selected}
                bookingId={selected}
                movedTo={movedTo(selected)}
                onMovedTold={() => setMoved(null)}
                now={now}
                onArrive={onArrive}
                onOpenTicket={onOpenTicket}
                onChange={(booking) => setForm({ booking })}
                onPropose={setProposing}
                onClose={() => setSelected(null)}
              />
            )}
          </div>
        </div>
      </div>
      {linkOpen ? <BookingLinkDialog onClose={() => setLinkOpen(false)} /> : null}
      {proposing === null ? null : (
        <ProposeDialog
          booking={proposing}
          now={now}
          hours={bookings.hours}
          onClose={() => setProposing(null)}
        />
      )}
      {form === null ? null : (
        <BookingFormDialog
          booking={form.booking}
          now={now}
          hours={bookings.hours}
          onSaved={(bookingId, to) => {
            setMoved(to === null ? null : { id: bookingId, at: to });
            setForm(null);
            // A new one, and a missed one booked again, are among the days ahead.
            if (form.booking?.status !== 'booked') bookings.setFilter('upcoming');
            setSelected(bookingId);
          }}
          onClose={() => setForm(null)}
        />
      )}
    </div>
  );
}

const MOVE_ICON = {
  confirm: Check,
  propose: CalendarClock,
  arrive: LogIn,
  remind: MessageCircle,
  rebook: CalendarPlus,
  change: Pencil,
  ticket: Wrench,
  resend: MessageCircle,
  tellMoved: MessageCircle,
} as const;

const FLAG_ICON = { clock: Clock, check: Check, close: X, warning: TriangleAlert } as const;

export function BookingFlagChip({
  flag,
}: {
  readonly flag: BookingFlag | null;
}): React.JSX.Element | null {
  return flag === null ? null : (
    <Chip label={flag.text} icon={FLAG_ICON[flag.icon]} tone={flag.tone} />
  );
}

/** The picked booking: when, who, which phone and why, and what may still be done with it. */
function BookingPane({
  bookingId,
  movedTo,
  onMovedTold,
  now,
  onArrive,
  onOpenTicket,
  onChange,
  onPropose,
  onClose,
}: {
  readonly bookingId: string;
  readonly movedTo: number | null;
  readonly onMovedTold: () => void;
  readonly now: () => number;
  readonly onArrive: ((draft: IntakeDraft) => void) | undefined;
  readonly onOpenTicket: (ticketId: string) => void;
  readonly onChange: (booking: ListedBooking) => void;
  readonly onPropose: (booking: ListedBooking) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const view = useBookingView(bookingId, now, onArrive !== undefined, movedTo);
  const { booking, moves } = view;
  const [cancelling, setCancelling] = useState(false);
  const [picking, setPicking] = useState(false);
  const { inventory } = useRepairRuntime();
  const pane = `${testId}.booking`;
  const perform = (move: BookingMove, row: ListedBooking): void => {
    switch (move) {
      case 'arrive': {
        const draft = view.intake();
        if (draft !== null) onArrive?.(draft);
        return;
      }
      case 'rebook':
      case 'change':
        onChange(row);
        return;
      case 'ticket':
        if (row.ticketId !== null) onOpenTicket(row.ticketId);
        return;
      case 'propose':
        onPropose(row);
        return;
      case 'confirm':
        void view.confirm(row, openLink);
        return;
      case 'tellMoved':
        void view.tellMoved(row, openLink).then((opened) => {
          if (opened === true) onMovedTold();
        });
        return;
      case 'remind':
      case 'resend':
        void view[move](row, openLink);
    }
  };
  const flag = booking === null ? null : bookingFlag(booking);
  const asked = booking?.status === 'requested';
  const cancelAsk = booking === null ? null : bookingCancelAsk(booking, now());
  const cancelLabel = cancelAsk?.confirm ?? '';
  return (
    <aside className={LIST_PANE} data-testid={pane}>
      <div className="flex items-start gap-2 px-6 pb-3 pt-[17px]">
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-semibold text-text" data-testid={`${pane}.when`}>
            {booking === null ? tn('repair.booking.title') : bookingTime(booking.at, now())}
          </h2>
          {booking === null ? null : (
            <>
              <p className="text-body font-semibold text-text">{booking.customerName}</p>
              {booking.customerPhone === null ? (
                <p className="text-body text-text-muted">{tn('repair.booking.noPhone')}</p>
              ) : (
                <CopyablePhone phone={booking.customerPhone} testId={`${pane}.phone`} />
              )}
            </>
          )}
        </div>
        {booking === null || (moves.others.length === 0 && !view.canCancel) ? null : (
          <Menu
            trigger={
              <Button
                size="sm"
                icon={Ellipsis}
                label={tn('repair.action.more')}
                disabled={view.runner.busy}
                data-testid={`${pane}.more`}
              />
            }
            items={[
              ...moves.others.map((move) => ({
                key: move,
                label: bookingMoveLabel(move, booking),
                icon: MOVE_ICON[move],
                onSelect: () => perform(move, booking),
              })),
              ...(booking.part !== null && view.part.canSet
                ? [
                    {
                      key: 'removePart',
                      label: tn('repair.booking.part.remove'),
                      icon: Trash2,
                      onSelect: () => view.part.set(null),
                    },
                  ]
                : []),
              ...(view.canCancel
                ? [
                    {
                      key: 'cancel',
                      label: cancelLabel,
                      icon: X,
                      tone: 'danger' as const,
                      separated: moves.others.length > 0,
                      onSelect: () => setCancelling(true),
                    },
                  ]
                : []),
            ]}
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
          {(row) => (
            <>
              <ActionError errorCode={view.runner.errorCode} onDismiss={view.runner.clearError} />
              {flag === null ? null : (
                <div className="flex">
                  <BookingFlagChip flag={flag} />
                </div>
              )}
              <PaneActions>
                {moves.lead === null ? null : (
                  <Button
                    label={bookingMoveLabel(moves.lead.move, row)}
                    icon={MOVE_ICON[moves.lead.move]}
                    variant={moves.lead.next ? 'primary' : 'secondary'}
                    disabled={view.runner.busy}
                    onClick={() => perform(moves.lead!.move, row)}
                    data-testid={`${pane}.${moves.lead.move}`}
                  />
                )}
                {moves.beside === null ? null : (
                  <Button
                    label={bookingMoveLabel(moves.beside, row)}
                    icon={MOVE_ICON[moves.beside]}
                    variant="secondary"
                    disabled={view.runner.busy}
                    onClick={() => perform('propose', row)}
                    data-testid={`${pane}.${moves.beside}`}
                  />
                )}
              </PaneActions>
              <FactGrid>
                <Fact label={tn('repair.booking.device')} value={row.device} wide />
                <Fact label={tn('repair.booking.problem')} value={row.problem} wide />
                {row.repairTypes.length === 0 ? null : (
                  <Fact label={tn('repair.booking.repairs')} value={row.work} wide />
                )}
                {row.part === null && !view.part.canSet ? null : (
                  <Fact
                    label={tn('repair.booking.part.title')}
                    value={row.part?.name ?? tn('repair.booking.part.none')}
                    wide
                    action={
                      !view.part.canSet ? null : (
                        <Button
                          variant="text"
                          size="sm"
                          className="-my-1"
                          label={
                            row.part === null
                              ? tn('repair.booking.part.pick')
                              : t('core.action.change')
                          }
                          onClick={() => setPicking(true)}
                          data-testid={`${pane}.part.pick`}
                        />
                      )
                    }
                    testId={`${pane}.part`}
                  />
                )}
              </FactGrid>
              {row.partStanding === null ? null : (
                <div className="-mt-2 flex flex-col items-start gap-2">
                  <BookingFlagChip flag={bookingPartFlag(row, 'page')} />
                  {view.part.hint === null ? null : (
                    <p className="text-small text-text-muted">{view.part.hint}</p>
                  )}
                  {view.part.ask === null ? null : (
                    <Button
                      label={view.part.ask.label}
                      variant="secondary"
                      disabled={view.runner.busy}
                      onClick={view.part.ask.run}
                      data-testid={`${pane}.part.ask`}
                    />
                  )}
                </div>
              )}
              {picking && inventory !== undefined ? (
                <InventoryRuntimeProvider runtime={inventory}>
                  <BookingPartDialog
                    booking={row}
                    onPick={(part) => {
                      view.part.set(part);
                      setPicking(false);
                    }}
                    onClose={() => setPicking(false)}
                  />
                </InventoryRuntimeProvider>
              ) : null}
              <ul className="flex flex-col text-small text-text-muted" data-testid={`${pane}.log`}>
                {bookingLog(row, now()).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <ConfirmDialog
                open={cancelling}
                title={cancelAsk?.title ?? ''}
                message={cancelAsk?.message ?? ''}
                confirmLabel={cancelLabel}
                cancelLabel={t('core.action.back')}
                closeLabel={t('core.action.close')}
                destructive
                onConfirm={() => {
                  setCancelling(false);
                  void view.cancel(row, openLink).then((opened) => {
                    if (opened === true && !asked) onClose();
                  });
                }}
                onCancel={() => setCancelling(false)}
                testId={`${pane}.cancelConfirm`}
              />
            </>
          )}
        </QueryPanel>
      </div>
    </aside>
  );
}

/** The part its repair needs, picked from the store's spareparts. */
function BookingPartDialog({
  booking,
  onPick,
  onClose,
}: {
  readonly booking: ListedBooking;
  readonly onPick: (part: NonNullable<ListedBooking['part']>) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const id = `${testId}.booking.part`;
  useToastScope(`dialog:${id}`, { over: true });
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tn('repair.work.pickPart')}
      closeLabel={t('core.action.close')}
      testId={`${id}.dialog`}
    >
      <AwaitedPartSearch
        device={{ brand: booking.deviceBrand, model: booking.deviceModel }}
        pickedId={booking.part?.itemId ?? null}
        onPick={(part) => onPick({ itemId: part.id, name: part.name })}
        testId={`${id}.search`}
      />
    </Dialog>
  );
}

/** "Janji baru" and "Ubah janji": when they come, who they are, and which phone with what problem. */
function BookingFormDialog({
  booking,
  now,
  hours,
  onSaved,
  onClose,
}: {
  readonly booking: ListedBooking | null;
  readonly now: () => number;
  readonly hours: StoreHours;
  readonly onSaved: (bookingId: string, movedTo: number | null) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = useBookingForm(booking, now, hours, onSaved);
  const [leaving, setLeaving] = useState(false);
  const id = `${testId}.form`;
  useToastScope(`dialog:${id}`, { over: true });
  const error = (problem: IntakeProblem): string | undefined =>
    form.problem(problem) ? tn(INTAKE_PROBLEM_KEY[problem]) : undefined;
  const fields = useMemo(
    () => ({ draft: form.draft, update: form.update, options: form.options }),
    [form.draft, form.update, form.options],
  );
  // Refused: the first field to fix is brought into sight with the cursor in it.
  const body = useRef<HTMLDivElement>(null);
  const { refused } = form;
  useEffect(() => {
    if (refused === null) return;
    const part = body.current?.querySelector(`[data-part="${refused.part}"]`);
    part?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    part
      ?.querySelector<HTMLElement>('[aria-invalid="true"], [role="radiogroup"] button')
      ?.focus({ preventScroll: true });
  }, [refused]);
  const leave = (): void => (form.dirty ? setLeaving(true) : onClose());
  return (
    <Dialog
      open
      onRequestClose={leave}
      title={tn(
        booking === null
          ? 'repair.booking.new'
          : booking.status === 'missed'
            ? 'repair.booking.rebook'
            : 'repair.booking.edit',
      )}
      closeLabel={t('core.action.close')}
      size="lg"
      banner={<ActionError errorCode={form.runner.errorCode} onDismiss={form.runner.clearError} />}
      footer={
        <>
          <Button
            label={t('core.action.back')}
            variant="secondary"
            onClick={leave}
            data-testid={`${id}.close`}
          />
          <Button
            label={tn('repair.booking.save')}
            variant="primary"
            busy={form.runner.busy}
            onClick={form.save}
            data-testid={`${id}.primary`}
          />
        </>
      }
      testId={id}
    >
      <div ref={body} className="@container flex flex-col gap-6">
        <section className="flex flex-col gap-3" data-part="time">
          <h3 className="text-heading font-semibold text-text">{tn('repair.booking.when')}</h3>
          <TimeFields time={form} now={now} testId={id} />
        </section>
        <section className="flex flex-col gap-3" data-part="customer">
          <h3 className="text-heading font-semibold text-text">{tn('repair.booking.who')}</h3>
          <CustomerFields
            draft={fields.draft}
            update={fields.update}
            nameError={error('customerName')}
            phoneError={error('customerPhone')}
          />
        </section>
        <section className="flex flex-col gap-4">
          <h3 className="text-heading font-semibold text-text">{tn('repair.booking.what')}</h3>
          <div data-part="device">
            <DeviceFields
              {...fields}
              brief
              brandError={error('deviceBrand')}
              modelError={error('deviceModel')}
            />
          </div>
          <div data-part="condition">
            <ConditionFields {...fields} brief complaintError={error('complaint')} hints={null} />
          </div>
        </section>
      </div>
      <ConfirmDialog
        open={leaving}
        title={tn('repair.booking.discardTitle')}
        message={tn('repair.booking.discardMessage')}
        confirmLabel={tn('repair.booking.discard')}
        cancelLabel={tn('repair.booking.keep')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={onClose}
        onCancel={() => setLeaving(false)}
        testId={`${id}.discard`}
      />
    </Dialog>
  );
}

/** Which day, then which hour. */
function TimeFields({
  time,
  now,
  testId: id,
}: {
  readonly time: BookingTimePick;
  readonly now: () => number;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <>
      <div className="flex flex-col items-start gap-3">
        <Segmented
          label={tn('repair.booking.when')}
          options={time.dayPicks}
          value={time.dayPick}
          onChange={time.pickDay}
          testId={`${id}.day`}
        />
        {time.dayPick === 'other' ? (
          <DayField
            label={tn('repair.booking.date')}
            value={time.day}
            onChange={time.setDay}
            now={now()}
            min={now()}
            max={time.lastDay}
            closed={time.closedOn}
            say={(at) => bookingDayLabel(at, now())}
            startOpen={time.day === null}
            error={time.day === null ? time.timeProblem : undefined}
            className="w-72"
            testId={`${id}.date`}
          />
        ) : null}
      </div>
      {time.day === null ? null : time.closedDay !== null ? (
        <div data-testid={`${id}.closedDay`}>
          <Banner tone="warning" message={time.closedDay} />
        </div>
      ) : (
        <HourGrid
          hours={time.hours}
          value={time.at}
          onChange={time.setAt}
          error={time.timeProblem}
          testId={`${id}.hour`}
        />
      )}
    </>
  );
}

/** "Usulkan jam lain": a day and an hour, asked of the customer on WhatsApp. */
function ProposeDialog({
  booking,
  now,
  hours,
  onClose,
}: {
  readonly booking: ListedBooking;
  readonly now: () => number;
  readonly hours: StoreHours;
  readonly onClose: () => void;
}): React.JSX.Element {
  const propose = useProposeTime(booking, now, hours, { open: openLink }, onClose);
  const id = `${testId}.propose`;
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tn('repair.booking.propose')}
      closeLabel={t('core.action.close')}
      banner={
        <ActionError errorCode={propose.runner.errorCode} onDismiss={propose.runner.clearError} />
      }
      footer={
        <>
          <Button
            label={t('core.action.back')}
            variant="secondary"
            onClick={onClose}
            data-testid={`${id}.close`}
          />
          <Button
            label={tn('repair.booking.proposeSend')}
            icon={MessageCircle}
            variant="primary"
            busy={propose.runner.busy}
            onClick={propose.send}
            data-testid={`${id}.primary`}
          />
        </>
      }
      testId={id}
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-text-muted">{proposeHint(booking, now())}</p>
        <TimeFields time={propose.time} now={now} testId={id} />
      </div>
    </Dialog>
  );
}

/** "Link janji": the store's booking page as a QR code to scan and a link to send. */
function BookingLinkDialog({ onClose }: { readonly onClose: () => void }): React.JSX.Element {
  const link = useBookingLinkForm();
  const [asking, setAsking] = useState<'replace' | 'turnOff' | null>(null);
  const { say } = useDoneNote();
  const { url, message } = link;
  const id = `${testId}.link`;
  useToastScope(`dialog:${id}`, { over: true });
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tn('repair.booking.link.title')}
      closeLabel={t('core.action.close')}
      banner={<ActionError errorCode={link.runner.errorCode} onDismiss={link.runner.clearError} />}
      footer={
        <>
          <Button
            label={t('core.action.close')}
            variant="secondary"
            onClick={onClose}
            data-testid={`${id}.close`}
          />
          {link.state === 'off' && link.canManage ? (
            <Button
              label={tn('repair.booking.link.make')}
              variant="primary"
              busy={link.runner.busy}
              onClick={() => link.make()}
              data-testid={`${id}.make`}
            />
          ) : message === null ? null : (
            <Button
              label={tn('repair.booking.link.copy')}
              icon={Copy}
              variant="primary"
              onClick={() => {
                void navigator.clipboard.writeText(message).then(
                  () => say(tn('repair.booking.link.copied')),
                  () => undefined,
                );
              }}
              data-testid={`${id}.copy`}
            />
          )}
        </>
      }
      testId={id}
    >
      {link.state === null ? null : link.state === 'off' ? (
        <StatePanel
          icon={Share2}
          title={tn('repair.booking.link.off')}
          hint={tn(link.canManage ? 'repair.booking.link.offHint' : 'repair.booking.link.offAsk')}
          testId={`${id}.off`}
        />
      ) : (
        <div className="flex items-center gap-6">
          {url === null ? null : (
            <QrCode value={url} label={tn('repair.booking.link.qr')} testId={`${id}.qr`} />
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <p className="text-body text-text-muted">{tn('repair.booking.link.intro')}</p>
            {url === null ? (
              <p className="text-body text-danger">{tn('repair.booking.link.noSite')}</p>
            ) : (
              <div className="flex flex-col gap-1">
                <p
                  className="select-text break-all text-body font-semibold"
                  data-testid={`${id}.url`}
                >
                  {bookingLinkShown(url)}
                </p>
              </div>
            )}
            {link.canManage ? (
              <div className="-ml-2 flex flex-wrap gap-x-2">
                <Button
                  variant="text"
                  label={tn('repair.booking.link.replace')}
                  onClick={() => setAsking('replace')}
                  data-testid={`${id}.replace`}
                />
                <Button
                  variant="dangerText"
                  label={tn('repair.booking.link.turnOff')}
                  onClick={() => setAsking('turnOff')}
                  data-testid={`${id}.turnOff`}
                />
              </div>
            ) : null}
          </div>
        </div>
      )}
      {asking === null ? null : (
        <ConfirmDialog
          open
          title={tn(`repair.booking.link.${asking}Title`)}
          message={tn(`repair.booking.link.${asking}Hint`)}
          confirmLabel={tn(`repair.booking.link.${asking}`)}
          cancelLabel={t('core.action.back')}
          closeLabel={t('core.action.close')}
          destructive
          onConfirm={() => {
            setAsking(null);
            if (asking === 'replace') link.make();
            else link.turnOff();
          }}
          onCancel={() => setAsking(null)}
          testId={`${id}.confirm`}
        />
      )}
    </Dialog>
  );
}

/** The day's hours in equal cells, each saying how many customers already come then. */
function HourGrid({
  hours,
  value,
  onChange,
  error,
  testId: id,
}: {
  readonly error: string | undefined;
  readonly hours: readonly BookingHour[];
  readonly value: number | null;
  readonly onChange: (at: number) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div role="radiogroup" aria-label={tn('repair.booking.hour')} data-testid={id}>
      <p className="text-small font-semibold text-text">{tn('repair.booking.hour')}</p>
      {error === undefined ? null : (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      )}
      <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2">
        {hours.map((hour) => (
          <button
            key={hour.at}
            type="button"
            role="radio"
            aria-checked={hour.at === value}
            onClick={() => onChange(hour.at)}
            className={`flex min-h-12 cursor-pointer flex-col items-center justify-center rounded-sm border px-2 transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-primary ${
              hour.at === value
                ? 'border-primary bg-info-bg text-info ring-1 ring-primary'
                : 'border-border bg-surface text-text'
            }`}
            data-testid={`${id}.${hour.label}`}
          >
            <span className="tabular text-body font-semibold">{hour.label}</span>
            {hour.booked === 0 ? null : (
              <span className="text-small text-text-muted">
                {tn('repair.booking.hourBooked', { count: hour.booked })}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
