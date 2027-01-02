/**
 * Absensi's smaller steps on a phone (owner decision 2026-12-24): a forgotten clock, asked for by
 * whoever forgot it or added by whoever keeps Absensi, and each person's days off and start times.
 */
import {
  CheckGrid,
  SegmentedControl,
  Text,
  TextButton,
  TextInput,
  color,
  space,
  type,
} from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard, StepBack } from '../../screen-kit/index.js';
import { AskedPart } from '../../screen-kit/screens/asked-part.js';
import { DayField } from '../../screen-kit/screens/day-field.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { PickField, PickStep } from '../../screen-kit/screens/pick.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';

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

interface StepProps {
  readonly chrome: ScreenChrome;
  readonly onCancel: () => void;
  /** Gets what happened, in words. */
  readonly onDone: (notice: string) => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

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
export function CorrectionStep({
  chrome,
  now,
  start,
  people,
  onCancel,
  onDone,
  onRegisterDiscardGuard,
  onRegisterStepBack,
  testID = 'pay.correction',
}: StepProps & {
  readonly now: () => number;
  readonly start: CorrectionStart;
  /** Whom to pick from, when it is opened for anyone. */
  readonly people?: readonly PayPerson[] | undefined;
  /** Where hardware back closes this step first. */
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useCorrectionForm(start, now, onDone, people);
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: discardCopy(),
    onRegisterDiscardGuard,
    testID,
  });
  const { requestLeave } = discard;
  useEffect(() => {
    onRegisterStepBack?.(() => {
      requestLeave(onCancel);
      return true;
    });
    return () => onRegisterStepBack?.(null);
  }, [onRegisterStepBack, requestLeave, onCancel]);
  // As for leave: someone is found by name in a step of its own, and the form keeps what was typed.
  const [picking, setPicking] = useState(false);
  const options = (form.people ?? []).map((person) => ({ id: person.id, title: person.name }));
  if (picking) {
    return (
      <PickStep
        chrome={chrome}
        title={tpay('pay.leave.person')}
        options={options}
        value={form.userId}
        onPick={(id) => {
          form.setUserId(id);
          setPicking(false);
        }}
        onCancel={() => setPicking(false)}
        searchHint={tpay('pay.leave.personSearch')}
        testID={`${testID}.personPick`}
      />
    );
  }
  return (
    <FlowScreen
      chrome={chrome}
      title={form.title}
      dirty="asks"
      onBack={() => requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={form.submitLabel}
      onPrimary={form.submit}
      primaryDisabled={form.problem !== null}
      primaryHint={form.problem ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      {form.people === null ? null : (
        <View testID={`${testID}.people`}>
          <AskedPart asked={form.asks === 'person'}>
            <Text style={styles.label}>{tpay('pay.leave.person')}</Text>
            <PickField
              options={options}
              value={form.userId}
              onChange={form.setUserId}
              onOpen={() => setPicking(true)}
              placeholder={tpay('pay.leave.personPick')}
              testID={`${testID}.person`}
            />
          </AskedPart>
        </View>
      )}
      <View style={form.people === null ? undefined : styles.group}>
        <Text style={styles.label}>{tpay('pay.correction.kind')}</Text>
        <SegmentedControl<AttendanceKind>
          options={ATTENDANCE_KINDS.map((kind) => ({
            value: kind,
            label: tpay(kind === 'in' ? 'pay.correction.in' : 'pay.correction.out'),
          }))}
          value={form.kind}
          onChange={form.setKind}
          testID={`${testID}.kind`}
        />
      </View>
      <View style={styles.group}>
        <AskedPart asked={form.asks === 'day'}>
          <Text style={styles.label}>{tpay('pay.correction.day')}</Text>
          <SegmentedControl<CorrectionDay>
            options={CORRECTION_DAYS.map((day) => ({ value: day, label: tpay(DAY_LABEL[day]) }))}
            value={form.on}
            onChange={form.setOn}
            testID={`${testID}.day`}
          />
          {form.on === 'other' ? (
            <View style={styles.field}>
              <DayField
                label={tpay('pay.attendance.col.day')}
                value={form.other}
                onChange={form.setOther}
                now={form.to}
                min={form.from}
                max={form.to}
                testID={`${testID}.date`}
              />
            </View>
          ) : null}
        </AskedPart>
      </View>
      <View style={styles.group}>
        <AskedPart asked={form.asks === 'time'}>
          <TextInput
            label={tpay('pay.correction.time')}
            value={form.time}
            onChangeText={form.setTime}
            placeholder={tpay('pay.correction.timePlaceholder')}
            keyboardType="numbers-and-punctuation"
            maxLength={5}
            testID={`${testID}.time`}
          />
        </AskedPart>
      </View>
      <View style={styles.field}>
        <AskedPart asked={form.asks === 'note'}>
          <TextInput
            label={tpay('pay.correction.note')}
            value={form.note}
            onChangeText={form.setNote}
            maxLength={MAX_CORRECTION_NOTE}
            testID={`${testID}.note`}
          />
        </AskedPart>
      </View>
    </FlowScreen>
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
  asked,
  testID,
}: {
  readonly form: {
    readonly asksEnd: boolean;
    readonly askEnd: () => void;
    readonly end: string;
    readonly setEnd: (text: string) => void;
  };
  readonly asked: boolean;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.field}>
      {form.asksEnd ? (
        <AskedPart asked={asked}>
          <TextInput
            label={tpay('pay.schedule.end')}
            value={form.end}
            onChangeText={form.setEnd}
            errorMessage={asked ? tpay('pay.schedule.badEnd') : undefined}
            placeholder={tpay('pay.correction.timePlaceholder')}
            keyboardType="numbers-and-punctuation"
            maxLength={5}
            testID={testID}
          />
        </AskedPart>
      ) : (
        <View style={styles.addEnd}>
          <TextButton
            label={tpay('pay.schedule.addEnd')}
            icon="add"
            edge="start"
            onPress={form.askEnd}
            testID={`${testID}.add`}
          />
        </View>
      )}
    </View>
  );
}

/** One person's week: which days they are off, then when they start on the others. */
export function ScheduleStep({
  chrome,
  picked,
  storeStarts,
  onCancel,
  onDone,
  onRegisterDiscardGuard,
  testID = 'pay.schedule.form',
}: StepProps & {
  readonly picked: PersonSchedule;
  /** The store's start time, in minutes after midnight; null when none is set. */
  readonly storeStarts: StoreStarts;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useScheduleForm(picked, storeStarts, onDone);
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: discardCopy(),
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={form.title}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={tpay('pay.schedule.save')}
      onPrimary={form.submit}
      primaryDisabled={form.problem !== null || !form.dirty}
      // The page is long: the line also leads to the field it is about.
      primaryHint={form.problem ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <AskedPart asked={form.asks === 'off'}>
        <Text style={styles.label}>{tpay('pay.schedule.dayOffWeekly')}</Text>
        <CheckGrid<Weekday>
          options={WEEKDAYS.map((day) => ({ value: day, label: weekdayText(day) }))}
          selected={WEEKDAYS.filter(form.isOff)}
          onToggle={form.toggleOff}
          testID={`${testID}.off`}
        />
        <Text style={[styles.caption, styles.field]}>{tpay('pay.schedule.offHint')}</Text>
      </AskedPart>
      <View style={styles.group}>
        <Text style={styles.label}>{tpay('pay.schedule.start')}</Text>
        <SegmentedControl<StartMode>
          options={START_MODES.map((mode) => ({ value: mode, label: tpay(MODE_LABEL[mode]) }))}
          value={form.mode}
          onChange={form.setMode}
          testID={`${testID}.mode`}
        />
        {form.mode === 'own' ? (
          <View style={styles.field}>
            <AskedPart asked={form.asks === 'time'}>
              <TextInput
                label={tpay('pay.schedule.start')}
                labelHidden
                value={form.time}
                onChangeText={form.setTime}
                errorMessage={form.timeError}
                placeholder={tpay('pay.attendanceSet.startPlaceholder')}
                keyboardType="numbers-and-punctuation"
                maxLength={5}
                testID={`${testID}.time`}
              />
            </AskedPart>
          </View>
        ) : (
          <Text style={[styles.caption, styles.field]} testID={`${testID}.storeStart`}>
            {[
              storeStartText(storeStarts),
              ...(form.mode === 'perDay' ? [tpay('pay.schedule.perDayHint')] : []),
            ].join(' ')}
          </Text>
        )}
        {form.mode === 'perDay'
          ? form.days.map(({ day, index, time, setTime, timeError, end, setEnd, endError }) => (
              <View key={day} style={styles.day}>
                <AskedPart asked={form.asks === day}>
                  {form.asksEnd ? <Text style={styles.dayHead}>{weekdayText(day)}</Text> : null}
                  <View style={styles.dayRow}>
                    {form.asksEnd ? null : <Text style={styles.dayName}>{weekdayText(day)}</Text>}
                    <View style={styles.dayTime}>
                      <TextInput
                        label={form.asksEnd ? tpay('pay.correction.in') : weekdayText(day)}
                        labelHidden={!form.asksEnd}
                        value={time}
                        onChangeText={setTime}
                        errorMessage={timeError}
                        placeholder={startPlaceholder(storeStarts, index)}
                        keyboardType="numbers-and-punctuation"
                        maxLength={5}
                        testID={`${testID}.time.${day}`}
                      />
                    </View>
                    {form.asksEnd ? (
                      <View style={styles.dayTime}>
                        <TextInput
                          label={tpay('pay.correction.out')}
                          value={end}
                          onChangeText={setEnd}
                          errorMessage={endError}
                          keyboardType="numbers-and-punctuation"
                          maxLength={5}
                          testID={`${testID}.end.${day}`}
                        />
                      </View>
                    ) : null}
                  </View>
                </AskedPart>
              </View>
            ))
          : null}
        {form.mode === 'perDay' && form.asksEnd ? null : (
          <EndField form={form} asked={form.asks === 'end'} testID={`${testID}.end`} />
        )}
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  caption: { ...type.caption, color: color.textMuted },
  group: { marginTop: space.xl },
  field: { marginTop: space.md },
  rows: { marginHorizontal: -space.lg },
  day: { marginTop: space.md },
  dayRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  dayName: { ...type.body, color: color.text, flex: 1, marginTop: space.md },
  dayHead: { ...type.name, color: color.text, marginBottom: space.xs },
  dayTime: { flex: 1 },
  addEnd: { flexDirection: 'row' },
});
