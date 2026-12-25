/**
 * StoreHoursScreen — "Jam buka toko" (owner decision 2026-12-24): the weekdays the store is closed,
 * its hours on the others, and the dates it is closed. Bookings are only offered while it is open,
 * and nobody is counted missing on a day it is closed.
 */
import {
  CheckGrid,
  ConfirmSheet,
  Icon,
  ListRow,
  Rows,
  SegmentedControl,
  Text,
  TextButton,
  TextInput,
  color,
  radius,
  size,
  space,
  type,
} from '@bolusi/ui';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useDoneNote, type DiscardGuard, type StepBack } from '../../screen-kit/index.js';
import { DayField } from '../../screen-kit/screens/day-field.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';

import { tn } from '../i18n.js';
import { useStoreHoursRecord } from '../runtime.js';
import {
  HOURS_MODES,
  MAX_CLOSED_NOTE,
  STORE_WEEKDAYS,
  closedDaysText,
  closedDayText,
  comingClosures,
  savedHoursText,
  storeWeekdayText,
  useBookingsWhenClosed,
  useClosureForm,
  useClosureRemove,
  useStoreHoursForm,
  type HoursErrors,
  type HoursMode,
  type HoursText,
  type Weekday,
} from '../store-hours-form.js';
import { currentHours, type StoreClosure, type StoreHoursRecord } from '../store-hours.js';
import { FlowScreen, QueryView, Section, type RepairChrome } from './parts.js';

export interface StoreHoursScreenProps {
  readonly chrome: RepairChrome;
  readonly onClose: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /** Where hardware back closes the closed-dates step first. */
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  readonly now?: (() => number) | undefined;
  readonly testID?: string | undefined;
}

export function StoreHoursScreen({
  onClose,
  now = Date.now,
  testID = 'repair.storeHours',
  ...rest
}: StoreHoursScreenProps): React.JSX.Element {
  const [reload, setReload] = useState(0);
  const saved = useStoreHoursRecord(reload);
  return (
    <QueryView
      query={saved}
      onBack={onClose}
      onRetry={() => setReload((n) => n + 1)}
      testID={testID}
    >
      {(record) => (
        <HoursForm {...rest} record={record} onClose={onClose} now={now} testID={testID} />
      )}
    </QueryView>
  );
}

function discardCopy() {
  return {
    title: tn('repair.options.discardTitle'),
    message: tn('repair.options.discardMessage'),
    confirm: tn('repair.options.discard'),
    keep: tn('repair.options.keepEditing'),
  };
}

const MODE_LABEL = {
  same: 'repair.storeHours.same',
  perDay: 'repair.storeHours.perDay',
} as const satisfies Record<HoursMode, string>;

function HoursForm({
  chrome,
  record,
  onClose,
  onRegisterDiscardGuard,
  onRegisterStepBack,
  now,
  testID,
}: Omit<StoreHoursScreenProps, 'now' | 'testID'> & {
  readonly record: StoreHoursRecord;
  readonly now: () => number;
  readonly testID: string;
}): React.JSX.Element {
  const hours = useMemo(() => currentHours(record), [record]);
  const form = useStoreHoursForm(hours.week, () => savedHoursText(booked));
  const { note, say } = useDoneNote();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<StoreClosure | null>(null);
  const removal = useClosureRemove(now, say);
  // Of the week as filled in, so the customers it would turn away are seen before it is saved.
  const booked = useBookingsWhenClosed({ week: form.week, closures: hours.closures }, now);
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: discardCopy(),
    onRegisterDiscardGuard: adding ? undefined : onRegisterDiscardGuard,
    testID,
  });
  if (adding) {
    return (
      <ClosureStep
        chrome={chrome}
        now={now}
        onBack={() => setAdding(false)}
        onDone={(notice) => {
          setAdding(false);
          say(notice);
        }}
        onRegisterDiscardGuard={onRegisterDiscardGuard}
        onRegisterStepBack={onRegisterStepBack}
        testID={`${testID}.closure`}
      />
    );
  }
  const closures = comingClosures(record.closures, now());
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.storeHours.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onClose)}
      primaryLabel={tn('repair.storeHours.save')}
      onPrimary={() => form.save(onClose)}
      primaryDisabled={form.problem !== null}
      primaryHint={form.problem ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode ?? removal.runner.errorCode}
      onClearError={() => {
        form.runner.clearError();
        removal.runner.clearError();
      }}
      notice={form.notice ?? note}
      onClearNotice={() => {
        form.clearNotice();
        say(null);
      }}
      overlay={
        removing === null ? (
          discard.overlay
        ) : (
          <ConfirmSheet
            title={tn('repair.storeHours.removeTitle', { days: closedDaysText(removing, now()) })}
            message={tn('repair.storeHours.removeMessage')}
            confirmLabel={tn('repair.storeHours.remove')}
            onConfirm={() => {
              removal.remove(removing);
              setRemoving(null);
            }}
            cancelLabel={tn('repair.storeHours.keep')}
            onCancel={() => setRemoving(null)}
            testID={`${testID}.remove`}
          />
        )
      }
      testID={testID}
    >
      <Section title={tn('repair.storeHours.closedOn')} first>
        <CheckGrid<Weekday>
          options={STORE_WEEKDAYS.map((day) => ({ value: day, label: storeWeekdayText(day) }))}
          selected={STORE_WEEKDAYS.filter(form.isClosed)}
          onToggle={form.toggleClosed}
          testID={`${testID}.closed`}
        />
        <Text style={styles.caption}>{tn('repair.storeHours.closedHint')}</Text>
      </Section>
      <Section title={tn('repair.storeHours.hours')}>
        <SegmentedControl<HoursMode>
          options={HOURS_MODES.map((mode) => ({ value: mode, label: tn(MODE_LABEL[mode]) }))}
          value={form.mode}
          onChange={form.setMode}
          testID={`${testID}.mode`}
        />
        {form.mode === 'same' ? (
          <HoursFields
            text={form.shared}
            errors={form.sharedErrors}
            onChange={form.setShared}
            testID={`${testID}.all`}
          />
        ) : (
          form.days.map(({ day, text, errors, set }) => (
            <View key={day} style={styles.day}>
              <Text style={styles.dayName}>{storeWeekdayText(day)}</Text>
              <HoursFields text={text} errors={errors} onChange={set} testID={`${testID}.${day}`} />
            </View>
          ))
        )}
      </Section>
      {booked === 0 ? null : (
        <View style={styles.booked}>
          <Warning
            text={tn('repair.storeHours.booked', { count: booked })}
            testID={`${testID}.booked`}
          />
        </View>
      )}
      <Section
        title={tn('repair.storeHours.closures')}
        action={
          <TextButton
            label={tn('repair.storeHours.add')}
            icon="add"
            accessibilityLabel={tn('repair.storeHours.addTitle')}
            onPress={() => setAdding(true)}
            testID={`${testID}.add`}
          />
        }
      >
        {closures.length === 0 ? (
          <Text style={styles.hint} testID={`${testID}.none`}>
            {tn('repair.storeHours.noClosures')}
          </Text>
        ) : (
          <Rows style={styles.rows}>
            {closures.map((closure) => (
              <ListRow
                key={closure.id}
                primaryText={closedDaysText(closure, now())}
                secondaryText={closure.note ?? undefined}
                emphasis
                trailing={
                  <TextButton
                    label={tn('repair.storeHours.remove')}
                    tone="danger"
                    edge="end"
                    accessibilityLabel={tn('repair.storeHours.removeTitle', {
                      days: closedDaysText(closure, now()),
                    })}
                    onPress={() => setRemoving(closure)}
                    testID={`${testID}.remove.${closure.fromDay}`}
                  />
                }
                testID={`${testID}.closure.${closure.fromDay}`}
              />
            ))}
          </Rows>
        )}
      </Section>
    </FlowScreen>
  );
}

/** Customers who were given an hour the store is closed: someone has to tell them. */
function Warning({
  text,
  testID,
}: {
  readonly text: string;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.warning} testID={testID}>
      <Icon name="warning" size={size.iconInline} color={color.warning} />
      <Text style={styles.warningText}>{text}</Text>
    </View>
  );
}

/** "Buka" and "Tutup", side by side. */
function HoursFields({
  text,
  errors,
  onChange,
  testID,
}: {
  readonly text: HoursText;
  readonly errors: HoursErrors;
  readonly onChange: (typed: Partial<HoursText>) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.pair}>
      <View style={styles.half}>
        <TextInput
          label={tn('repair.storeHours.open')}
          value={text.open}
          onChangeText={(open) => onChange({ open })}
          keyboardType="numbers-and-punctuation"
          maxLength={5}
          errorMessage={errors.open}
          testID={`${testID}.open`}
        />
      </View>
      <View style={styles.half}>
        <TextInput
          label={tn('repair.storeHours.close')}
          value={text.close}
          onChangeText={(close) => onChange({ close })}
          keyboardType="numbers-and-punctuation"
          maxLength={5}
          errorMessage={errors.close}
          testID={`${testID}.close`}
        />
      </View>
    </View>
  );
}

/** "Tambah tanggal tutup": from which day to which, and why. */
function ClosureStep({
  chrome,
  now,
  onBack,
  onDone,
  onRegisterDiscardGuard,
  onRegisterStepBack,
  testID,
}: Pick<StoreHoursScreenProps, 'chrome' | 'onRegisterDiscardGuard' | 'onRegisterStepBack'> & {
  readonly now: () => number;
  readonly onBack: () => void;
  readonly onDone: (notice: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useClosureForm(now, onDone);
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: discardCopy(),
    onRegisterDiscardGuard,
    testID,
  });
  const { requestLeave } = discard;
  useEffect(() => {
    onRegisterStepBack?.(() => {
      requestLeave(onBack);
      return true;
    });
    return () => onRegisterStepBack?.(null);
  }, [onRegisterStepBack, requestLeave, onBack]);
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.storeHours.addTitle')}
      dirty="asks"
      onBack={() => requestLeave(onBack)}
      overlay={discard.overlay}
      primaryLabel={tn('repair.storeHours.addSave')}
      onPrimary={form.submit}
      primaryDisabled={form.problem !== null}
      primaryHint={form.problem ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <DayField
        label={tn('repair.storeHours.from')}
        value={form.from}
        onChange={form.setFrom}
        now={form.openedAt}
        say={(at) => closedDayText(at, form.openedAt)}
        min={form.firstFrom}
        max={form.lastFrom}
        testID={`${testID}.from`}
      />
      {form.from === null ? null : (
        <View style={styles.field}>
          <DayField
            label={tn('repair.storeHours.to')}
            value={form.to}
            onChange={form.setTo}
            now={form.openedAt}
            say={(at) => closedDayText(at, form.openedAt)}
            min={form.from}
            max={form.lastTo}
            testID={`${testID}.to`}
          />
        </View>
      )}
      <View style={styles.field}>
        <TextInput
          label={tn('repair.storeHours.note')}
          value={form.note}
          onChangeText={form.setNote}
          placeholder={tn('repair.storeHours.notePlaceholder')}
          maxLength={MAX_CLOSED_NOTE}
          testID={`${testID}.note`}
        />
      </View>
      {form.affected === 0 ? null : (
        <View style={styles.field}>
          <Warning
            text={tn('repair.storeHours.affected', { count: form.affected })}
            testID={`${testID}.affected`}
          />
        </View>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  booked: { marginTop: space.lg },
  warning: {
    flexDirection: 'row',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.warningBg,
  },
  warningText: { ...type.bodySm, color: color.text, flex: 1 },
  caption: { ...type.caption, color: color.textMuted, marginTop: space.md },
  hint: { ...type.bodySm, color: color.textMuted },
  field: { marginTop: space.lg },
  rows: { marginHorizontal: -space.lg },
  pair: { flexDirection: 'row', gap: space.md, marginTop: space.sm },
  half: { flex: 1 },
  day: { marginTop: space.xl },
  dayName: { ...type.body, fontWeight: '600', color: color.text },
});
