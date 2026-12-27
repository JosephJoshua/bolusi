// Attendance on the counter PC ("Absen", owner decision 2026-12-10): a dialog that clocks the
// signed-in person in or out with a photo from the PC's camera (the PC has no place, so none is
// kept and nothing is flagged for it); and for the owners, Absensi in Tim, with who came late
// this month, each day's clocks in a table, their photos, and the store's start time and spot. The
// rules and copy are the phone's (../attendance-view.tsx).
import { formatDayInText, formatTime, t } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import {
  Banner,
  Button,
  ButtonLink,
  Chip,
  ConfirmDialog,
  Dialog,
  IconButton,
  OverflowText,
  PageHeader,
  PhotoFace,
  PhotoViewer,
  Segmented,
  StatePanel,
  TextField,
  type ColumnDef,
  type Crumb,
} from '@bolusi/ui-web';
import {
  CalendarClock,
  CalendarOff,
  CalendarPlus,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock,
  MapPin,
  TriangleAlert,
  UserCheck,
  UserX,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import { DayField } from '../../screen-kit/desktop/day-field.js';
import { ActionError, QueryPanel, TaskDialog } from '../../screen-kit/desktop/index.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import { capturedThumbnailRef, useDoneNote, useThumbnailState } from '../../screen-kit/index.js';
import { tableView, useTableView } from '../../screen-kit/table-view.js';

import {
  type AttendanceDay,
  type PersonDay,
  clockTimes,
  durationText,
  lateText,
  elsewhereText,
  leaveKindText,
  tallyLines,
} from '../attendance-days.js';
import {
  dayHeading,
  dayNotes,
  distanceText,
  filterEmpty,
  filterOptions,
  flagNotes,
  leaveDaysText,
  leaveRemoveText,
  lackingKind,
  hoursText,
  leaveText,
  placeText,
  startLine,
  useAttendance,
  useAttendanceForm,
  useClock,
  type AttendanceFilter,
  type AttendanceRow,
  type DayCheck,
} from '../attendance-view.js';
import { storeStarts } from '../schedule.js';
import type { StoreHoursRecord } from '../../repair/store-hours.js';
import { FAR_METERS, type LeaveKind } from '../attendance.js';
import type { AttendanceSetting, ClockRow, LeaveRow } from '../attendance-queries.js';
import {
  LEAVE_KINDS,
  LEAVE_SPANS,
  LEAVE_STARTS,
  MAX_LEAVE_NOTE,
  useLeaveForm,
  useLeaveRemove,
  type LeaveSpan,
  type LeaveStartWith,
} from '../leave-form.js';
import {
  CORRECTION_FOR_ANYONE,
  useCorrectionRemove,
  useOwnCorrections,
  type CorrectionStart,
} from '../clock-correction.js';
import type { PayPerson } from '../runtime.js';
import { tpay } from '../i18n.js';
import { usePayRuntime } from '../runtime.js';
import { monthText } from '../statement-view.js';
import { ta } from '../../approvals/i18n.js';
import { CorrectionDialog, SchedulesDialog } from './attendance-dialogs.js';

// ── Absen ──────────────────────────────────────────────────────────────────────────────────────

/**
 * "Absen" from the person menu: the signed-in person's day so far and who else is in today, with
 * one button that takes their photo and clocks them in or out.
 */
export function ClockDialog({
  now,
  onClose,
}: {
  readonly now: () => number;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [asking, setAsking] = useState<CorrectionStart | null>(null);
  const { say } = useDoneNote();
  if (asking === null) return <ClockToday now={now} onClose={onClose} onAsk={setAsking} />;
  return (
    <CorrectionDialog
      now={now}
      start={asking}
      onClose={() => setAsking(null)}
      onDone={(notice) => {
        say(notice);
        setAsking(null);
      }}
    />
  );
}

function ClockToday({
  now,
  onClose,
  onAsk,
}: {
  readonly now: () => number;
  readonly onClose: () => void;
  /** Asks for a clock that was forgotten. */
  readonly onAsk: (start: CorrectionStart) => void;
}): React.JSX.Element {
  const runtime = usePayRuntime();
  const clock = useClock(now);
  const { today, mine, status, start, people, next, phase, runner } = clock;
  const forgotten = useOwnCorrections(now);
  const { withdraw } = forgotten;
  const testId = 'pay.desk.clock';
  return (
    <TaskDialog
      title={tpay('pay.clock.title')}
      description={runtime.nameOf(runtime.userId) ?? undefined}
      runner={runner}
      dirty={false}
      discard={{
        title: tpay('pay.discard.title'),
        message: tpay('pay.discard.message'),
        confirm: tpay('pay.discard.confirm'),
        keep: tpay('pay.discard.keep'),
      }}
      onClose={onClose}
      submitLabel={tpay(
        clock.done ? 'pay.clock.close' : next === 'in' ? 'pay.clock.in' : 'pay.clock.out',
      )}
      onSubmit={clock.done ? onClose : clock.clock}
      nothingToKeep={clock.done}
      submitDisabled={phase !== 'idle' || today.status !== 'ready'}
      hint={phase === 'locating' ? tpay('pay.clock.locating') : null}
      summary={
        clock.done ? undefined : (
          <span className="text-small text-text-muted">{tpay('pay.clock.hintPc')}</span>
        )
      }
      testId={testId}
    >
      <QueryPanel query={today} onRetry={clock.retry}>
        {() => (
          <div className="flex flex-col gap-5">
            {forgotten.unclosed === null ? null : (
              <div data-testid={`${testId}.unclosed`}>
                <Banner
                  tone="warning"
                  message={tpay('pay.correction.unclosed', {
                    date: formatDayInText(forgotten.unclosed.inAt),
                  })}
                  action={
                    <Button
                      label={tpay('pay.correction.unclosedAction')}
                      size="sm"
                      onClick={() => onAsk(forgotten.startWith(forgotten.unclosed))}
                      data-testid={`${testId}.unclosed.action`}
                    />
                  }
                />
              </div>
            )}
            <div className="flex items-start justify-between gap-4">
              <div className="flex min-w-0 flex-col gap-1">
                <p
                  className="text-heading font-semibold text-text"
                  data-testid={`${testId}.status`}
                >
                  {status}
                </p>
                {mine !== null && mine.late > 0 ? (
                  <p className="text-body text-warning" data-testid={`${testId}.late`}>
                    {lateText(mine.late)}
                  </p>
                ) : null}
                {start === null ? null : <p className="text-body text-text-muted">{start}</p>}
              </div>
              {forgotten.offered ? (
                <Button
                  label={tpay('pay.correction.open')}
                  variant="text"
                  size="sm"
                  edge="end"
                  onClick={() => onAsk(forgotten.startWith(null))}
                  data-testid={`${testId}.forgot`}
                />
              ) : null}
            </div>
            <ActionError
              errorCode={withdraw.runner.errorCode}
              onDismiss={withdraw.runner.clearError}
            />
            {forgotten.asks.length === 0 ? null : (
              <section className="flex flex-col gap-2" data-testid={`${testId}.asks`}>
                <h3 className="text-small font-semibold text-text-muted">
                  {tpay('pay.correction.mine')}
                </h3>
                <ul className="flex flex-col divide-y divide-border rounded-sm border border-border">
                  {forgotten.asks.map((ask) => (
                    <li
                      key={ask.id}
                      className="flex items-center justify-between gap-4 px-3 py-2"
                      data-testid={`${testId}.ask.${ask.id}`}
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="text-body font-semibold text-text">{ask.title}</span>
                        <span className="text-small break-words text-text-muted">
                          {ask.standing}
                        </span>
                      </span>
                      {ask.waiting ? (
                        <Button
                          label={ta('approvals.action.withdraw')}
                          variant="dangerText"
                          size="sm"
                          edge="end"
                          onClick={() => withdraw.ask({ id: ask.id, status: 'waiting', amount: 0 })}
                          data-testid={`${testId}.ask.${ask.id}.withdraw`}
                        />
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <ConfirmDialog
              open={withdraw.confirming !== null}
              title={withdraw.copy.title}
              message={withdraw.copy.message}
              confirmLabel={withdraw.copy.confirm}
              cancelLabel={t('core.action.back')}
              closeLabel={t('core.action.close')}
              destructive
              onConfirm={withdraw.confirm}
              onCancel={withdraw.cancel}
              testId={`${testId}.withdrawConfirm`}
            />
            <section className="flex flex-col gap-2" data-testid={`${testId}.today`}>
              <h3 className="text-small font-semibold text-text-muted">
                {tpay('pay.clock.today')}
              </h3>
              {people.every((person) => person.userId === runtime.userId) ? (
                <p className="text-body text-text-muted">
                  {tpay(mine === null ? 'pay.clock.nobody' : 'pay.clock.nobodyElse')}
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-border rounded-sm border border-border">
                  {people
                    .filter((person) => person.userId !== runtime.userId)
                    .map((person) => (
                      <li
                        key={person.userId}
                        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2"
                        data-testid={`${testId}.person.${person.userId}`}
                      >
                        <span className="min-w-0 text-body font-semibold text-text">
                          {person.name}
                        </span>
                        <span className="whitespace-nowrap text-body text-text-muted">
                          {clockTimes(person)}
                        </span>
                      </li>
                    ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </QueryPanel>
    </TaskDialog>
  );
}

// ── Absensi ────────────────────────────────────────────────────────────────────────────────────

export interface AttendancePageProps {
  readonly now: () => number;
  /** Where the page sits in Tim: the place above it. */
  readonly trail?: readonly Crumb[] | undefined;
}

type DayRowItem = AttendanceRow;

type Column = ColumnDef<DayRowItem, unknown>;

const NO_FACETS: Readonly<Record<string, never>> = {};

export function AttendancePage({ now, trail }: AttendancePageProps): React.JSX.Element {
  const attendance = useAttendance(now);
  const { read, rows, tallies, setting } = attendance;
  const [view, setView] = useTableView('pay.attendance', () => tableView(NO_FACETS));
  const [opened, setOpened] = useState<DayRowItem | null>(null);
  const [setOpen, setSetOpen] = useState(false);
  const [leaveFor, setLeaveFor] = useState<LeaveStartWith | null>(null);
  const [correcting, setCorrecting] = useState<CorrectionStart | null>(null);
  const [schedulesOpen, setSchedulesOpen] = useState(false);
  const { note: notice, say: setNotice } = useDoneNote();
  const testId = 'pay.attendance.desk';
  const recordsLeave = attendance.canRecordLeave && attendance.leavePeople.length > 0;
  const columns = useMemo(() => attendanceColumns(), []);
  const starts = storeStarts(setting?.startMinutes ?? null, attendance.hours);
  const start = setting === null ? null : startLine(setting, starts);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <PageHeader
        title={tpay('pay.attendance.title')}
        trail={trail}
        trailLabel={t('core.nav.trail')}
        actions={
          <>
            {recordsLeave ? (
              <Button
                label={tpay('pay.leave.add')}
                icon={CalendarPlus}
                onClick={() => setLeaveFor({ userId: null, day: null })}
                data-testid={`${testId}.leave`}
              />
            ) : null}
            {recordsLeave ? (
              <Button
                label={tpay('pay.correction.add')}
                icon={Clock}
                onClick={() => setCorrecting(CORRECTION_FOR_ANYONE)}
                data-testid={`${testId}.addClock`}
              />
            ) : null}
            {recordsLeave && setting !== null ? (
              <Button
                label={tpay('pay.schedule.title')}
                icon={CalendarDays}
                onClick={() => setSchedulesOpen(true)}
                data-testid={`${testId}.schedules`}
              />
            ) : null}
            {attendance.canSet && setting !== null ? (
              <Button
                label={tpay(start === null ? 'pay.attendance.setup' : 'pay.attendanceSet.title')}
                icon={CalendarClock}
                variant={start === null ? 'primary' : undefined}
                onClick={() => setSetOpen(true)}
                data-testid={`${testId}.set`}
              />
            ) : null}
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 pb-3">
        <div className="flex items-center gap-1">
          <IconButton
            label={tpay('pay.attendance.earlier')}
            icon={ChevronLeft}
            onClick={attendance.earlier}
            data-testid={`${testId}.earlier`}
          />
          <span
            className="min-w-36 text-center text-heading font-semibold text-text"
            data-testid={`${testId}.month`}
          >
            {monthText(attendance.month)}
          </span>
          <IconButton
            label={tpay('pay.attendance.later')}
            icon={ChevronRight}
            onClick={attendance.later ?? (() => undefined)}
            disabled={attendance.later === null}
            data-testid={`${testId}.later`}
          />
        </div>
        {setting === null ? null : (
          <span className="text-body text-text-muted" data-testid={`${testId}.start`}>
            {start ??
              tpay(attendance.canSet ? 'pay.attendance.noStart' : 'pay.attendance.noStartOwner')}
          </span>
        )}
      </div>
      {notice === null ? null : (
        <p className="px-6 pb-3 text-body text-text" role="status" data-testid={`${testId}.notice`}>
          {notice}
        </p>
      )}
      {read.status === 'ready' && (setting?.startMinutes != null || tallies.length > 0) ? (
        <section
          className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-6 pb-3"
          data-testid={`${testId}.late`}
        >
          <h2 className="text-body font-semibold text-text">{tpay('pay.attendance.lateTitle')}</h2>
          {tallies.length === 0 ? (
            <p className="text-body text-text-muted">{tpay('pay.attendance.noneLate')}</p>
          ) : (
            tallies.map((tally) => (
              <p
                key={tally.userId}
                className="flex items-baseline gap-2"
                data-testid={`${testId}.tally.${tally.userId}`}
              >
                <span className="text-body text-text">{tally.name}</span>
                {tallyLines(tally).map((line) => (
                  <span
                    key={line.text}
                    className={
                      line.warns
                        ? 'whitespace-nowrap text-body font-semibold text-warning'
                        : 'whitespace-nowrap text-body text-text-muted'
                    }
                  >
                    {line.text}
                  </span>
                ))}
              </p>
            ))
          )}
        </section>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col">
        <TableFrame
          view={view}
          onViewChange={setView}
          rows={rows}
          total={rows.length}
          paged={false}
          loading={read.status === 'loading'}
          columns={columns}
          lockedColumns={['day', 'person']}
          getRowId={(row) => row.key}
          lead={
            <Segmented<AttendanceFilter>
              options={filterOptions(attendance.filters, attendance.openCount)}
              value={attendance.filter}
              onChange={attendance.setFilter}
              label={tpay('pay.attendance.title')}
              size="sm"
              testId={`${testId}.filter`}
            />
          }
          filtered={false}
          narrowed={attendance.filter !== 'all'}
          download={attendance.download(rows)}
          onResetFilters={() => attendance.setFilter('all')}
          selectedId={opened?.key ?? null}
          onSelect={setOpened}
          activateOnClick
          onActivate={setOpened}
          empty={<StatePanel icon={UserCheck} title={filterEmpty(attendance.filter)} />}
          problem={
            read.status === 'unauthorized' || read.status === 'error' ? (
              <QueryPanel query={read} onRetry={attendance.retry}>
                {() => null}
              </QueryPanel>
            ) : undefined
          }
          label={tpay('pay.attendance.title')}
          testId={`${testId}.table`}
        />
      </div>
      {opened === null ? null : (
        <PersonDayDialog
          day={opened.day}
          person={opened.person}
          dayCheck={attendance.dayCheck}
          onClose={() => setOpened(null)}
          onChecked={() => setOpened(null)}
          onRecordLeave={
            recordsLeave &&
            opened.person.absent &&
            attendance.leavePeople.some((one) => one.id === opened.person.userId)
              ? () => {
                  setOpened(null);
                  setLeaveFor({ userId: opened.person.userId, day: opened.day.day });
                }
              : null
          }
          onAddClock={
            attendance.canRecordLeave &&
            attendance.leavePeople.some((one) => one.id === opened.person.userId)
              ? () => {
                  const { day, person } = opened;
                  setOpened(null);
                  setCorrecting({
                    userId: person.userId,
                    name: person.name,
                    kind: lackingKind(person),
                    day: day.day,
                  });
                }
              : null
          }
          onClockRemoved={() => {
            setOpened(null);
            setNotice(tpay('pay.correction.removed'));
          }}
          canRemoveLeave={attendance.canRecordLeave && opened.person.userId !== attendance.readerId}
          onLeaveRemoved={(leave) => {
            setOpened(null);
            setNotice(tpay('pay.leave.removed', { kind: leaveKindText(leave.kind) }));
          }}
        />
      )}
      {leaveFor === null ? null : (
        <LeaveDialog
          now={now}
          start={leaveFor}
          people={attendance.leavePeople}
          onClose={() => setLeaveFor(null)}
          onDone={(leave) => {
            setLeaveFor(null);
            setNotice(
              tpay('pay.leave.done', { kind: leaveKindText(leave.kind), name: leave.name }),
            );
          }}
        />
      )}
      {correcting === null ? null : (
        <CorrectionDialog
          now={now}
          start={correcting}
          people={attendance.leavePeople}
          onClose={() => setCorrecting(null)}
          onDone={(done) => {
            setCorrecting(null);
            setNotice(done);
          }}
        />
      )}
      {schedulesOpen && setting !== null ? (
        <SchedulesDialog
          people={attendance.leavePeople}
          storeStarts={starts}
          onClose={() => setSchedulesOpen(false)}
          onDone={setNotice}
        />
      ) : null}
      {setOpen && setting !== null ? (
        <AttendanceSettingDialog
          current={setting}
          hours={attendance.hours}
          onClose={() => setSetOpen(false)}
        />
      ) : null}
    </div>
  );
}

function attendanceColumns(): Column[] {
  return [
    {
      id: 'day',
      accessorFn: (row) => row.day.day,
      header: tpay('pay.attendance.col.day'),
      enableSorting: false,
      meta: { track: 'minmax(150px, 200px)' },
      cell: ({ row: { original: row } }) => (
        <span className="whitespace-nowrap text-body text-text">{dayHeading(row.day)}</span>
      ),
    },
    {
      id: 'person',
      accessorFn: (row) => row.person.name,
      header: tpay('pay.attendance.col.person'),
      enableSorting: false,
      meta: { track: 'minmax(160px, 1fr)' },
      cell: ({ row: { original: row } }) => (
        <OverflowText text={row.person.name} className="text-body font-semibold text-text" />
      ),
    },
    {
      id: 'in',
      accessorFn: (row) => row.person.firstIn?.at ?? 0,
      header: tpay('pay.attendance.col.in'),
      enableSorting: false,
      meta: { track: 'minmax(150px, 180px)' },
      cell: ({ row: { original: row } }) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="tabular text-body text-text">
            {row.person.firstIn === null ? '–' : formatTime(row.person.firstIn.at)}
          </span>
          {row.person.late > 0 ? (
            <Chip
              label={tpay('pay.attendance.lateShort', { duration: durationText(row.person.late) })}
              icon={Clock}
              tone="warning"
            />
          ) : null}
        </span>
      ),
    },
    {
      id: 'out',
      accessorFn: (row) => row.person.lastOut?.at ?? 0,
      header: tpay('pay.attendance.col.out'),
      enableSorting: false,
      meta: { track: 'minmax(110px, 140px)' },
      cell: ({ row: { original: row } }) =>
        row.person.lastOut === null ? (
          <span className="text-body text-text-muted">
            {row.person.inNow ? tpay('pay.clock.stillIn') : '–'}
          </span>
        ) : (
          <span className="tabular text-body text-text">{formatTime(row.person.lastOut.at)}</span>
        ),
    },
    {
      id: 'notes',
      accessorFn: (row) =>
        row.person.far.length +
        row.person.open.length +
        (row.person.absent || row.person.unclosed ? 1 : 0),
      header: tpay('pay.attendance.col.notes'),
      enableSorting: false,
      meta: { track: 'minmax(200px, 2fr)', fold: 1 },
      cell: ({ row: { original: row } }) => (
        <span className="flex flex-col gap-1">
          {row.person.absent ? (
            <span className="flex items-center gap-1 text-body font-semibold text-warning">
              <UserX size={14} aria-hidden className="shrink-0" />
              {tpay('pay.attendance.absent')}
            </span>
          ) : null}
          {row.person.leave === null ? null : (
            <span className="flex items-center gap-1 text-body text-text">
              <CalendarOff size={14} aria-hidden className="shrink-0 text-text-muted" />
              <OverflowText text={leaveText(row.person.leave)} className="text-body text-text" />
            </span>
          )}
          {row.person.elsewhere === null ? null : (
            <OverflowText
              text={elsewhereText(row.person.elsewhere)}
              className="text-body text-text-muted"
            />
          )}
          {row.person.dayOff ? (
            <span className="text-body text-text-muted">{tpay('pay.schedule.dayOff')}</span>
          ) : null}
          {row.person.unclosed ? (
            <span className="flex items-center gap-1 text-body text-warning">
              <Clock size={14} aria-hidden className="shrink-0" />
              {tpay('pay.attendance.unclosed')}
            </span>
          ) : null}
          {flagNotes(row.person).map((note) => (
            <span key={note} className="flex items-center gap-1 text-body text-warning">
              <MapPin size={14} aria-hidden className="shrink-0" />
              {note}
            </span>
          ))}
        </span>
      ),
    },
  ];
}

/** A day opened: each clock with where it was made and its photo, which opens large. */
function PersonDayDialog({
  day,
  person,
  dayCheck,
  onClose,
  onChecked,
  onRecordLeave,
  onAddClock,
  onClockRemoved,
  canRemoveLeave,
  onLeaveRemoved,
}: {
  readonly day: AttendanceDay;
  readonly person: PersonDay;
  readonly dayCheck: DayCheck;
  readonly onClose: () => void;
  readonly onChecked: () => void;
  /** A missing day opened by whoever records leave: record it from here. */
  readonly onRecordLeave: (() => void) | null;
  /** Adds a clock they forgot, and may take one away; null for whoever may not. */
  readonly onAddClock: (() => void) | null;
  readonly onClockRemoved: () => void;
  readonly canRemoveLeave: boolean;
  readonly onLeaveRemoved: (leave: LeaveRow) => void;
}): React.JSX.Element {
  const check = dayCheck.check(person, onChecked);
  const remover = useLeaveRemove(onLeaveRemoved);
  const [confirming, setConfirming] = useState(false);
  const dropper = useCorrectionRemove(onClockRemoved);
  const [dropping, setDropping] = useState<ClockRow | null>(null);
  const leave = person.leave;
  const [zoomed, setZoomed] = useState<number | null>(null);
  const runtime = usePayRuntime();
  const photos = person.clocks.filter(
    (clock): clock is ClockRow & { photo: MediaRef } => clock.photo !== null,
  );
  const notes = dayNotes(person, true);
  const testId = 'pay.attendance.desk.day';
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={person.name}
      description={dayHeading(day)}
      closeLabel={t('core.action.close')}
      size="md"
      footer={
        check !== null ? (
          <>
            <Button
              label={t('core.action.close')}
              variant="secondary"
              onClick={onClose}
              data-testid={`${testId}.close`}
            />
            <Button
              label={tpay('pay.attendance.check')}
              variant="primary"
              icon={CircleCheck}
              busy={dayCheck.runner.busy}
              onClick={check}
              data-testid={`${testId}.check`}
            />
          </>
        ) : onRecordLeave !== null ? (
          <>
            <Button
              label={t('core.action.close')}
              variant="secondary"
              onClick={onClose}
              data-testid={`${testId}.close`}
            />
            <Button
              label={tpay('pay.leave.add')}
              variant="primary"
              icon={CalendarPlus}
              onClick={onRecordLeave}
              data-testid={`${testId}.recordLeave`}
            />
          </>
        ) : leave !== null && canRemoveLeave ? (
          <>
            <Button
              label={tpay('pay.leave.remove')}
              variant="danger"
              busy={remover.runner.busy}
              onClick={() => setConfirming(true)}
              data-testid={`${testId}.removeLeave`}
            />
            <Button
              label={t('core.action.close')}
              variant="secondary"
              onClick={onClose}
              data-testid={`${testId}.close`}
            />
          </>
        ) : undefined
      }
      testId={testId}
    >
      <div className="flex flex-col gap-4 pb-4">
        <ActionError errorCode={dayCheck.runner.errorCode} onDismiss={dayCheck.runner.clearError} />
        <ActionError errorCode={remover.runner.errorCode} onDismiss={remover.runner.clearError} />
        <ActionError errorCode={dropper.runner.errorCode} onDismiss={dropper.runner.clearError} />
        {leave === null ? null : (
          <dl
            className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-4"
            data-testid={`${testId}.leave`}
          >
            <LeaveFact label={tpay('pay.leave.kindLabel')} value={leaveKindText(leave.kind)} />
            <LeaveFact label={tpay('pay.leave.dates')} value={leaveDaysText(leave)} />
            {leave.hours === null ? null : (
              <LeaveFact label={tpay('pay.leave.hours')} value={hoursText(leave.hours)} />
            )}
            {leave.note === null ? null : (
              <LeaveFact label={tpay('pay.leave.noteFact')} value={leave.note} />
            )}
            <LeaveFact
              label={tpay('pay.leave.recordedBy')}
              value={runtime.nameOf(leave.createdBy) ?? tpay('pay.attendance.someone')}
            />
          </dl>
        )}
        {notes.length === 0 && onAddClock === null ? null : (
          <div className="flex items-center justify-between gap-4">
            {notes.length === 0 ? null : (
              <ul className="flex flex-col gap-1">
                {notes.map((note) => (
                  <li
                    key={note}
                    className="flex items-center gap-2 text-body font-semibold text-warning"
                  >
                    <TriangleAlert size={16} aria-hidden className="shrink-0" />
                    {note}
                  </li>
                ))}
              </ul>
            )}
            {onAddClock === null ? null : (
              <Button
                label={tpay(
                  person.unclosed ? 'pay.correction.unclosedAction' : 'pay.correction.add',
                )}
                variant="text"
                size="sm"
                edge={notes.length === 0 ? 'start' : 'end'}
                className="shrink-0"
                onClick={onAddClock}
                data-testid={`${testId}.addClock`}
              />
            )}
          </div>
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-4">
          {person.clocks.map((clock) => (
            <figure
              key={clock.id}
              className="flex flex-col gap-2"
              data-testid={`${testId}.clock.${clock.id}`}
            >
              <figcaption className="flex flex-col">
                <span className="text-small text-text-muted">{clockLabel(clock)}</span>
                <span
                  className={
                    clock.added !== null
                      ? 'text-small break-words text-text-muted'
                      : clock.distance?.far === true
                        ? 'text-body font-semibold text-warning'
                        : 'text-body font-semibold text-text'
                  }
                >
                  {placeText(clock, runtime.nameOf)}
                </span>
              </figcaption>
              {clock.added === null || onAddClock === null ? null : (
                <Button
                  label={tpay('pay.leave.remove')}
                  variant="dangerText"
                  size="sm"
                  edge="start"
                  className="self-start"
                  busy={dropper.runner.busy}
                  onClick={() => setDropping(clock)}
                  data-testid={`${testId}.dropClock.${clock.id}`}
                />
              )}
              {clock.photo === null ? null : (
                <button
                  type="button"
                  aria-label={`${tpay('pay.attendance.photo')}: ${clockLabel(clock)}`}
                  onClick={() => setZoomed(photos.findIndex((photo) => photo.id === clock.id))}
                  className="h-40 w-full cursor-zoom-in overflow-hidden rounded-sm border border-border bg-surface-alt"
                  data-testid={`${testId}.photo.${clock.id}`}
                >
                  <ClockPhotoFace photo={clock.photo} alt={clockLabel(clock)} />
                </button>
              )}
            </figure>
          ))}
        </div>
      </div>
      <ConfirmDialog
        open={dropping !== null}
        title={tpay('pay.correction.removeTitle', { time: formatTime(dropping?.at ?? 0) })}
        message={tpay('pay.correction.removeMessage')}
        confirmLabel={tpay('pay.correction.removeConfirm')}
        cancelLabel={tpay('pay.correction.removeKeep')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (dropping !== null) dropper.remove(dropping);
          setDropping(null);
        }}
        onCancel={() => setDropping(null)}
        testId={`${testId}.dropConfirm`}
      />
      {leave === null ? null : (
        <ConfirmDialog
          open={confirming}
          title={tpay('pay.leave.removeTitle', { kind: leaveKindText(leave.kind) })}
          message={leaveRemoveText(leave)}
          confirmLabel={tpay('pay.leave.removeConfirm')}
          cancelLabel={tpay('pay.leave.removeKeep')}
          closeLabel={t('core.action.close')}
          destructive
          onConfirm={() => {
            setConfirming(false);
            remover.remove(leave);
          }}
          onCancel={() => setConfirming(false)}
          testId={`${testId}.removeConfirm`}
        />
      )}
      <ClockPhotoViewer
        photos={photos}
        index={zoomed}
        onIndexChange={setZoomed}
        onClose={() => setZoomed(null)}
        group={`${person.name} · ${dayHeading(day)}`}
        load={runtime.loadThumbnail}
      />
    </Dialog>
  );
}

function LeaveFact({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}): React.JSX.Element {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-small text-text-muted">{label}</dt>
      <dd className="text-body font-semibold break-words text-text">{value}</dd>
    </div>
  );
}

function clockLabel(clock: ClockRow): string {
  return tpay(clock.kind === 'in' ? 'pay.clock.inAt' : 'pay.clock.outAt', {
    time: formatTime(clock.at),
  });
}

function photoLabels(): { readonly unavailable: string; readonly mismatch: string } {
  return {
    unavailable: tpay('pay.attendance.photoUnavailable'),
    mismatch: tpay('pay.attendance.photoMismatch'),
  };
}

function ClockPhotoFace({
  photo,
  alt,
}: {
  readonly photo: MediaRef;
  readonly alt: string;
}): React.JSX.Element {
  const runtime = usePayRuntime();
  const state = useThumbnailState(runtime.loadThumbnail, capturedThumbnailRef(photo));
  return <PhotoFace state={state} labels={photoLabels()} alt={alt} />;
}

function ClockPhotoViewer({
  photos,
  index,
  onIndexChange,
  onClose,
  group,
  load,
}: {
  readonly photos: readonly (ClockRow & { photo: MediaRef })[];
  readonly index: number | null;
  readonly onIndexChange: (index: number) => void;
  readonly onClose: () => void;
  readonly group: string;
  readonly load: ReturnType<typeof usePayRuntime>['loadThumbnail'];
}): React.JSX.Element {
  // Only the photo open is loaded large.
  const open = index === null ? null : (photos[index] ?? null);
  const state = useThumbnailState(load, open === null ? null : capturedThumbnailRef(open.photo));
  return (
    <PhotoViewer
      photos={photos.map((clock) => ({
        key: clock.id,
        caption: clockLabel(clock),
        group,
        state: clock.id === open?.id ? state : { kind: 'loading' },
      }))}
      index={index}
      onIndexChange={onIndexChange}
      onClose={onClose}
      labels={{
        ...photoLabels(),
        close: t('core.action.close'),
        previous: tpay('pay.attendance.photoPrevious'),
        next: tpay('pay.attendance.photoNext'),
        download: tpay('pay.attendance.photoDownload'),
        position: (at, total) => tpay('pay.attendance.photoPosition', { index: at, total }),
      }}
    />
  );
}

// ── leave ──────────────────────────────────────────────────────────────────────────────────────

/** "Catat cuti atau izin": whose, which kind, from which day and for how many days, and why. */
function LeaveDialog({
  now,
  start,
  people,
  onClose,
  onDone,
}: {
  readonly now: () => number;
  readonly start: LeaveStartWith;
  readonly people: readonly PayPerson[];
  readonly onClose: () => void;
  readonly onDone: (leave: { readonly kind: LeaveKind; readonly name: string }) => void;
}): React.JSX.Element {
  const form = useLeaveForm(start, people, now, onDone);
  const testId = 'pay.attendance.desk.leaveForm';
  return (
    <TaskDialog
      title={
        start.userId === null || form.name === null
          ? tpay('pay.leave.title')
          : tpay('pay.leave.titleFor', { name: form.name })
      }
      runner={form.runner}
      dirty={form.dirty}
      discard={{
        title: tpay('pay.discard.title'),
        message: tpay('pay.discard.message'),
        confirm: tpay('pay.discard.confirm'),
        keep: tpay('pay.discard.keep'),
      }}
      onClose={onClose}
      submitLabel={tpay('pay.leave.save')}
      onSubmit={form.submit}
      submitDisabled={form.missing !== null}
      hint={form.missing === null ? null : tpay(form.missing)}
      testId={testId}
    >
      {start.userId === null ? (
        <fieldset className="flex flex-col gap-2" data-testid={`${testId}.people`}>
          <legend className="mb-1 text-small font-semibold text-text">
            {tpay('pay.leave.person')}
          </legend>
          <PickList
            options={people.map((person) => ({ id: person.id, title: person.name }))}
            value={form.userId}
            onChange={form.setUserId}
            label={tpay('pay.leave.person')}
            searchHint={tpay('pay.leave.personSearch')}
            testId={`${testId}.person`}
          />
        </fieldset>
      ) : null}
      <div role="group" aria-label={tpay('pay.leave.kindLabel')}>
        <p className="mb-2 text-small font-semibold text-text">{tpay('pay.leave.kindLabel')}</p>
        <Segmented<LeaveKind>
          label={tpay('pay.leave.kindLabel')}
          options={LEAVE_KINDS.map((kind) => ({ value: kind, label: leaveKindText(kind) }))}
          value={form.kind}
          onChange={form.setKind}
          testId={`${testId}.kind`}
        />
        <p className="mt-2 text-small text-text-muted">{tpay('pay.leave.noPay')}</p>
      </div>
      <div className="flex flex-col gap-4">
        <div role="group" aria-label={tpay(form.byHours ? 'pay.leave.onDay' : 'pay.leave.from')}>
          <p className="mb-2 text-small font-semibold text-text">
            {tpay(form.byHours ? 'pay.leave.onDay' : 'pay.leave.from')}
          </p>
          <Segmented
            label={tpay(form.byHours ? 'pay.leave.onDay' : 'pay.leave.from')}
            options={LEAVE_STARTS.map((from) => ({
              value: from,
              label: tpay(
                from === 'today'
                  ? 'pay.leave.today'
                  : from === 'yesterday'
                    ? 'pay.leave.yesterday'
                    : 'pay.leave.otherDay',
              ),
            }))}
            value={form.from}
            onChange={form.setFrom}
            testId={`${testId}.from`}
          />
          {form.from === 'other' ? (
            <div className="mt-2">
              <DayField
                label={tpay('pay.leave.dateField')}
                value={form.fromOther}
                onChange={form.setFromOther}
                now={Date.now()}
                testId={`${testId}.date`}
              />
            </div>
          ) : null}
        </div>
        {form.offersHours ? (
          <div role="group" aria-label={tpay('pay.leave.span')}>
            <p className="mb-2 text-small font-semibold text-text">{tpay('pay.leave.span')}</p>
            <Segmented<LeaveSpan>
              label={tpay('pay.leave.span')}
              options={LEAVE_SPANS.map((span) => ({
                value: span,
                label: tpay(`pay.leave.spanOf.${span}`),
              }))}
              value={form.span}
              onChange={form.setSpan}
              testId={`${testId}.span`}
            />
          </div>
        ) : null}
        {form.byHours ? (
          <div className="flex flex-wrap items-start gap-4">
            <TextField
              label={tpay('pay.leave.fromTime')}
              placeholder={tpay('pay.correction.timePlaceholder')}
              value={form.fromTime}
              onChange={(event) => form.setFromTime(event.target.value)}
              error={form.badFrom ? tpay('pay.correction.badTime') : undefined}
              inputMode="numeric"
              maxLength={5}
              autoComplete="off"
              className="w-40"
              data-testid={`${testId}.fromTime`}
            />
            <TextField
              label={tpay('pay.leave.toTime')}
              placeholder={tpay('pay.leave.toPlaceholder')}
              value={form.toTime}
              onChange={(event) => form.setToTime(event.target.value)}
              error={form.badTo ? tpay('pay.leave.badHours') : undefined}
              inputMode="numeric"
              maxLength={5}
              autoComplete="off"
              className="w-40"
              data-testid={`${testId}.toTime`}
            />
          </div>
        ) : (
          <TextField
            label={tpay('pay.leave.days')}
            value={form.daysText}
            onChange={(event) => form.setDaysText(event.target.value)}
            suffix={tpay('pay.leave.daysUnit')}
            hint={form.until === null ? undefined : tpay('pay.leave.until', { date: form.until })}
            error={form.missing === 'pay.leave.badDays' ? tpay(form.missing) : undefined}
            inputMode="numeric"
            maxLength={2}
            autoComplete="off"
            className="w-40"
            data-testid={`${testId}.days`}
          />
        )}
      </div>
      <TextField
        label={tpay('pay.leave.note')}
        value={form.note}
        onChange={(event) => form.setNote(event.target.value)}
        maxLength={MAX_LEAVE_NOTE}
        autoComplete="off"
        data-testid={`${testId}.note`}
      />
    </TaskDialog>
  );
}

// ── the owner's setting ────────────────────────────────────────────────────────────────────────

/** The store's start time and spot; on the PC the spot is pasted from a map. */
function AttendanceSettingDialog({
  current,
  hours,
  onClose,
}: {
  readonly current: AttendanceSetting;
  readonly hours: StoreHoursRecord;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = useAttendanceForm(current, hours, onClose);
  const testId = 'pay.attendance.desk.setting';
  return (
    <TaskDialog
      title={tpay('pay.attendanceSet.title')}
      runner={form.runner}
      dirty={form.dirty}
      discard={{
        title: tpay('pay.discard.title'),
        message: tpay('pay.discard.message'),
        confirm: tpay('pay.discard.confirm'),
        keep: tpay('pay.discard.keep'),
      }}
      onClose={onClose}
      submitLabel={tpay('pay.attendanceSet.save')}
      onSubmit={form.submit}
      submitDisabled={form.problem !== null || !form.dirty}
      testId={testId}
    >
      <div className="flex flex-wrap items-start gap-4">
        <TextField
          label={tpay('pay.attendanceSet.start')}
          placeholder={tpay('pay.attendanceSet.startPlaceholder')}
          value={form.start}
          onChange={(event) => form.setStart(event.target.value)}
          error={form.problem === 'pay.attendanceSet.badStart' ? tpay(form.problem) : undefined}
          inputMode="numeric"
          autoComplete="off"
          className="w-40"
          data-testid={`${testId}.start`}
        />
        <TextField
          label={tpay('pay.attendanceSet.grace')}
          value={form.grace}
          onChange={(event) => form.setGrace(event.target.value)}
          error={form.problem === 'pay.attendanceSet.badGrace' ? tpay(form.problem) : undefined}
          suffix={tpay('pay.attendanceSet.graceUnit')}
          inputMode="numeric"
          autoComplete="off"
          className="w-48"
          data-testid={`${testId}.grace`}
        />
        {form.startNote === null ? null : (
          <p className="basis-full text-small text-text-muted" data-testid={`${testId}.others`}>
            {form.startNote}
          </p>
        )}
      </div>
      <TextField
        label={tpay('pay.attendanceSet.spot')}
        labelAside={
          form.mapUrl === null ? undefined : (
            <ButtonLink
              edge="end"
              label={tpay('pay.attendance.seeMap')}
              href={form.mapUrl}
              target="_blank"
              rel="noopener"
              variant="text"
              size="sm"
              icon={MapPin}
              data-testid={`${testId}.map`}
            />
          )
        }
        hint={tpay('pay.attendanceSet.spotHint')}
        placeholder={tpay('pay.attendanceSet.spotPlaceholder')}
        value={form.spot}
        onChange={(event) => form.setSpot(event.target.value)}
        error={
          form.problem === 'pay.attendanceSet.badSpot' ||
          form.problem === 'pay.attendanceSet.spotAbroad'
            ? tpay(form.problem)
            : undefined
        }
        autoComplete="off"
        data-testid={`${testId}.spot`}
      />
      <p className="text-small text-text-muted">
        {tpay('pay.attendance.spotLine', { distance: distanceText(FAR_METERS) })}
      </p>
    </TaskDialog>
  );
}
