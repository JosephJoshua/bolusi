// "Janji" on the counter PC: the customers who will come, in the shared table, the next one first.
// A row takes the customer in on their day, or opens the WhatsApp message a booking is due; one
// picked opens beside the table, to change, remind or cancel. "Janji baru" asks when, who and which
// phone in one dialog. The rules live in `bookings-view`; this only draws them.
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
  SearchField,
  Segmented,
  StatePanel,
  Tabs,
} from '@bolusi/ui-web';
import {
  CalendarClock,
  CalendarPlus,
  Check,
  Ellipsis,
  LogIn,
  MessageCircle,
  Pencil,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { DayField } from '../../screen-kit/desktop/day-field.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import { useToastScope } from '../../screen-kit/index.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import { changeView, tableView, useTableView, viewRows } from '../../screen-kit/table-view.js';
import {
  BOOKING_FILTERS,
  BOOKING_ROWS,
  bookingDayLabel,
  bookingFilterLabel,
  bookingFlag,
  bookingLog,
  bookingStepLabel,
  bookingTime,
  bookingTimeInText,
  useBookingForm,
  useBookingView,
  useBookings,
  type BookingFilter,
  type BookingFlag,
  type BookingHour,
  type ListedBooking,
} from '../bookings-view.js';
import { INTAKE_PROBLEM_KEY, type IntakeDraft, type IntakeProblem } from '../flows.js';
import { tn } from '../i18n.js';
import { ConditionFields, CustomerFields, DeviceFields } from './Intake.js';

const testId = 'repair.desk.bookings';
const SORTABLE = ['time'] as const;
/** The columns left beside an open booking. */
const BRIEF = new Set(['time', 'customer', 'act']);

export interface BookingsPageProps {
  readonly trail: readonly Crumb[];
  readonly now: () => number;
  /** "Pelanggan datang": the intake filled in from the booking. Absent on a store visit. */
  readonly onArrive?: ((draft: IntakeDraft) => void) | undefined;
  /** The servisan a booking became. */
  readonly onOpenTicket: (ticketId: string) => void;
}

/** Opens WhatsApp in its own window, as every message from the PC does. */
const openLink = (url: string): Promise<unknown> => {
  window.open(url, '_blank', 'noopener');
  return Promise.resolve();
};

/** The order a filter opens in: the next to come first, or the latest first once past. */
const sortOf = (filter: BookingFilter) =>
  ({ column: 'time', descending: filter !== 'upcoming' }) as const;

export function BookingsPage({
  trail,
  now,
  onArrive,
  onOpenTicket,
}: BookingsPageProps): React.JSX.Element {
  const bookings = useBookings(now);
  const { filter, canBook } = bookings;
  const [selected, setSelected] = useState<string | null>(null);
  const [form, setForm] = useState<{ readonly booking: ListedBooking | null } | null>(null);
  useToastScope(selected);
  const [view, setView] = useTableView('repair.bookings', () => tableView({}), {
    sortable: SORTABLE,
  });
  const synonyms = useShopSynonyms();
  const sorted = view.sort === null ? { ...view, sort: sortOf(filter) } : view;
  const shown = viewRows(bookings.inFilter, sorted, BOOKING_ROWS, synonyms);
  const act = (row: ListedBooking): void => {
    if (row.next === 'arrive') onArrive?.(bookings.intake(row));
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
      meta: { track: 'minmax(200px, 2fr)' },
      cell: ({ row: { original } }) => (
        <span className="flex min-w-0 flex-col">
          <span className="text-body text-text">{original.device}</span>
          <OverflowText text={original.work} className="text-small text-text-muted" />
        </span>
      ),
    },
    {
      id: 'status',
      header: tn('repair.booking.col.status'),
      enableSorting: false,
      meta: { track: '170px' },
      cell: ({ row: { original } }) => <Flag flag={bookingFlag(original)} />,
    },
    ...(canBook && filter !== 'done'
      ? [
          {
            id: 'act',
            header: '',
            enableSorting: false,
            meta: { track: '136px', align: 'end' as const },
            cell: ({ row: { original } }: { row: { original: ListedBooking } }) =>
              original.next === null ||
              (original.next === 'arrive' && onArrive === undefined) ? null : (
                <Button
                  size="sm"
                  icon={original.next === 'arrive' ? LogIn : MessageCircle}
                  label={bookingStepLabel(original)}
                  aria-label={`${bookingStepLabel(original)}: ${original.customerName}`}
                  disabled={bookings.runner.busy}
                  onClick={(event) => {
                    event.stopPropagation();
                    act(original);
                  }}
                  data-testid={`${testId}.act.${original.id}`}
                />
              ),
          },
        ]
      : []),
  ];
  const status = bookings.query.status;
  return (
    <div className="flex min-h-0 flex-1" data-testid={testId}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <PageHeader
          title={tn('repair.booking.title')}
          trail={trail}
          trailLabel={t('core.nav.trail')}
          actions={
            canBook ? (
              <Button
                label={tn('repair.booking.new')}
                icon={CalendarPlus}
                // One filled button on screen: with a booking open, its own next step leads.
                variant={selected === null ? 'primary' : 'secondary'}
                onClick={() => setForm({ booking: null })}
                data-testid={`${testId}.new`}
              />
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
        <TableFrame
          view={sorted}
          onViewChange={setView}
          rows={shown.rows}
          total={status === 'ready' ? shown.total : null}
          loading={status === 'loading'}
          columns={
            selected === null ? columns : columns.filter((column) => BRIEF.has(column.id ?? ''))
          }
          lockedColumns={['time', 'customer', 'act']}
          lead={
            <Tabs
              label={tn('repair.booking.title')}
              items={BOOKING_FILTERS.map((value) => ({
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
                status === 'ready' && bookings.query.data.length === 0
                  ? tn('repair.booking.none')
                  : view.text.trim() === ''
                    ? tn(`repair.booking.noneIn.${filter}`)
                    : tn('repair.booking.noMatches')
              }
              hint={
                status === 'ready' && bookings.query.data.length === 0 && canBook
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
          now={now}
          onArrive={onArrive}
          onOpenTicket={onOpenTicket}
          onChange={(booking) => setForm({ booking })}
          onClose={() => setSelected(null)}
        />
      )}
      {form === null ? null : (
        <BookingFormDialog
          booking={form.booking}
          now={now}
          onSaved={(bookingId) => {
            setForm(null);
            // A missed one booked again moved to the days ahead.
            if (form.booking?.status === 'missed') bookings.setFilter('upcoming');
            if (form.booking !== null) setSelected(bookingId);
          }}
          onClose={() => setForm(null)}
        />
      )}
    </div>
  );
}

const FLAG_ICON = { check: Check, close: X, warning: TriangleAlert } as const;

function Flag({ flag }: { readonly flag: BookingFlag | null }): React.JSX.Element | null {
  return flag === null ? null : (
    <Chip label={flag.text} icon={FLAG_ICON[flag.icon]} tone={flag.tone} />
  );
}

/** The picked booking: when, who, which phone and why, and what may still be done with it. */
function BookingPane({
  bookingId,
  now,
  onArrive,
  onOpenTicket,
  onChange,
  onClose,
}: {
  readonly bookingId: string;
  readonly now: () => number;
  readonly onArrive: ((draft: IntakeDraft) => void) | undefined;
  readonly onOpenTicket: (ticketId: string) => void;
  readonly onChange: (booking: ListedBooking) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const view = useBookingView(bookingId, now);
  const { booking, can } = view;
  const [cancelling, setCancelling] = useState(false);
  const pane = `${testId}.booking`;
  const missed = booking?.status === 'missed';
  const arrives = can.arrive && onArrive !== undefined;
  const arrive = (): void => {
    const draft = view.intake();
    if (draft !== null) onArrive?.(draft);
  };
  const flag = booking === null ? null : bookingFlag(booking);
  return (
    <aside
      className="flex w-[360px] shrink-0 flex-col border-l border-border bg-surface xl:w-[400px]"
      data-testid={pane}
    >
      <div className="flex items-start gap-2 px-4 pb-3 pt-[17px]">
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-semibold text-text" data-testid={`${pane}.when`}>
            {booking === null ? tn('repair.booking.title') : bookingTime(booking.at, now())}
          </h2>
          {booking === null ? null : (
            <>
              <p className="text-body font-semibold text-text">{booking.customerName}</p>
              <p className="tabular text-body text-text-muted">
                {booking.customerPhone === null
                  ? tn('repair.booking.noPhone')
                  : formatPhone(booking.customerPhone)}
              </p>
            </>
          )}
        </div>
        {can.change ? (
          <Menu
            trigger={
              <Button
                size="sm"
                icon={Ellipsis}
                label={tn('repair.booking.actions')}
                data-testid={`${pane}.more`}
              />
            }
            items={[
              {
                key: 'cancel',
                label: tn('repair.booking.cancel'),
                tone: 'danger',
                onSelect: () => setCancelling(true),
              },
            ]}
          />
        ) : null}
        <IconButton
          icon={X}
          label={t('core.action.close')}
          onClick={onClose}
          data-testid={`${pane}.close`}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-4 pb-4">
        <QueryPanel query={view.query} onRetry={view.retry}>
          {(row) => (
            <>
              <ActionError errorCode={view.runner.errorCode} onDismiss={view.runner.clearError} />
              {flag === null ? null : (
                <div className="flex">
                  <Flag flag={flag} />
                </div>
              )}
              <div className="flex flex-col gap-2">
                {missed && can.change ? (
                  <Button
                    label={tn('repair.booking.rebook')}
                    icon={CalendarPlus}
                    variant="primary"
                    onClick={() => onChange(row)}
                    data-testid={`${pane}.rebook`}
                  />
                ) : null}
                {arrives ? (
                  <Button
                    label={tn('repair.booking.arrive')}
                    icon={LogIn}
                    variant={missed ? 'secondary' : 'primary'}
                    onClick={arrive}
                    data-testid={`${pane}.arrive`}
                  />
                ) : null}
                {can.remind ? (
                  <Button
                    label={tn(missed ? 'repair.booking.contactLong' : 'repair.booking.remindLong')}
                    icon={MessageCircle}
                    variant="secondary"
                    disabled={view.runner.busy}
                    onClick={() => void view.remind(row, openLink)}
                    data-testid={`${pane}.remind`}
                  />
                ) : null}
                {!missed && can.change ? (
                  <Button
                    label={tn('repair.booking.edit')}
                    icon={Pencil}
                    variant="secondary"
                    onClick={() => onChange(row)}
                    data-testid={`${pane}.change`}
                  />
                ) : null}
                {row.ticketId !== null && row.ticketNumber !== null ? (
                  <Button
                    label={tn('repair.booking.openTicket', { number: row.ticketNumber })}
                    variant="secondary"
                    onClick={() => onOpenTicket(row.ticketId!)}
                    data-testid={`${pane}.ticket`}
                  />
                ) : null}
              </div>
              <FactGrid>
                <Fact label={tn('repair.booking.device')} value={row.device} wide />
                {row.repairTypes.length === 0 ? null : (
                  <Fact label={tn('repair.booking.repairs')} value={row.work} wide />
                )}
                <Fact label={tn('repair.booking.problem')} value={row.problem} wide />
              </FactGrid>
              <ul className="flex flex-col text-small text-text-muted" data-testid={`${pane}.log`}>
                {bookingLog(row, now()).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <ConfirmDialog
                open={cancelling}
                title={tn('repair.booking.cancelTitle', { name: row.customerName })}
                message={tn('repair.booking.cancelMessage', {
                  time: bookingTimeInText(row.at, now()),
                })}
                confirmLabel={tn('repair.booking.cancel')}
                cancelLabel={t('core.action.back')}
                closeLabel={t('core.action.close')}
                destructive
                onConfirm={() => {
                  setCancelling(false);
                  void view.cancel().then((done) => {
                    if (done) onClose();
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

/** "Janji baru" and "Ubah janji": when they come, who they are, and which phone with what problem. */
function BookingFormDialog({
  booking,
  now,
  onSaved,
  onClose,
}: {
  readonly booking: ListedBooking | null;
  readonly now: () => number;
  readonly onSaved: (bookingId: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = useBookingForm(booking, now, onSaved);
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
          <div className="flex flex-wrap items-end gap-3">
            <Segmented
              label={tn('repair.booking.when')}
              options={form.dayPicks}
              value={form.dayPick}
              onChange={form.pickDay}
              testId={`${id}.day`}
            />
            {form.dayPick === 'other' ? (
              <DayField
                label={tn('repair.booking.date')}
                value={form.day}
                onChange={form.setDay}
                now={now()}
                min={now()}
                max={form.lastDay}
                className="w-56"
                testId={`${id}.date`}
              />
            ) : null}
          </div>
          <HourGrid
            hours={form.hours}
            value={form.at}
            onChange={form.setAt}
            testId={`${id}.hour`}
          />
          {form.timeMissing ? (
            <Banner tone="danger" message={tn('repair.booking.pickHour')} />
          ) : null}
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

/** The day's hours in equal cells, each saying how many customers already come then. */
function HourGrid({
  hours,
  value,
  onChange,
  testId: id,
}: {
  readonly hours: readonly BookingHour[];
  readonly value: number | null;
  readonly onChange: (at: number) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div role="radiogroup" aria-label={tn('repair.booking.hour')} data-testid={id}>
      <p className="mb-2 text-small font-semibold text-text">{tn('repair.booking.hour')}</p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2">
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
              <span className="text-small text-warning">
                {tn('repair.booking.hourBooked', { count: hour.booked })}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
