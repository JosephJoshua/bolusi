/**
 * Attendance on a phone ("Absen", owner decision 2026-12-10): clocking in and out with a photo, from
 * the account menu; and for the owners, Absensi beside Gaji under Kas, with who came late this month,
 * each day's clocks and their photos, and the store's start time and spot.
 */
import { formatTime, t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Button,
  color,
  EmptyState,
  ErrorState,
  Fact,
  FactGrid,
  LoadingState,
  radius,
  PhotoViewer,
  Rows,
  SegmentedControl,
  Sheet,
  size,
  space,
  Text,
  TextButton,
  TextInput,
  touch,
  type,
  ValueText,
} from '@bolusi/ui';
import type { MediaRef } from '@bolusi/schemas';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';

import {
  capturedThumbnailRef,
  useListDownload,
  useThumbnailState,
  type DiscardGuard,
} from '../../screen-kit/index.js';
import { DayStepper } from '../../screen-kit/screens/day-stepper.js';
import { ThumbnailView } from '../../screen-kit/screens/photo-thumb.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import {
  ActionErrorBanner,
  FlowScreen,
  Section,
  type PlaceHeader,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';

import {
  clockTimes,
  dayHeading,
  dayNotes,
  distanceText,
  filterEmpty,
  filterOptions,
  lateText,
  placeText,
  tallyText,
  spotLine,
  startLine,
  useAttendance,
  useAttendanceForm,
  useClock,
  type AttendanceDay,
  type AttendanceFilter,
  type DayCheck,
  type PersonDay,
} from '../attendance-view.js';
import { FAR_METERS } from '../attendance.js';
import type { AttendanceSetting, ClockRow } from '../attendance-queries.js';
import { tpay } from '../i18n.js';
import { usePayRuntime } from '../runtime.js';
import { monthText } from '../statement-view.js';

// ── Absen ──────────────────────────────────────────────────────────────────────────────────────

export interface ClockScreenProps {
  readonly chrome: ScreenChrome;
  readonly now: () => number;
  readonly onBack: () => void;
  readonly testID?: string | undefined;
}

/**
 * "Absen": the signed-in person's day so far and who else is in, with one button that clocks them in
 * or out. The photo is of themselves, on the front camera; the place is the device's, when it has one.
 */
export function ClockScreen({
  chrome,
  now,
  onBack,
  testID = 'pay.clock',
}: ClockScreenProps): React.JSX.Element {
  const runtime = usePayRuntime();
  const clock = useClock(now);
  const { today, mine, people, next, phase, runner, locationNote } = clock;
  const working = phase !== 'idle';
  const setting = today.status === 'ready' ? today.data.setting : null;
  const start = setting === null ? null : startLine(setting);
  // Everyone else at the store today; the signed-in person's own day leads the screen.
  const others = people.filter((person) => person.userId !== runtime.userId);
  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.clock.title')}
      onBack={onBack}
      primaryLabel={tpay(next === 'in' ? 'pay.clock.in' : 'pay.clock.out')}
      onPrimary={clock.clock}
      primaryDisabled={phase === 'locating' || today.status !== 'ready'}
      primaryHint={
        phase === 'locating'
          ? tpay('pay.clock.locating')
          : locationNote === null
            ? undefined
            : tpay(locationNote === 'off' ? 'pay.clock.locationOff' : 'pay.clock.locationDenied')
      }
      busy={working && phase !== 'locating'}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {today.status === 'loading' ? (
        <LoadingState variant="spinner" />
      ) : today.status !== 'ready' ? (
        <ErrorState
          title={tpay('pay.clock.failed')}
          retryLabel={tpay('pay.clock.retry')}
          onRetry={clock.retry}
          testID={`${testID}.error`}
        />
      ) : (
        <>
          <View style={styles.mine} testID={`${testID}.mine`}>
            <Text style={styles.mineName}>{runtime.nameOf(runtime.userId) ?? ''}</Text>
            <Text style={styles.mineStatus} testID={`${testID}.status`}>
              {mine === null || clockTimes(mine) === ''
                ? tpay('pay.clock.notYet')
                : clockTimes(mine)}
            </Text>
            {mine !== null && mine.late > 0 ? (
              <Text style={styles.late} testID={`${testID}.late`}>
                {lateText(mine.late)}
              </Text>
            ) : null}
            {start === null || mine !== null ? null : <Text style={styles.muted}>{start}</Text>}
            {/* What clocking takes, said quietly: the button is the screen's one step. */}
            <Text style={styles.caption} testID={`${testID}.hint`}>
              {tpay('pay.clock.hint')}
            </Text>
          </View>
          <Section title={tpay('pay.clock.today')} count={others.length} testID={`${testID}.today`}>
            {others.length === 0 ? (
              <Text style={styles.muted}>
                {tpay(mine === null ? 'pay.clock.nobody' : 'pay.clock.nobodyElse')}
              </Text>
            ) : (
              <Rows>
                {others.map((person) => (
                  <TodayRow
                    key={person.userId}
                    person={person}
                    testID={`${testID}.person.${person.userId}`}
                  />
                ))}
              </Rows>
            )}
          </Section>
        </>
      )}
    </FlowScreen>
  );
}

/** One person in today's list: their name, when they came and went, and late in warning colour. */
function TodayRow({
  person,
  testID,
}: {
  readonly person: PersonDay;
  readonly testID: string;
}): React.JSX.Element {
  const name = person.name;
  return (
    <View style={styles.todayRow} testID={testID}>
      <ValueText lines={2} style={styles.rowName}>
        {name}
      </ValueText>
      <Text style={styles.muted}>
        {[clockTimes(person), ...(person.inNow ? [tpay('pay.clock.stillIn')] : [])]
          .filter((part) => part !== '')
          .join(' · ')}
      </Text>
      {person.late > 0 ? <Text style={styles.late}>{lateText(person.late)}</Text> : null}
    </View>
  );
}

// ── Absensi, beside Gaji ───────────────────────────────────────────────────────────────────────

type AttendanceView =
  { readonly kind: 'list' } | { readonly kind: 'setting'; readonly current: AttendanceSetting };

export interface AttendanceSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly now: () => number;
  /** Published while the setting is open, so hardware back closes it first; null on the list. */
  readonly onRegisterBack?: ((back: (() => void) | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

/** Absensi under Kas: the month's late list and days, and the owner's setting as a step. */
export function AttendanceSurface({
  chrome,
  place,
  now,
  onRegisterBack,
  onRegisterDiscardGuard,
}: AttendanceSurfaceProps): React.JSX.Element {
  const [view, setView] = useState<AttendanceView>({ kind: 'list' });
  const [notice, setNotice] = useState<string | null>(null);
  const toList = (): void => {
    onRegisterBack?.(null);
    setView({ kind: 'list' });
  };
  if (view.kind === 'setting') {
    return (
      <AttendanceSettingStep
        chrome={chrome}
        current={view.current}
        onCancel={toList}
        onDone={() => {
          setNotice(tpay('pay.attendanceSet.done'));
          toList();
        }}
        onRegisterDiscardGuard={onRegisterDiscardGuard}
      />
    );
  }
  return (
    <AttendanceList
      chrome={chrome}
      place={place}
      now={now}
      notice={notice}
      onNotice={setNotice}
      onClearNotice={() => setNotice(null)}
      onSet={(current) => {
        setNotice(null);
        onRegisterBack?.(toList);
        setView({ kind: 'setting', current });
      }}
    />
  );
}

function AttendanceList({
  chrome,
  place,
  now,
  notice,
  onNotice,
  onClearNotice,
  onSet,
  testID = 'pay.attendance',
}: {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly now: () => number;
  readonly notice: string | null;
  readonly onNotice: (notice: string) => void;
  readonly onClearNotice: () => void;
  readonly onSet: (current: AttendanceSetting) => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const attendance = useAttendance(now);
  const { read, setting, tallies, days } = attendance;
  const downloader = useListDownload(
    attendance.download(attendance.rows),
    attendance.filter !== 'all',
  );
  const [opened, setOpened] = useState<{ day: AttendanceDay; person: PersonDay } | null>(null);
  const start = setting === null ? null : startLine(setting);
  return (
    <AppShell
      scrollable
      title={place.title}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      banner={
        notice === null ? (
          chrome.banner
        ) : (
          <Banner
            variant="info"
            message={notice}
            onPress={onClearNotice}
            testID={`${testID}.notice`}
          />
        )
      }
      overlay={
        opened === null ? null : (
          <PersonDaySheet
            day={opened.day}
            person={opened.person}
            dayCheck={attendance.dayCheck}
            onClose={() => setOpened(null)}
            onChecked={() => {
              setOpened(null);
              onNotice(tpay('pay.attendance.checked'));
            }}
            testID={`${testID}.open`}
          />
        )
      }
      testID={testID}
    >
      {place.sections}
      <DayStepper
        label={monthText(attendance.month)}
        previousLabel={tpay('pay.attendance.earlier')}
        nextLabel={tpay('pay.attendance.later')}
        onPrevious={attendance.earlier}
        onNext={attendance.later}
        testID={`${testID}.month`}
      />
      {setting === null ? null : (
        <View style={styles.startRow}>
          <View style={styles.startText}>
            <Text style={styles.muted} testID={`${testID}.start`}>
              {start ?? tpay('pay.attendance.noStart')}
            </Text>
            <Text style={styles.caption} testID={`${testID}.spot`}>
              {spotLine(setting)}
            </Text>
          </View>
          {attendance.canSet ? (
            <View style={styles.startAction}>
              <TextButton
                label={tpay(start === null ? 'pay.attendance.setup' : 'pay.attendanceSet.edit')}
                onPress={() => onSet(setting)}
                testID={`${testID}.set`}
              />
            </View>
          ) : null}
        </View>
      )}
      {read.status === 'loading' ? (
        <LoadingState variant="skeleton" />
      ) : read.status !== 'ready' ? (
        <ErrorState
          title={tpay('pay.clock.failed')}
          retryLabel={tpay('pay.clock.retry')}
          onRetry={attendance.retry}
          testID={`${testID}.error`}
        />
      ) : read.data.clocks.length === 0 ? (
        <EmptyState title={tpay('pay.attendance.empty')} testID={`${testID}.empty`} />
      ) : (
        <>
          {setting?.startMinutes === null ? null : (
            <Section
              title={tpay('pay.attendance.lateTitle')}
              count={tallies.length}
              testID={`${testID}.late`}
            >
              {tallies.length === 0 ? (
                <Text style={styles.muted}>{tpay('pay.attendance.noneLate')}</Text>
              ) : (
                <Rows>
                  {tallies.map((tally) => (
                    <View
                      key={tally.userId}
                      style={styles.tally}
                      testID={`${testID}.late.${tally.userId}`}
                    >
                      <ValueText lines={2} style={[styles.rowName, styles.tallyName]}>
                        {tally.name}
                      </ValueText>
                      <Text style={styles.tallyValue}>{tallyText(tally)}</Text>
                    </View>
                  ))}
                </Rows>
              )}
            </Section>
          )}
          <View style={styles.filter}>
            <SegmentedControl<AttendanceFilter>
              options={filterOptions(attendance.filters, attendance.openCount)}
              value={attendance.filter}
              onChange={attendance.setFilter}
              // A view of the list, not an answer: one compact line above it.
              layout="scroll"
              size="compact"
              testID={`${testID}.filter`}
            />
          </View>
          {days.length === 0 ? (
            <Text style={styles.muted} testID={`${testID}.filterEmpty`}>
              {filterEmpty(attendance.filter)}
            </Text>
          ) : (
            days.map((day, index) => (
              <Section
                key={day.day}
                title={dayHeading(day)}
                first={index === 0}
                testID={`${testID}.day.${day.day}`}
              >
                <Rows>
                  {day.people.map((person) => (
                    <DayRow
                      key={person.userId}
                      person={person}
                      onPress={() => setOpened({ day, person })}
                      testID={`${testID}.day.${day.day}.${person.userId}`}
                    />
                  ))}
                </Rows>
              </Section>
            ))
          )}
          {downloader === null ? null : (
            <View style={styles.download}>
              <TextButton
                label={downloader.label}
                onPress={downloader.start}
                disabled={downloader.busy}
                testID={`${testID}.download`}
              />
            </View>
          )}
        </>
      )}
    </AppShell>
  );
}

/** One person's day: their name, when they came and went, then what an owner should look at. */
function DayRow({
  person,
  onPress,
  testID,
}: {
  readonly person: PersonDay;
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const notes = dayNotes(person);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[person.name, clockTimes(person), ...notes].join(', ')}
      onPress={onPress}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.dayRow,
        { backgroundColor: pressed ? color.surfaceAlt : color.surface },
      ]}
      testID={testID}
    >
      <ValueText lines={2} style={styles.rowName}>
        {person.name}
      </ValueText>
      <Text style={styles.muted}>{clockTimes(person)}</Text>
      {notes.map((note) => (
        <Text key={note} style={styles.late}>
          {note}
        </Text>
      ))}
    </Pressable>
  );
}

/** A day opened: each clock with where it was made and its photo, which opens full screen. */
function PersonDaySheet({
  day,
  person,
  dayCheck,
  onClose,
  onChecked,
  testID,
}: {
  readonly day: AttendanceDay;
  readonly person: PersonDay;
  readonly dayCheck: DayCheck;
  readonly onClose: () => void;
  readonly onChecked: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const check = dayCheck.check(person, onChecked);
  const [zoomed, setZoomed] = useState<number | null>(null);
  const photos = person.clocks.filter(
    (clock): clock is ClockRow & { photo: MediaRef } => clock.photo !== null,
  );
  const label = (clock: ClockRow): string =>
    tpay(clock.kind === 'in' ? 'pay.clock.inAt' : 'pay.clock.outAt', {
      time: formatTime(clock.at),
    });
  if (zoomed !== null) {
    return (
      <PhotoViewer
        photos={photos.map((clock) => ({ key: clock.id, label: label(clock) }))}
        initialIndex={zoomed}
        renderImage={(index) => {
          const clock = photos[index];
          return clock === undefined ? null : (
            <ClockPhoto photo={clock.photo} full testID={`${testID}.photoFull`} />
          );
        }}
        onClose={() => setZoomed(null)}
        labels={{
          close: t('core.action.close'),
          share: t('core.action.close'),
          position: () => person.name,
          shareFailed: '',
        }}
        testID={`${testID}.viewer`}
      />
    );
  }
  const notes = dayNotes(person);
  return (
    <Sheet
      title={person.name}
      subtitle={dayHeading(day)}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        check === null ? undefined : (
          <Button
            label={tpay('pay.attendance.check')}
            onPress={check}
            busy={dayCheck.runner.busy}
            fill
            testID={`${testID}.check`}
          />
        )
      }
      testID={testID}
    >
      <View style={styles.sheetBody}>
        {dayCheck.runner.errorCode === null ? null : (
          <ActionErrorBanner
            errorCode={dayCheck.runner.errorCode}
            onDismiss={dayCheck.runner.clearError}
            testID={`${testID}.error`}
          />
        )}
        {notes.length === 0 ? null : (
          <View style={styles.notes}>
            {notes.map((note) => (
              <Text key={note} style={styles.late}>
                {note}
              </Text>
            ))}
          </View>
        )}
        {/* One column per clock: its time, how far from the store, and its photo. */}
        <FactGrid>
          {person.clocks.map((clock) => {
            const shot = photos.findIndex((one) => one.id === clock.id);
            return (
              <Fact
                key={clock.id}
                label={tpay(
                  clock.kind === 'in' ? 'pay.attendance.col.in' : 'pay.attendance.col.out',
                )}
                value={formatTime(clock.at)}
                testID={`${testID}.clock.${clock.id}`}
              >
                <Text style={styles.caption}>{placeText(clock)}</Text>
                {shot < 0 || clock.photo === null ? null : (
                  <Pressable
                    accessibilityRole="imagebutton"
                    accessibilityLabel={`${tpay('pay.attendance.photo')} ${label(clock)}`}
                    onPress={() => setZoomed(shot)}
                    style={styles.dayPhoto}
                    testID={`${testID}.photos.${clock.id}`}
                  >
                    <ClockPhoto photo={clock.photo} testID={`${testID}.photo.${clock.id}`} />
                  </Pressable>
                )}
              </Fact>
            );
          })}
        </FactGrid>
      </View>
    </Sheet>
  );
}

function ClockPhoto({
  photo,
  full = false,
  testID,
}: {
  readonly photo: MediaRef;
  readonly full?: boolean | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const runtime = usePayRuntime();
  const state = useThumbnailState(runtime.loadThumbnail, capturedThumbnailRef(photo));
  return <ThumbnailView state={state} full={full} testID={testID} />;
}

// ── the owner's setting ────────────────────────────────────────────────────────────────────────

function AttendanceSettingStep({
  chrome,
  current,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.attendanceSet',
}: {
  readonly chrome: ScreenChrome;
  readonly current: AttendanceSetting;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useAttendanceForm(current, onDone);
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: tpay('pay.discard.title'),
      message: tpay('pay.discard.message'),
      confirm: tpay('pay.discard.confirm'),
      keep: tpay('pay.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  const { runner, problem } = form;
  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.attendanceSet.title')}
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={tpay('pay.attendanceSet.save')}
      onPrimary={form.submit}
      primaryDisabled={problem !== null || form.locating}
      primaryHint={problem === null ? undefined : tpay(problem)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <TextInput
        label={tpay('pay.attendanceSet.start')}
        value={form.start}
        onChangeText={form.setStart}
        placeholder={tpay('pay.attendanceSet.startPlaceholder')}
        keyboardType="numbers-and-punctuation"
        testID={`${testID}.start`}
      />
      <View style={styles.field}>
        <TextInput
          label={tpay('pay.attendanceSet.grace')}
          value={form.grace}
          onChangeText={form.setGrace}
          suffix={tpay('pay.attendanceSet.graceUnit')}
          keyboardType="number-pad"
          maxLength={3}
          testID={`${testID}.grace`}
        />
      </View>
      <View style={styles.spotField}>
        <TextInput
          label={tpay('pay.attendanceSet.spot')}
          labelAction={
            form.useHere === null ? undefined : (
              <TextButton
                label={tpay(form.locating ? 'pay.clock.locating' : 'pay.attendanceSet.useHere')}
                onPress={form.useHere}
                disabled={form.locating}
                testID={`${testID}.useHere`}
              />
            )
          }
          value={form.spot}
          onChangeText={form.setSpot}
          placeholder={tpay('pay.attendanceSet.spotPlaceholder')}
          keyboardType="numbers-and-punctuation"
          errorMessage={form.hereNote === null ? undefined : tpay(form.hereNote)}
          testID={`${testID}.spot`}
        />
        {/* What the spot does, and the spot on a map beside it to check it is the store. */}
        <View style={styles.spotRow}>
          <Text style={[styles.caption, styles.spotText]}>
            {tpay('pay.attendance.spotLine', { distance: distanceText(FAR_METERS) })}
          </Text>
          {form.mapUrl === null ? null : (
            <TextButton
              label={tpay('pay.attendance.seeMap')}
              onPress={() => {
                if (form.mapUrl !== null) void Linking.openURL(form.mapUrl);
              }}
              edge="end"
              testID={`${testID}.map`}
            />
          )}
        </View>
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  mine: { gap: space.xs },
  mineName: { ...type.caption, color: color.textMuted },
  mineStatus: { ...type.title, color: color.text },
  late: { ...type.bodySm, fontWeight: '600', color: color.warning },
  muted: { ...type.bodySm, color: color.textMuted },
  caption: { ...type.caption, color: color.textMuted },
  rowName: { ...type.bodyBold, color: color.text },
  todayRow: { paddingVertical: space.md, gap: space.xs },
  dayRow: {
    minHeight: touch.rowMin,
    marginHorizontal: -space.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: space.xs,
  },
  tally: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingVertical: space.md,
  },
  tallyName: { flex: 1 },
  tallyValue: { ...type.bodySm, fontWeight: '600', color: color.warning },
  startRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.sm,
    minHeight: touch.min,
  },
  startText: { flex: 1, minWidth: 160, gap: space.xs },
  startAction: { marginRight: -space.sm, marginLeft: 'auto' },
  filter: { marginTop: space['2xl'], marginBottom: space.lg },
  download: { marginTop: space.xl, alignItems: 'flex-start' },
  sheetBody: { gap: space.md, paddingBottom: space.md },
  notes: { gap: space.xs },
  dayPhoto: {
    marginTop: space.sm,
    width: size.photoStrip,
    height: size.photoStrip,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: color.surfaceAlt,
  },
  field: { marginTop: space.md },
  spotField: { marginTop: space.md, gap: space.xs },
  spotRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  spotText: { flexShrink: 1, flexGrow: 1 },
});
