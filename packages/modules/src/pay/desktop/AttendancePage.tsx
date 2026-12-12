// Attendance on the counter PC ("Absen", owner decision 2026-12-10): a dialog that clocks the
// signed-in person in or out with a photo from the PC's camera (the PC has no place, so none is
// kept and nothing is flagged for it); and for the owners, Absensi under Kas, with who came late
// this month, each day's clocks in a table, their photos, and the store's start time and spot. The
// rules and copy are the phone's (../attendance-view.tsx).
import { formatTime, t } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import {
  Button,
  ButtonLink,
  Chip,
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
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock,
  MapPin,
  TriangleAlert,
  UserCheck,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import { ActionError, QueryPanel, TaskDialog } from '../../screen-kit/desktop/index.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import { capturedThumbnailRef, useThumbnailState } from '../../screen-kit/index.js';
import { tableView, useTableView } from '../../screen-kit/table-view.js';

import {
  clockTimes,
  dayHeading,
  dayNotes,
  distanceText,
  durationText,
  filterEmpty,
  filterOptions,
  flagNotes,
  lateText,
  tallyText,
  placeText,
  spotLine,
  startLine,
  useAttendance,
  useAttendanceForm,
  useClock,
  type AttendanceDay,
  type AttendanceFilter,
  type AttendanceRow,
  type DayCheck,
  type PersonDay,
} from '../attendance-view.js';
import { FAR_METERS } from '../attendance.js';
import type { AttendanceSetting, ClockRow } from '../attendance-queries.js';
import { tpay } from '../i18n.js';
import { usePayRuntime } from '../runtime.js';
import { monthText } from '../statement-view.js';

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
  const runtime = usePayRuntime();
  const clock = useClock(now);
  const { today, mine, people, next, phase, runner } = clock;
  const setting = today.status === 'ready' ? today.data.setting : null;
  const start = setting === null ? null : startLine(setting);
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
      submitLabel={tpay(next === 'in' ? 'pay.clock.in' : 'pay.clock.out')}
      onSubmit={clock.clock}
      submitDisabled={phase !== 'idle' || today.status !== 'ready'}
      hint={phase === 'locating' ? tpay('pay.clock.locating') : null}
      summary={<span className="text-small text-text-muted">{tpay('pay.clock.hintPc')}</span>}
      testId={testId}
    >
      <QueryPanel query={today} onRetry={clock.retry}>
        {() => (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-1">
              <p className="text-heading font-semibold text-text" data-testid={`${testId}.status`}>
                {mine === null || clockTimes(mine) === ''
                  ? tpay('pay.clock.notYet')
                  : clockTimes(mine)}
              </p>
              {mine !== null && mine.late > 0 ? (
                <p className="text-body text-warning-text" data-testid={`${testId}.late`}>
                  {lateText(mine.late)}
                </p>
              ) : null}
              {start === null || mine !== null ? null : (
                <p className="text-body text-text-muted">{start}</p>
              )}
            </div>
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
  /** Where the page sits under Kas: the place above it. */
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
  const [notice, setNotice] = useState<string | null>(null);
  const testId = 'pay.attendance.desk';
  const columns = useMemo(() => attendanceColumns(), []);
  const start = setting === null ? null : startLine(setting);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <PageHeader
        title={tpay('pay.attendance.title')}
        trail={trail}
        trailLabel={t('core.nav.trail')}
        actions={
          attendance.canSet && setting !== null ? (
            <Button
              label={tpay(start === null ? 'pay.attendance.setup' : 'pay.attendanceSet.title')}
              icon={CalendarClock}
              variant={start === null ? 'primary' : undefined}
              onClick={() => setSetOpen(true)}
              data-testid={`${testId}.set`}
            />
          ) : null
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
            {start ?? tpay('pay.attendance.noStart')}
          </span>
        )}
        {setting === null ? null : (
          <span className="text-body text-text-muted" data-testid={`${testId}.spot`}>
            {spotLine(setting)}
          </span>
        )}
        {notice === null ? null : (
          <span
            role="status"
            className="flex items-center gap-1 text-body text-success-text"
            data-testid={`${testId}.notice`}
          >
            <CircleCheck size={16} aria-hidden className="shrink-0" />
            {notice}
          </span>
        )}
      </div>
      {read.status === 'ready' && setting?.startMinutes != null ? (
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
                <span className="whitespace-nowrap text-body font-semibold text-warning-text">
                  {tallyText(tally)}
                </span>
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
          empty={
            <StatePanel
              icon={UserCheck}
              title={filterEmpty(attendance.filter)}
            />
          }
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
          onChecked={() => {
            setOpened(null);
            setNotice(tpay('pay.attendance.checked'));
          }}
        />
      )}
      {setOpen && setting !== null ? (
        <AttendanceSettingDialog current={setting} onClose={() => setSetOpen(false)} />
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
      accessorFn: (row) => row.person.far.length + row.person.open.length,
      header: tpay('pay.attendance.col.notes'),
      enableSorting: false,
      meta: { track: 'minmax(200px, 2fr)', fold: 1 },
      cell: ({ row: { original: row } }) => (
        <span className="flex flex-col gap-1">
          {flagNotes(row.person).map((note) => (
            <span key={note} className="flex items-center gap-1 text-body text-warning-text">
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
}: {
  readonly day: AttendanceDay;
  readonly person: PersonDay;
  readonly dayCheck: DayCheck;
  readonly onClose: () => void;
  readonly onChecked: () => void;
}): React.JSX.Element {
  const check = dayCheck.check(person, onChecked);
  const [zoomed, setZoomed] = useState<number | null>(null);
  const runtime = usePayRuntime();
  const photos = person.clocks.filter(
    (clock): clock is ClockRow & { photo: MediaRef } => clock.photo !== null,
  );
  const notes = dayNotes(person);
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
        check === null ? undefined : (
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
        )
      }
      testId={testId}
    >
      <div className="flex flex-col gap-4 pb-4">
        <ActionError errorCode={dayCheck.runner.errorCode} onDismiss={dayCheck.runner.clearError} />
        {notes.length === 0 ? null : (
          <ul className="flex flex-col gap-1">
            {notes.map((note) => (
              <li
                key={note}
                className="flex items-center gap-2 text-body font-semibold text-warning-text"
              >
                <TriangleAlert size={16} aria-hidden className="shrink-0" />
                {note}
              </li>
            ))}
          </ul>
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
                    clock.distance?.far === true
                      ? 'text-body font-semibold text-warning-text'
                      : 'text-body font-semibold text-text'
                  }
                >
                  {placeText(clock)}
                </span>
              </figcaption>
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

// ── the owner's setting ────────────────────────────────────────────────────────────────────────

/** The store's start time and spot; on the PC the spot is pasted from a map. */
function AttendanceSettingDialog({
  current,
  onClose,
}: {
  readonly current: AttendanceSetting;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = useAttendanceForm(current, onClose);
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
      </div>
      <TextField
        label={tpay('pay.attendanceSet.spot')}
        labelAside={
          form.mapUrl === null ? undefined : (
            <ButtonLink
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
      <p className="text-small text-text-muted">{tpay('pay.attendance.spotLine', { distance: distanceText(FAR_METERS) })}</p>
    </TaskDialog>
  );
}
