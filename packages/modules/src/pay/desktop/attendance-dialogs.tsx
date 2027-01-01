// Absensi's smaller dialogs on the PC (owner decision 2026-12-24): a forgotten clock, asked for by
// whoever forgot it or added by whoever keeps Absensi, and each person's days off and start times.
// The rules and copy are the phone's (../clock-correction.tsx, ../schedule-form.tsx).

import { Button, ChipGrid, Segmented, TextField } from '@bolusi/ui-web';
import { Plus } from 'lucide-react';
import { Fragment, useMemo } from 'react';

import { DayField } from '../../screen-kit/desktop/day-field.js';
import { TaskDialog } from '../../screen-kit/desktop/index.js';
import { PickList } from '../../screen-kit/desktop/pick-list.js';

import { ATTENDANCE_KINDS, type AttendanceKind } from '../attendance.js';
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
  weekdayText,
  type PersonSchedule,
  type StartMode,
  type Weekday,
  startPlaceholder,
  storeStartText,
} from '../schedule-form.js';
import type { StoreStarts } from '../schedule.js';

export function discardCopy() {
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
          <legend className="mb-1 question">{tpay('pay.leave.person')}</legend>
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
        <p className="mb-1 question">{tpay('pay.correction.kind')}</p>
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
        <p className="mb-1 question">{tpay('pay.correction.day')}</p>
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

const MODE_LABEL = {
  store: 'pay.schedule.modeStore',
  own: 'pay.schedule.modeOwn',
  perDay: 'pay.schedule.modePerDay',
} as const satisfies Record<StartMode, string>;

/**
 * When someone goes home. A store that does not work in shifts sees only the words that add it, so
 * nobody is asked for a time the store does not keep.
 */
export function EndField({
  form,
  error,
  beside = false,
  testId,
}: {
  readonly form: {
    readonly asksEnd: boolean;
    readonly askEnd: () => void;
    readonly end: string;
    readonly setEnd: (text: string) => void;
  };
  readonly error?: string | undefined;
  /** It stands beside the start's own field: the words that add it are level with its box. */
  readonly beside?: boolean | undefined;
  readonly testId: string;
}): React.JSX.Element {
  return form.asksEnd ? (
    <TextField
      label={tpay('pay.schedule.end')}
      value={form.end}
      onChange={(event) => form.setEnd(event.target.value)}
      error={error}
      placeholder={tpay('pay.correction.timePlaceholder')}
      inputMode="numeric"
      maxLength={5}
      autoComplete="off"
      className={beside ? 'w-40' : 'w-48'}
      data-testid={testId}
    />
  ) : (
    <Button
      label={tpay('pay.schedule.addEnd')}
      icon={Plus}
      variant="text"
      size="sm"
      edge="start"
      className={beside ? 'mt-8 self-start' : 'self-start'}
      onClick={form.askEnd}
      data-testid={`${testId}.add`}
    />
  );
}

/** One person's week: which days they are off, then when they start on the others. */
export function ScheduleDialog({
  picked,
  storeStarts,
  onClose,
  onDone,
  testId,
}: {
  readonly picked: PersonSchedule;
  readonly storeStarts: StoreStarts;
  readonly onClose: () => void;
  readonly onDone: (notice: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  const form = useScheduleForm(picked, storeStarts, onDone);
  const dayOptions = useMemo(
    () => WEEKDAYS.map((day) => ({ value: day, label: weekdayText(day) })),
    [],
  );
  const storeText = storeStartText(storeStarts);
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
      hint={form.hint}
      testId={testId}
    >
      <div>
        <p className="mb-1 question">{tpay('pay.schedule.dayOffWeekly')}</p>
        <ChipGrid<Weekday>
          options={dayOptions}
          isSelected={form.isOff}
          onToggle={form.toggleOff}
          label={tpay('pay.schedule.dayOffWeekly')}
          testId={`${testId}.off`}
          testIdOf={(day) => `${testId}.off.${day}`}
        />
        <p className="mt-2 text-small text-text-muted">{tpay('pay.schedule.offHint')}</p>
      </div>
      <div className="flex flex-col gap-3">
        <div role="group" aria-label={tpay('pay.schedule.start')}>
          <p className="mb-1 question">{tpay('pay.schedule.start')}</p>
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
            error={form.timeError}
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
        {form.mode !== 'perDay' ? null : form.asksEnd ? (
          // A shift for each day: the two times under one heading, the day before them.
          <div className="grid grid-cols-[88px_1fr_1fr] items-start gap-x-3 gap-y-2">
            <span />
            <span className="question" aria-hidden>
              {tpay('pay.schedule.start')}
            </span>
            <span className="question" aria-hidden>
              {tpay('pay.schedule.end')}
            </span>
            {form.days.map(({ day, index, time, setTime, timeError, end, setEnd, endError }) => (
              <Fragment key={day}>
                <span className="pt-2 text-body text-text">{weekdayText(day)}</span>
                <TextField
                  label={tpay('pay.week.startOf', { day: weekdayText(day) })}
                  labelHidden
                  value={time}
                  onChange={(event) => setTime(event.target.value)}
                  error={timeError}
                  placeholder={startPlaceholder(storeStarts, index)}
                  inputMode="numeric"
                  maxLength={5}
                  autoComplete="off"
                  data-testid={`${testId}.time.${day}`}
                />
                <TextField
                  label={tpay('pay.week.endOf', { day: weekdayText(day) })}
                  labelHidden
                  value={end}
                  onChange={(event) => setEnd(event.target.value)}
                  error={endError}
                  inputMode="numeric"
                  maxLength={5}
                  autoComplete="off"
                  data-testid={`${testId}.end.${day}`}
                />
              </Fragment>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-3">
            {form.days.map(({ day, index, time, setTime, timeError }) => (
              <TextField
                key={day}
                label={weekdayText(day)}
                value={time}
                onChange={(event) => setTime(event.target.value)}
                error={timeError}
                placeholder={startPlaceholder(storeStarts, index)}
                inputMode="numeric"
                maxLength={5}
                autoComplete="off"
                data-testid={`${testId}.time.${day}`}
              />
            ))}
          </div>
        )}
        {form.mode === 'perDay' && form.asksEnd ? null : (
          <EndField form={form} error={form.endError} testId={`${testId}.end`} />
        )}
      </div>
    </TaskDialog>
  );
}
