// Absensi's smaller dialogs on the PC (owner decision 2026-12-24): a forgotten clock, asked for by
// whoever forgot it or added by whoever keeps Absensi, and each person's days off and start times.
// The rules and copy are the phone's (../clock-correction.tsx, ../schedule-form.tsx).
import { t } from '@bolusi/i18n';
import { ChipGrid, Dialog, Segmented, StatePanel, TextField } from '@bolusi/ui-web';
import { CalendarClock, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';

import { DayField } from '../../screen-kit/desktop/day-field.js';
import { QueryPanel, TaskDialog } from '../../screen-kit/desktop/index.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';

import { ATTENDANCE_KINDS, startTimeText, type AttendanceKind } from '../attendance.js';
import {
  CORRECTION_DAYS,
  MAX_CORRECTION_NOTE,
  useCorrectionForm,
  type CorrectionDay,
  type CorrectionStart,
} from '../clock-correction.js';
import { tpay } from '../i18n.js';
import type { PayPerson } from '../runtime.js';
import {
  START_MODES,
  WEEKDAYS,
  useScheduleForm,
  useSchedules,
  weekdayText,
  type PersonSchedule,
  type StartMode,
  type Weekday,
} from '../schedule-form.js';

function discardCopy() {
  return {
    title: tpay('pay.discard.title'),
    message: tpay('pay.discard.message'),
    confirm: tpay('pay.discard.confirm'),
    keep: tpay('pay.discard.keep'),
  };
}

const DAY_LABEL = {
  today: 'pay.leave.today',
  yesterday: 'pay.leave.yesterday',
  other: 'pay.leave.otherDay',
} as const satisfies Record<CorrectionDay, string>;

/** "Lupa absen": which clock, on which day, at what time, and why. */
export function CorrectionDialog({
  now,
  start,
  people,
  onClose,
  onDone,
  testId = 'pay.desk.correction',
}: {
  readonly now: () => number;
  readonly start: CorrectionStart;
  /** Whom to pick from, when it is opened for anyone. */
  readonly people?: readonly PayPerson[] | undefined;
  readonly onClose: () => void;
  /** Gets what happened, in words. */
  readonly onDone: (notice: string) => void;
  readonly testId?: string;
}): React.JSX.Element {
  const form = useCorrectionForm(start, now, onDone, people);
  return (
    <TaskDialog
      title={form.title}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={form.submitLabel}
      onSubmit={form.submit}
      submitDisabled={form.problem !== null}
      hint={form.problem}
      testId={testId}
    >
      {form.people === null ? null : (
        <fieldset className="flex flex-col gap-2" data-testid={`${testId}.people`}>
          <legend className="mb-1 text-small font-semibold text-text">
            {tpay('pay.leave.person')}
          </legend>
          <PickList
            options={form.people.map((person) => ({ id: person.id, title: person.name }))}
            value={form.userId}
            onChange={form.setUserId}
            label={tpay('pay.leave.person')}
            searchHint={tpay('pay.leave.personSearch')}
            testId={`${testId}.person`}
          />
        </fieldset>
      )}
      <div role="group" aria-label={tpay('pay.correction.kind')}>
        <p className="mb-2 text-small font-semibold text-text">{tpay('pay.correction.kind')}</p>
        <Segmented<AttendanceKind>
          label={tpay('pay.correction.kind')}
          options={ATTENDANCE_KINDS.map((kind) => ({
            value: kind,
            label: tpay(kind === 'in' ? 'pay.correction.in' : 'pay.correction.out'),
          }))}
          value={form.kind}
          onChange={form.setKind}
          testId={`${testId}.kind`}
        />
      </div>
      <div role="group" aria-label={tpay('pay.correction.day')}>
        <p className="mb-2 text-small font-semibold text-text">{tpay('pay.correction.day')}</p>
        <Segmented<CorrectionDay>
          label={tpay('pay.correction.day')}
          options={CORRECTION_DAYS.map((day) => ({ value: day, label: tpay(DAY_LABEL[day]) }))}
          value={form.on}
          onChange={form.setOn}
          testId={`${testId}.day`}
        />
        {form.on === 'other' ? (
          <div className="mt-2">
            <DayField
              label={tpay('pay.attendance.col.day')}
              value={form.other}
              onChange={form.setOther}
              now={form.to}
              min={form.from}
              max={form.to}
              testId={`${testId}.date`}
            />
          </div>
        ) : null}
      </div>
      <TextField
        label={tpay('pay.correction.time')}
        value={form.time}
        onChange={(event) => form.setTime(event.target.value)}
        placeholder={tpay('pay.correction.timePlaceholder')}
        inputMode="numeric"
        maxLength={5}
        autoComplete="off"
        autoFocus={form.people === null}
        className="w-48"
        data-testid={`${testId}.time`}
      />
      <TextField
        label={tpay('pay.correction.note')}
        value={form.note}
        onChange={(event) => form.setNote(event.target.value)}
        maxLength={MAX_CORRECTION_NOTE}
        autoComplete="off"
        data-testid={`${testId}.note`}
      />
    </TaskDialog>
  );
}

/** "Jadwal karyawan": everyone's days off and start, and one person's week opened from it. */
export function SchedulesDialog({
  people,
  storeStart,
  onClose,
  onDone,
  testId = 'pay.desk.schedule',
}: {
  readonly people: readonly PayPerson[];
  /** The store's start time, in minutes after midnight; null when none is set. */
  readonly storeStart: number | null;
  readonly onClose: () => void;
  /** Gets what happened, in words. */
  readonly onDone: (notice: string) => void;
  readonly testId?: string;
}): React.JSX.Element {
  const { read, rows, retry } = useSchedules(people);
  const [picked, setPicked] = useState<PersonSchedule | null>(null);
  if (picked !== null) {
    return (
      <ScheduleDialog
        picked={picked}
        storeStart={storeStart}
        onClose={() => setPicked(null)}
        onDone={(notice) => {
          onDone(notice);
          setPicked(null);
        }}
        testId={`${testId}.form`}
      />
    );
  }
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tpay('pay.schedule.title')}
      closeLabel={t('core.action.close')}
      size="md"
      testId={testId}
    >
      <QueryPanel query={read} onRetry={retry}>
        {() =>
          rows.length === 0 ? (
            <StatePanel icon={CalendarClock} title={tpay('pay.schedule.empty')} />
          ) : (
            <ul className="mb-4 flex flex-col divide-y divide-border rounded-sm border border-border">
              {rows.map((row) => (
                <li key={row.person.id}>
                  <button
                    type="button"
                    onClick={() => setPicked(row)}
                    className="flex w-full cursor-pointer items-center gap-3 px-3 py-2 text-left hover:bg-surface-alt"
                    data-testid={`${testId}.person.${row.person.id}`}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="break-words text-body font-semibold text-text">
                        {row.person.name}
                      </span>
                      <span className="break-words text-small text-text-muted">{row.text}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-text-muted" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )
        }
      </QueryPanel>
    </Dialog>
  );
}

const MODE_LABEL = {
  store: 'pay.schedule.modeStore',
  own: 'pay.schedule.modeOwn',
  perDay: 'pay.schedule.modePerDay',
} as const satisfies Record<StartMode, string>;

/** One person's week: which days they are off, then when they start on the others. */
function ScheduleDialog({
  picked,
  storeStart,
  onClose,
  onDone,
  testId,
}: {
  readonly picked: PersonSchedule;
  readonly storeStart: number | null;
  readonly onClose: () => void;
  readonly onDone: (notice: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  const form = useScheduleForm(picked, onDone);
  const dayOptions = useMemo(
    () => WEEKDAYS.map((day) => ({ value: day, label: weekdayText(day) })),
    [],
  );
  const storeText =
    storeStart === null
      ? tpay('pay.schedule.noStoreStart')
      : tpay('pay.schedule.storeStart', { time: startTimeText(storeStart) });
  return (
    <TaskDialog
      title={form.title}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={tpay('pay.schedule.save')}
      onSubmit={form.submit}
      submitDisabled={form.problem !== null || !form.dirty}
      hint={form.problem}
      testId={testId}
    >
      <div>
        <p className="mb-2 text-small font-semibold text-text">{tpay('pay.schedule.dayOff')}</p>
        <ChipGrid<Weekday>
          options={dayOptions}
          isSelected={form.isOff}
          onToggle={form.toggleOff}
          label={tpay('pay.schedule.dayOff')}
          testId={`${testId}.off`}
          testIdOf={(day) => `${testId}.off.${day}`}
        />
        <p className="mt-2 text-small text-text-muted">{tpay('pay.schedule.offHint')}</p>
      </div>
      <div className="flex flex-col gap-3">
        <div role="group" aria-label={tpay('pay.schedule.start')}>
          <p className="mb-2 text-small font-semibold text-text">{tpay('pay.schedule.start')}</p>
          <Segmented<StartMode>
            label={tpay('pay.schedule.start')}
            options={START_MODES.map((mode) => ({ value: mode, label: tpay(MODE_LABEL[mode]) }))}
            value={form.mode}
            onChange={form.setMode}
            testId={`${testId}.mode`}
          />
        </div>
        {form.mode === 'own' ? (
          <TextField
            label={tpay('pay.schedule.start')}
            labelHidden
            value={form.time}
            onChange={(event) => form.setTime(event.target.value)}
            placeholder={tpay('pay.attendanceSet.startPlaceholder')}
            inputMode="numeric"
            maxLength={5}
            autoComplete="off"
            className="w-48"
            data-testid={`${testId}.time`}
          />
        ) : (
          <p className="text-small text-text-muted">
            {form.mode === 'perDay' ? `${storeText} ${tpay('pay.schedule.perDayHint')}` : storeText}
          </p>
        )}
        {form.mode === 'perDay' ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-3">
            {form.days.map(({ day, time, setTime }) => (
              <TextField
                key={day}
                label={weekdayText(day)}
                value={time}
                onChange={(event) => setTime(event.target.value)}
                placeholder={storeStart === null ? undefined : startTimeText(storeStart)}
                inputMode="numeric"
                maxLength={5}
                autoComplete="off"
                data-testid={`${testId}.time.${day}`}
              />
            ))}
          </div>
        ) : null}
      </div>
    </TaskDialog>
  );
}
