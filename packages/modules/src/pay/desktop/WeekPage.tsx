// "Jadwal" on the PC: the whole store's week in one table, a person on each row and a day in each
// column, over who is there for the repairs and for the sales. A day pressed is changed from there,
// for that date or every such weekday; a name pressed opens that person's whole week. What it shows
// and the rules are the phone's (../week-board-view.tsx).
import { t } from '@bolusi/i18n';
import {
  Avatar,
  Button,
  ConfirmDialog,
  Dialog,
  OverflowText,
  PageHeader,
  Segmented,
  StatePanel,
  TextField,
  Tooltip,
  type Crumb,
} from '@bolusi/ui-web';
import {
  CalendarClock,
  CalendarPlus,
  Check,
  CalendarOff,
  ShoppingBag,
  TriangleAlert,
  Users,
  Wrench,
} from 'lucide-react';
import { useState } from 'react';

import { ActionError, QueryPanel, TaskDialog } from '../../screen-kit/desktop/index.js';
import { PeriodStepper } from '../../screen-kit/desktop/period-stepper.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { hoursText, leaveDaysText, leaveKindText } from '../attendance-days.js';
import type { LeaveRow } from '../attendance-queries.js';
import { leaveRemoveText, startLine } from '../attendance-view.js';
import { tpay } from '../i18n.js';
import { useLeaveRemove, type LeaveStartWith } from '../leave-form.js';
import { usePayRuntime, type PayPerson } from '../runtime.js';
import type { PersonSchedule } from '../schedule-form.js';
import {
  cellChanged,
  cellNote,
  cellText,
  DAY_SCOPES,
  gapTexts,
  leaveOf,
  sideText,
  sidesText,
  uncovered,
  useDayForm,
  useWeekBoard,
  weekDayDate,
  weekDayHeading,
  weekDayName,
  type DayPicked,
  type DayScope,
  type DaySide,
  type WeekCell,
  type WeekDay,
  type WeekRow,
} from '../week-board-view.js';
import { AttendanceSettingDialog, LeaveDialog, LeaveFact } from './AttendancePage.js';
import { discardCopy, EndField, ScheduleDialog } from './attendance-dialogs.js';

const testId = 'pay.week.desk';

const classes = (...names: readonly string[]): string =>
  names.filter((name) => name !== '').join(' ');

export interface WeekPageProps {
  readonly now: () => number;
  /** Where the page sits in Tim: the place above it. */
  readonly trail?: readonly Crumb[] | undefined;
}

type Opened =
  | { readonly kind: 'day'; readonly picked: DayPicked }
  | { readonly kind: 'seen'; readonly person: PayPerson; readonly leave: LeaveRow }
  | { readonly kind: 'leave'; readonly start: LeaveStartWith }
  | { readonly kind: 'week'; readonly picked: PersonSchedule }
  | { readonly kind: 'start' };

export function WeekPage({ now, trail }: WeekPageProps): React.JSX.Element {
  const week = useWeekBoard(now);
  const { board, setting } = week;
  const [opened, setOpened] = useState<Opened | null>(null);
  const { note, say } = useDoneNote();
  const close = (): void => setOpened(null);
  const done = (notice: string): void => {
    close();
    say(notice);
    week.retry();
  };
  const open = (row: WeekRow, cell: WeekCell): void => {
    const picked = week.dayOf(row, cell);
    const leave = leaveOf(picked);
    setOpened(
      leave === null ? { kind: 'day', picked } : { kind: 'seen', person: row.person, leave },
    );
  };
  const start = setting === null ? null : startLine(setting, week.starts);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <PageHeader
        title={tpay('pay.week.title')}
        trail={trail}
        trailLabel={t('core.nav.trail')}
        actions={
          week.others.length === 0 ? null : (
            <Button
              label={tpay('pay.leave.add')}
              icon={CalendarPlus}
              onClick={() => setOpened({ kind: 'leave', start: { userId: null, day: null } })}
              data-testid={`${testId}.leave`}
            />
          )
        }
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 pb-3">
        <div className="flex items-center gap-2">
          <PeriodStepper
            previous={{
              label: tpay('pay.week.previous'),
              go: week.previous,
              testId: `${testId}.previous`,
            }}
            next={{ label: tpay('pay.week.next'), go: week.next, testId: `${testId}.next` }}
          >
            <span
              className="min-w-36 whitespace-nowrap text-center text-body font-semibold text-text"
              data-testid={`${testId}.period`}
            >
              {week.period}
            </span>
          </PeriodStepper>
          {week.isThisWeek ? null : (
            <Button
              label={tpay('pay.week.thisWeek')}
              size="sm"
              onClick={week.toThisWeek}
              data-testid={`${testId}.thisWeek`}
            />
          )}
        </div>
        {setting === null ? null : (
          <span className="flex items-center gap-1 text-body text-text-muted">
            {start ?? tpay('pay.schedule.noStoreStart')}
            {start === null && week.canSetStart ? (
              <Button
                label={tpay('pay.week.startSetup')}
                variant="text"
                size="sm"
                onClick={() => setOpened({ kind: 'start' })}
                data-testid={`${testId}.start`}
              />
            ) : null}
          </span>
        )}
      </div>
      {note === null ? null : (
        <p className="px-6 pb-3 text-body text-text" role="status" data-testid={`${testId}.notice`}>
          {note}
        </p>
      )}
      {board === null ? (
        <QueryPanel query={week.read} onRetry={week.retry}>
          {() => null}
        </QueryPanel>
      ) : board.rows.length === 0 ? (
        <StatePanel icon={Users} title={tpay('pay.week.empty')} />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto border-t border-border pb-6">
          <table className="w-full min-w-[640px] table-fixed border-separate border-spacing-0">
            <colgroup>
              <col className="w-[23%]" />
              {board.days.map((one) => (
                <col key={one.day} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th
                  scope="col"
                  className="sticky left-0 top-0 z-20 border-b border-border bg-surface pr-3 pl-6 py-2 text-left text-small font-semibold text-text-muted"
                >
                  {tpay('pay.week.person')}
                </th>
                {board.days.map((one) => (
                  <DayHead key={one.day} one={one} today={week.today} now={now()} />
                ))}
              </tr>
            </thead>
            <tbody>
              {board.sides.map((side) => (
                <tr key={side} data-testid={`${testId}.side.${side}`}>
                  <th
                    scope="row"
                    className="sticky left-0 z-10 border-b border-border bg-surface-alt py-2 pr-3 pl-6 text-left text-body font-semibold text-text"
                  >
                    <span className="flex items-center gap-2">
                      {side === 'repair' ? (
                        <Wrench size={16} aria-hidden className="shrink-0 text-text-muted" />
                      ) : (
                        <ShoppingBag size={16} aria-hidden className="shrink-0 text-text-muted" />
                      )}
                      {sideText(side)}
                    </span>
                  </th>
                  {board.days.map((one) => (
                    <SideCell key={one.day} one={one} side={side} past={one.day < week.today} />
                  ))}
                </tr>
              ))}
              {board.rows.map((row) => (
                <tr key={row.person.id} data-testid={`${testId}.row.${row.person.id}`}>
                  <PersonHead
                    row={row}
                    own={week.isOwn(row)}
                    onOpen={
                      week.keeps(row)
                        ? () => setOpened({ kind: 'week', picked: week.scheduleOf(row) })
                        : null
                    }
                  />
                  {row.cells.map((cell, index) => (
                    <PersonCell
                      key={cell.day}
                      cell={cell}
                      closed={board.days[index]?.closed === true}
                      today={week.today}
                      now={now()}
                      says={tpay('pay.week.change', {
                        name: row.person.name,
                        date: weekDayHeading(cell.day, now()),
                        text: cellText(cell),
                      })}
                      onOpen={week.changes(row, cell) ? () => open(row, cell) : null}
                      testId={`${testId}.cell.${row.person.id}.${cell.day}`}
                    />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {opened?.kind === 'day' ? (
        <DayDialog
          picked={opened.picked}
          now={now}
          onClose={close}
          onDone={done}
          onLeave={() =>
            setOpened({
              kind: 'leave',
              start: {
                userId: opened.picked.person.id,
                day: opened.picked.cell.day,
                ...(opened.picked.cell.leave === null ? {} : { change: opened.picked.cell.leave }),
              },
            })
          }
          onWeek={() => setOpened({ kind: 'week', picked: opened.picked })}
        />
      ) : null}
      {opened?.kind === 'seen' ? (
        <LeaveSeenDialog
          person={opened.person}
          leave={opened.leave}
          onClose={close}
          onChange={() =>
            setOpened({
              kind: 'leave',
              start: { userId: opened.person.id, day: null, change: opened.leave },
            })
          }
          onDone={done}
        />
      ) : null}
      {opened?.kind === 'leave' ? (
        <LeaveDialog
          now={now}
          start={opened.start}
          people={week.others}
          onClose={close}
          onDone={done}
        />
      ) : null}
      {opened?.kind === 'week' ? (
        <ScheduleDialog
          picked={opened.picked}
          storeStarts={week.starts}
          onClose={close}
          onDone={done}
          testId={`${testId}.week`}
        />
      ) : null}
      {opened?.kind === 'start' && setting !== null && week.hours !== null ? (
        <AttendanceSettingDialog
          current={setting}
          hours={week.hours}
          onClose={() => {
            close();
            week.retry();
          }}
        />
      ) : null}
    </div>
  );
}

function DayHead({
  one,
  today,
  now,
}: {
  readonly one: WeekDay;
  readonly today: string;
  readonly now: number;
}): React.JSX.Element {
  const isToday = one.day === today;
  return (
    <th
      scope="col"
      aria-current={isToday ? 'date' : undefined}
      className={classes(
        'sticky top-0 z-10 border-b border-l border-border px-2 py-2 text-left align-top',
        isToday ? 'bg-info-bg' : 'bg-surface',
      )}
    >
      <span
        className={classes(
          'block text-body font-semibold',
          isToday ? 'text-info' : one.day < today ? 'text-text-muted' : 'text-text',
        )}
      >
        {weekDayName(one.day)}
      </span>
      <span className="block text-small font-normal text-text-muted">
        {isToday ? tpay('pay.week.today') : weekDayDate(one.day, now)}
      </span>
      {one.closed ? (
        <span className="block text-small font-normal text-text-muted">
          {tpay('pay.week.closed')}
        </span>
      ) : null}
    </th>
  );
}

/** How many people a side has that day: nobody, or hours with nobody, stands out. */
function SideCell({
  one,
  side,
  past,
}: {
  readonly one: WeekDay;
  readonly side: DaySide;
  readonly past: boolean;
}): React.JSX.Element {
  const box = 'border-b border-l border-border px-2 py-2 align-middle text-small';
  if (one.closed) return <td className={classes(box, 'bg-surface-alt text-text-muted')}>–</td>;
  const none = uncovered(one, side);
  const gaps = gapTexts(one, side);
  const count = tpay('pay.week.people', { count: one.present[side] ?? 0 });
  if (!none && gaps.length === 0) {
    return (
      <td className={classes(box, 'bg-surface-alt', past ? 'text-text-muted' : 'text-text')}>
        <span className="flex items-start gap-1">
          <Check
            size={14}
            aria-hidden
            className={classes('mt-[3px] shrink-0', past ? 'text-text-muted' : 'text-success')}
          />
          <span className="max-[960px]:hidden">{count}</span>
          <span className="min-[961px]:hidden">{one.present[side] ?? 0}</span>
        </span>
      </td>
    );
  }
  return (
    <td
      className={classes(
        box,
        past
          ? 'bg-surface-alt text-text-muted'
          : none
            ? 'bg-danger-bg font-semibold text-on-danger-bg'
            : 'bg-warning-bg font-semibold text-warning',
      )}
      data-testid={`${testId}.bare.${side}.${one.day}`}
    >
      <span className="flex items-start gap-1">
        <TriangleAlert size={14} aria-hidden className="mt-[3px] shrink-0 max-[960px]:hidden" />
        <span className="min-w-0">
          {none
            ? tpay('pay.week.nobody')
            : gaps.map((hours) => (
                <span key={hours} className="block">
                  <Hours text={tpay('pay.week.gap', { hours })} />
                </span>
              ))}
        </span>
      </span>
    </td>
  );
}

/** "08.00 – 15.00" in a narrow cell: the second time keeps its dash on the line it moves to. */
function Hours({ text }: { readonly text: string }): React.JSX.Element {
  const dash = text.indexOf('–');
  // A dash alone is a day with nothing to say.
  if (dash <= 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, dash)}
      <span className="whitespace-nowrap">{text.slice(dash)}</span>
    </>
  );
}

function PersonHead({
  row,
  own,
  onOpen,
}: {
  readonly row: WeekRow;
  /** The reader's own row, which someone else sets. */
  readonly own: boolean;
  readonly onOpen: (() => void) | null;
}): React.JSX.Element {
  const { id, name } = row.person;
  const sides = [own ? tpay('pay.week.you') : null, sidesText(row.sides)]
    .filter((part) => part !== null)
    .join(' · ');
  const body = (
    <>
      {/* In a narrow window the name needs its room more than the face does. */}
      <Avatar userId={id} name={name} size={28} className="max-[960px]:hidden" />
      <span className="flex min-w-0 flex-col">
        <OverflowText text={name} className="text-body font-semibold text-text" />
        {sides === '' ? null : (
          <span className="text-small font-normal text-text-muted">{sides}</span>
        )}
      </span>
      {onOpen === null ? null : (
        <CalendarClock
          size={16}
          aria-hidden
          className="ml-auto shrink-0 text-text-muted max-[960px]:hidden"
        />
      )}
    </>
  );
  const box = 'flex h-full w-full items-center gap-2 py-2 pr-3 pl-6 text-left';
  return (
    <th scope="row" className="sticky left-0 z-10 h-px border-b border-border bg-surface p-0">
      {onOpen === null ? (
        <span className={box}>{body}</span>
      ) : (
        <button
          type="button"
          onClick={onOpen}
          aria-label={tpay('pay.schedule.titleWeek', { name })}
          className={classes(box, 'cursor-pointer hover:bg-surface-alt')}
          data-testid={`${testId}.person.${id}`}
        >
          {body}
        </button>
      )}
    </th>
  );
}

function PersonCell({
  cell,
  closed,
  today,
  now,
  says,
  onOpen,
  testId: id,
}: {
  readonly cell: WeekCell;
  readonly closed: boolean;
  readonly today: string;
  readonly now: number;
  /** What the day says and that it is changed here, for a screen reader. */
  readonly says: string;
  readonly onOpen: (() => void) | null;
  readonly testId: string;
}): React.JSX.Element {
  const note = cellNote(cell);
  const changed = cellChanged(cell, now);
  const past = cell.day < today;
  const tone = cell.state === 'works' && !closed ? 'bg-surface' : 'bg-surface-alt';
  const body = (
    <span className="flex min-w-0 flex-col">
      <span
        className={classes(
          'text-body tabular-nums',
          past || cell.state === 'none' || cell.state === 'off'
            ? 'text-text-muted'
            : 'font-semibold text-text',
        )}
      >
        {cell.state === 'leave' ? (
          <CalendarOff size={14} aria-hidden className="mr-1 inline-block align-[-2px]" />
        ) : null}
        <Hours text={cellText(cell)} />
      </span>
      {note === null ? null : <span className="text-small text-text">{note}</span>}
      {changed === null ? null : (
        <span className="text-small font-normal text-text-muted">{changed}</span>
      )}
    </span>
  );
  const box =
    'flex h-full min-h-12 w-full items-center rounded-sm px-2 py-1 text-left max-[960px]:px-1';
  // A day that can be changed stands out as a button; one only read is plain.
  return (
    <td
      className={classes('h-px border-b border-l border-border p-1', onOpen === null ? tone : '')}
    >
      {onOpen === null ? (
        <span className={box} data-testid={id}>
          {body}
        </span>
      ) : (
        <Tooltip label={tpay('pay.week.press')}>
          <button
            type="button"
            aria-label={says}
            onClick={onOpen}
            className={classes(
              box,
              tone,
              'cursor-pointer border border-border hover:border-primary hover:bg-info-bg',
            )}
            data-testid={id}
          >
            {body}
          </button>
        </Tooltip>
      )}
    </td>
  );
}

// ── one day ────────────────────────────────────────────────────────────────────────────────────

/** One person's day: at work or off, from when, and for that date or every such weekday. */
function DayDialog({
  picked,
  now,
  onClose,
  onDone,
  onLeave,
  onWeek,
}: {
  readonly picked: DayPicked;
  readonly now: () => number;
  readonly onClose: () => void;
  readonly onDone: (notice: string) => void;
  /** Records leave on that day, or opens the izin it holds. */
  readonly onLeave: () => void;
  /** Their whole week instead. */
  readonly onWeek: () => void;
}): React.JSX.Element {
  const form = useDayForm(picked, now, onDone);
  const note = cellNote(picked.cell);
  const id = `${testId}.day`;
  return (
    <TaskDialog
      title={form.title}
      description={form.heading}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={tpay('pay.schedule.save')}
      onSubmit={form.submit}
      submitDisabled={form.problem !== null || !form.dirty}
      hint={form.badTime || form.badEnd ? null : form.problem}
      testId={id}
    >
      {form.usually === null ? null : (
        <p className="text-body text-text-muted" data-testid={`${id}.usually`}>
          {form.usually}
        </p>
      )}
      <div role="group" aria-label={tpay('pay.week.status')}>
        <Segmented<'works' | 'off'>
          label={tpay('pay.week.status')}
          options={[
            { value: 'works', label: tpay('pay.week.works') },
            { value: 'off', label: tpay('pay.week.off') },
          ]}
          value={form.works ? 'works' : 'off'}
          onChange={(value) => form.setWorks(value === 'works')}
          testId={`${id}.status`}
        />
      </div>
      {form.works ? (
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <TextField
            label={tpay('pay.schedule.start')}
            value={form.time}
            onChange={(event) => form.setTime(event.target.value)}
            error={form.badTime ? tpay('pay.attendanceSet.badStart') : undefined}
            placeholder={tpay('pay.attendanceSet.startPlaceholder')}
            inputMode="numeric"
            maxLength={5}
            autoComplete="off"
            className="w-40"
            data-testid={`${id}.time`}
          />
          <EndField
            form={form}
            beside
            error={form.badEnd ? tpay('pay.schedule.badEnd') : undefined}
            testId={`${id}.end`}
          />
        </div>
      ) : null}
      <div role="group" aria-label={tpay('pay.week.applies')}>
        <p className="mb-1 question">{tpay('pay.week.applies')}</p>
        <Segmented<DayScope>
          label={tpay('pay.week.applies')}
          options={DAY_SCOPES.map((one) => ({ value: one, label: form.scopeText(one) }))}
          value={form.scope}
          onChange={form.setScope}
          testId={`${id}.scope`}
        />
      </div>
      <div className="flex flex-col items-start gap-1 border-t border-border pt-3">
        {note === null ? null : <p className="text-body text-text">{note}</p>}
        <div className="flex flex-wrap gap-x-4">
          <Button
            label={note === null ? tpay('pay.leave.add') : tpay('pay.week.changeLeave')}
            icon={CalendarPlus}
            variant="text"
            size="sm"
            edge="start"
            // What was typed would be lost: it is saved or given up first.
            disabled={form.dirty}
            onClick={onLeave}
            data-testid={`${id}.leave`}
          />
          <Button
            label={tpay('pay.week.wholeWeek')}
            icon={CalendarClock}
            variant="text"
            size="sm"
            edge="start"
            disabled={form.dirty}
            onClick={onWeek}
            data-testid={`${id}.week`}
          />
        </div>
      </div>
    </TaskDialog>
  );
}

/** A day of leave opened: what it is, changed or taken away from here. */
function LeaveSeenDialog({
  person,
  leave,
  onClose,
  onChange,
  onDone,
}: {
  readonly person: PayPerson;
  readonly leave: LeaveRow;
  readonly onClose: () => void;
  readonly onChange: () => void;
  readonly onDone: (notice: string) => void;
}): React.JSX.Element {
  const runtime = usePayRuntime();
  const remover = useLeaveRemove((removed) =>
    onDone(tpay('pay.leave.removed', { kind: leaveKindText(removed.kind) })),
  );
  const [confirming, setConfirming] = useState(false);
  const id = `${testId}.seen`;
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={person.name}
      closeLabel={t('core.action.close')}
      size="md"
      aside={
        <Button
          label={tpay('pay.leave.remove')}
          variant="dangerText"
          edge="start"
          busy={remover.runner.busy}
          onClick={() => setConfirming(true)}
          data-testid={`${id}.remove`}
        />
      }
      footer={
        <Button
          label={tpay('pay.leave.edit')}
          variant="secondary"
          onClick={onChange}
          data-testid={`${id}.change`}
        />
      }
      testId={id}
    >
      <div className="flex flex-col gap-4 pb-4">
        <ActionError errorCode={remover.runner.errorCode} onDismiss={remover.runner.clearError} />
        <dl className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-4">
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
      </div>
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
        testId={`${id}.removeConfirm`}
      />
    </Dialog>
  );
}
