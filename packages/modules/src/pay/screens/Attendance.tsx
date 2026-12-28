/**
 * Attendance on a phone ("Absen", owner decision 2026-12-10): clocking in and out with a photo, from
 * the account menu; and for the owners, Absensi beside Gaji in Tim, with who came late this month,
 * each day's clocks and their photos, and the store's start time and spot.
 */
import { openLink } from '../../screen-kit/screens/open-link.js';
import { formatDayInText, formatTime, t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  BottomActions,
  Button,
  color,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  Fact,
  FactGrid,
  InlineAction,
  ListRow,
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
  useViewport,
} from '@bolusi/ui';
import type { MediaRef } from '@bolusi/schemas';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  capturedThumbnailRef,
  useThumbnailState,
  type ActionRunner,
  type DiscardGuard,
  type StepBack,
  useDoneNote,
} from '../../screen-kit/index.js';
import { AskedPart } from '../../screen-kit/screens/asked-part.js';
import { DayField } from '../../screen-kit/screens/day-field.js';
import { DayStepper } from '../../screen-kit/screens/day-stepper.js';
import { ThumbnailView } from '../../screen-kit/screens/photo-thumb.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { ListDownloadButton } from '../../screen-kit/screens/list-tools.js';
import { Shown } from '../../screen-kit/screens/leave-step.js';
import { PickField, PickStep } from '../../screen-kit/screens/pick.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import {
  ActionErrorBanner,
  FlowScreen,
  Section,
  type PlaceHeader,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';

import {
  type AttendanceDay,
  type PersonDay,
  clockTimes,
  durationText,
  lateText,
  elsewhereText,
  leaveKindText,
  tallyLines,
  workNotes,
  hoursText,
  leaveDaysText,
} from '../attendance-days.js';
import {
  dayHeading,
  dayNotes,
  distanceText,
  filterEmpty,
  filterOptions,
  leaveRemoveText,
  lackingKind,
  leaveText,
  placeText,
  startLine,
  useAttendance,
  useAttendanceForm,
  useClock,
  type AttendanceFilter,
  type DayCheck,
} from '../attendance-view.js';
import { FAR_METERS, type LeaveKind } from '../attendance.js';
import type { AttendanceSetting, ClockRow, LeaveRow } from '../attendance-queries.js';
import {
  CORRECTION_FOR_ANYONE,
  useCorrectionRemove,
  useOwnAsks,
  type CorrectionStart,
} from '../clock-correction.js';
import {
  LEAVE_KINDS,
  LEAVE_MAX_DAYS,
  LEAVE_SPANS,
  leaveStartText,
  MAX_LEAVE_NOTE,
  useLeaveForm,
  useLeaveRemove,
  type LeaveSpan,
  type LeaveStartWith,
} from '../leave-form.js';
import { tpay } from '../i18n.js';
import { usePayRuntime, type PayPerson } from '../runtime.js';
import type { PersonSchedule } from '../schedule-form.js';
import { storeStarts, type StoreStarts } from '../schedule.js';
import type { StoreHoursRecord } from '../../repair/store-hours.js';
import { monthText } from '../statement-view.js';
import { ta } from '../../approvals/i18n.js';
import { CorrectionStep, ScheduleStep, SchedulesStep } from './AttendanceSteps.js';

// ── Absen ──────────────────────────────────────────────────────────────────────────────────────

export interface ClockScreenProps {
  readonly chrome: ScreenChrome;
  readonly now: () => number;
  readonly onBack: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /** Published while a forgotten clock is asked for, so hardware back closes that first. */
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  readonly testID?: string | undefined;
}

/** "Absen", and the step that asks for a clock that was forgotten. */
export function ClockScreen(props: ClockScreenProps): React.JSX.Element {
  const [asking, setAsking] = useState<CorrectionStart | null>(null);
  const [leave, setLeave] = useState<LeaveStartWith | null>(null);
  const { say } = useDoneNote();
  const close = useCallback(() => {
    setAsking(null);
    setLeave(null);
  }, []);
  const step = {
    chrome: props.chrome,
    now: props.now,
    onCancel: close,
    onDone: (notice: string): void => {
      say(notice);
      close();
    },
    onRegisterDiscardGuard: props.onRegisterDiscardGuard,
    onRegisterStepBack: props.onRegisterStepBack,
  };
  if (asking !== null) return <CorrectionStep {...step} start={asking} />;
  if (leave !== null) return <LeaveStep {...step} start={leave} people={[]} />;
  return <ClockToday {...props} onAsk={setAsking} onAskLeave={setLeave} />;
}

/**
 * The signed-in person's day so far and who else is in, with one button that clocks them in or out.
 * A day they never clocked out of is asked about first, the oldest one. The photo is of themselves, on the front camera; the place is the device's, when it has one.
 */
function ClockToday({
  chrome,
  now,
  onBack,
  onAsk,
  onAskLeave,
  testID = 'pay.clock',
}: ClockScreenProps & {
  readonly onAsk: (start: CorrectionStart) => void;
  readonly onAskLeave: (start: LeaveStartWith) => void;
}): React.JSX.Element {
  const runtime = usePayRuntime();
  const clock = useClock(now);
  const { today, mine, status, start, people, next, phase, runner, locationNote } = clock;
  const forgotten = useOwnAsks(now);
  const { withdraw } = forgotten;
  const working = phase !== 'idle';
  // Everyone else at the store today; the signed-in person's own day leads the screen.
  const others = people.filter((person) => person.userId !== runtime.userId);
  return (
    <FlowScreen
      chrome={chrome}
      title={tpay('pay.clock.title')}
      dirty={false}
      onBack={onBack}
      primaryLabel={tpay(
        clock.done ? 'pay.clock.close' : next === 'in' ? 'pay.clock.in' : 'pay.clock.out',
      )}
      onPrimary={clock.done ? onBack : clock.clock}
      primaryDisabled={phase === 'locating' || today.status !== 'ready'}
      primaryHint={
        phase === 'locating'
          ? tpay('pay.clock.locating')
          : locationNote === null
            ? undefined
            : tpay(locationNote === 'off' ? 'pay.clock.locationOff' : 'pay.clock.locationDenied')
      }
      busy={working && phase !== 'locating'}
      errorCode={runner.errorCode ?? withdraw.runner.errorCode}
      onClearError={() => {
        runner.clearError();
        withdraw.runner.clearError();
      }}
      overlay={
        withdraw.confirming === null ? undefined : (
          <ConfirmSheet
            title={withdraw.copy.title}
            message={withdraw.copy.message}
            confirmLabel={withdraw.copy.confirm}
            onConfirm={withdraw.confirm}
            cancelLabel={t('core.action.back')}
            onCancel={withdraw.cancel}
            testID={`${testID}.withdrawConfirm`}
          />
        )
      }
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
          {forgotten.unclosed === null ? null : (
            <View style={styles.unclosed}>
              <Banner
                variant="warning"
                message={tpay('pay.correction.unclosed', {
                  date: formatDayInText(forgotten.unclosed.inAt),
                })}
                actionLabel={tpay('pay.correction.unclosedAction')}
                onAction={() => onAsk(forgotten.startWith(forgotten.unclosed))}
                testID={`${testID}.unclosed`}
              />
            </View>
          )}
          <View style={styles.mine} testID={`${testID}.mine`}>
            <View style={styles.mineTop}>
              <Text style={styles.mineName}>{runtime.nameOf(runtime.userId) ?? ''}</Text>
              {forgotten.offered ? (
                <TextButton
                  label={tpay('pay.correction.open')}
                  onPress={() => onAsk(forgotten.startWith(null))}
                  edge="end"
                  testID={`${testID}.forgot`}
                />
              ) : null}
            </View>
            <Text style={styles.mineStatus} testID={`${testID}.status`}>
              {status}
            </Text>
            {mine !== null && mine.late > 0 ? (
              <Text style={styles.late} testID={`${testID}.late`}>
                {lateText(mine.late)}
              </Text>
            ) : null}
            {start === null ? null : <Text style={styles.muted}>{start}</Text>}
            {/* What clocking takes, said quietly: the button is the screen's one step. */}
            {clock.done ? null : (
              <Text style={styles.caption} testID={`${testID}.hint`}>
                {tpay('pay.clock.hint')}
              </Text>
            )}
          </View>
          {forgotten.offered ? (
            <TextButton
              label={tpay('pay.leave.ask')}
              onPress={() => onAskLeave(forgotten.startLeave())}
              edge="start"
              testID={`${testID}.askLeave`}
            />
          ) : null}
          {forgotten.asks.length === 0 ? null : (
            <Section title={tpay('pay.correction.mine')} testID={`${testID}.asks`}>
              <Rows>
                {forgotten.asks.map((ask) => (
                  <View key={ask.id} style={styles.askRow} testID={`${testID}.ask.${ask.id}`}>
                    <InlineAction
                      besideMax={1 / 3}
                      action={
                        ask.waiting ? (
                          <TextButton
                            label={ta('approvals.action.withdraw')}
                            tone="danger"
                            onPress={() =>
                              withdraw.ask({
                                id: ask.id,
                                status: 'waiting',
                                amount: 0,
                                approvalKind: ask.kind,
                              })
                            }
                            testID={`${testID}.ask.${ask.id}.withdraw`}
                          />
                        ) : null
                      }
                    >
                      <View style={styles.askText}>
                        <Text style={styles.rowName}>{ask.title}</Text>
                        <Text style={styles.muted}>{ask.standing}</Text>
                      </View>
                    </InlineAction>
                  </View>
                ))}
              </Rows>
            </Section>
          )}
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
  | { readonly kind: 'list' }
  | {
      readonly kind: 'setting';
      readonly current: AttendanceSetting;
      readonly hours: StoreHoursRecord;
    }
  | {
      readonly kind: 'correct';
      readonly start: CorrectionStart;
      readonly people: readonly PayPerson[];
    }
  | {
      readonly kind: 'schedules';
      readonly people: readonly PayPerson[];
      readonly storeStarts: StoreStarts;
      /** The person whose week is open; null on the list. */
      readonly picked: PersonSchedule | null;
    }
  | {
      readonly kind: 'leave';
      readonly start: LeaveStartWith;
      readonly people: readonly { readonly id: string; readonly name: string }[];
    };

export interface AttendanceSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly now: () => number;
  /** Published while the setting is open, so hardware back closes it first; null on the list. */
  readonly onRegisterBack?: ((back: (() => void) | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

/** Absensi in Tim: the month's late list and days, and the owner's setting as a step. */
export function AttendanceSurface({
  chrome,
  place,
  now,
  onRegisterBack,
  onRegisterDiscardGuard,
}: AttendanceSurfaceProps): React.JSX.Element {
  const [view, setView] = useState<AttendanceView>({ kind: 'list' });
  const { note: notice, say: setNotice } = useDoneNote();
  const toList = (): void => {
    onRegisterBack?.(null);
    setView({ kind: 'list' });
  };
  const step = (): React.JSX.Element | null => {
    if (view.kind === 'leave') {
      return (
        <LeaveStep
          chrome={chrome}
          now={now}
          start={view.start}
          people={view.people}
          onCancel={toList}
          onDone={(notice) => {
            setNotice(notice);
            toList();
          }}
          onRegisterDiscardGuard={onRegisterDiscardGuard}
        />
      );
    }
    if (view.kind === 'correct') {
      return (
        <CorrectionStep
          chrome={chrome}
          now={now}
          start={view.start}
          people={view.people}
          onCancel={toList}
          onDone={(notice) => {
            setNotice(notice);
            toList();
          }}
          onRegisterDiscardGuard={onRegisterDiscardGuard}
        />
      );
    }
    if (view.kind === 'schedules') {
      const { picked } = view;
      const toPeople = (): void => {
        onRegisterBack?.(toList);
        setView({ ...view, picked: null });
      };
      return picked === null ? (
        <SchedulesStep
          chrome={chrome}
          people={view.people}
          onCancel={toList}
          onPick={(one) => {
            onRegisterBack?.(toPeople);
            setView({ ...view, picked: one });
          }}
        />
      ) : (
        <ScheduleStep
          chrome={chrome}
          picked={picked}
          storeStarts={view.storeStarts}
          onCancel={toPeople}
          onDone={(notice) => {
            setNotice(notice);
            toPeople();
          }}
          onRegisterDiscardGuard={onRegisterDiscardGuard}
        />
      );
    }
    if (view.kind === 'setting') {
      return (
        <AttendanceSettingStep
          chrome={chrome}
          current={view.current}
          hours={view.hours}
          onCancel={toList}
          onDone={() => {
            setNotice(tpay('pay.attendanceSet.done'));
            toList();
          }}
          onRegisterDiscardGuard={onRegisterDiscardGuard}
        />
      );
    }
    return null;
  };
  const open = step();
  return (
    <>
      {/* The list stays under an open step, so its month, filter and place are kept. */}
      <Shown when={open === null}>
        <AttendanceList
          chrome={chrome}
          place={place}
          now={now}
          notice={notice}
          onClearNotice={() => setNotice(null)}
          onSet={(current, hours) => {
            setNotice(null);
            onRegisterBack?.(toList);
            setView({ kind: 'setting', current, hours });
          }}
          onLeave={(start, people) => {
            setNotice(null);
            onRegisterBack?.(toList);
            setView({ kind: 'leave', start, people });
          }}
          onCorrect={(start, people) => {
            setNotice(null);
            onRegisterBack?.(toList);
            setView({ kind: 'correct', start, people });
          }}
          onSchedules={(people, storeStarts) => {
            setNotice(null);
            onRegisterBack?.(toList);
            setView({ kind: 'schedules', people, storeStarts, picked: null });
          }}
          onNotice={setNotice}
        />
      </Shown>
      {open}
    </>
  );
}

function AttendanceList({
  chrome,
  place,
  now,
  notice,
  onClearNotice,
  onSet,
  onLeave,
  onCorrect,
  onSchedules,
  onNotice,
  testID = 'pay.attendance',
}: {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly now: () => number;
  readonly notice: string | null;
  readonly onClearNotice: () => void;
  readonly onSet: (current: AttendanceSetting, hours: StoreHoursRecord) => void;
  readonly onLeave: (
    start: LeaveStartWith,
    people: readonly { readonly id: string; readonly name: string }[],
  ) => void;
  readonly onCorrect: (start: CorrectionStart, people: readonly PayPerson[]) => void;
  readonly onSchedules: (people: readonly PayPerson[], storeStarts: StoreStarts) => void;
  readonly onNotice: (notice: string) => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const attendance = useAttendance(now);
  const { read, setting, tallies, worked, days } = attendance;
  const [sheet, setSheet] = useState<'more' | 'hours' | null>(null);
  const [opened, setOpened] = useState<{ day: AttendanceDay; person: PersonDay } | null>(null);
  // Leave asked to be taken away: asked again over the screen, in place of the day's sheet.
  const [removing, setRemoving] = useState<LeaveRow | null>(null);
  const remover = useLeaveRemove((leave) => {
    setOpened(null);
    onNotice(tpay('pay.leave.removed', { kind: leaveKindText(leave.kind) }));
  });
  // An added clock asked to be taken away, likewise.
  const [dropping, setDropping] = useState<ClockRow | null>(null);
  const dropper = useCorrectionRemove(() => {
    setOpened(null);
    onNotice(tpay('pay.correction.removed'));
  });
  const starts = storeStarts(setting?.startMinutes ?? null, attendance.hours);
  const start = setting === null ? null : startLine(setting, starts);
  /** Whoever keeps Absensi, on a colleague's day. */
  const keeps = (userId: string): boolean =>
    attendance.canRecordLeave && attendance.leavePeople.some((one) => one.id === userId);
  const keepsAny = attendance.canRecordLeave && attendance.leavePeople.length > 0;
  // What is needed now and then waits behind "Lainnya", beside the everyday "Catat cuti".
  const more = [
    ...(worked.length > 0
      ? [
          {
            key: 'hours',
            label: tpay('pay.attendance.hoursTitle'),
            onPress: () => setSheet('hours'),
          },
        ]
      : []),
    ...(keepsAny && setting !== null
      ? [
          {
            key: 'schedules',
            label: tpay('pay.schedule.title'),
            onPress: () => onSchedules(attendance.leavePeople, starts),
          },
          {
            key: 'addClock',
            label: tpay('pay.correction.add'),
            onPress: () => onCorrect(CORRECTION_FOR_ANYONE, attendance.leavePeople),
          },
        ]
      : []),
  ];
  const moreButton =
    more.length === 0 ? undefined : (
      <Button
        label={tpay('pay.person.more')}
        variant="secondary"
        onPress={() => setSheet('more')}
        testID={`${testID}.more.open`}
      />
    );
  return (
    <AppShell
      scrollable
      title={place.title}
      titleVariant="root"
      onBack={place.onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        keepsAny ? (
          <BottomActions
            primary={
              <Button
                label={tpay('pay.leave.add')}
                onPress={() => onLeave({ userId: null, day: null }, attendance.leavePeople)}
                testID={`${testID}.leave`}
              />
            }
            more={moreButton}
          />
        ) : (
          moreButton
        )
      }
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
        removing !== null ? (
          <ConfirmSheet
            title={tpay('pay.leave.removeTitle', { kind: leaveKindText(removing.kind) })}
            message={leaveRemoveText(removing)}
            confirmLabel={tpay('pay.leave.removeConfirm')}
            onConfirm={() => {
              const leave = removing;
              setRemoving(null);
              remover.remove(leave);
            }}
            cancelLabel={tpay('pay.leave.removeKeep')}
            onCancel={() => setRemoving(null)}
            testID={`${testID}.open.removeConfirm`}
          />
        ) : dropping !== null ? (
          <ConfirmSheet
            title={tpay('pay.correction.removeTitle', { time: formatTime(dropping.at) })}
            message={tpay('pay.correction.removeMessage')}
            confirmLabel={tpay('pay.correction.removeConfirm')}
            onConfirm={() => {
              const clock = dropping;
              setDropping(null);
              dropper.remove(clock);
            }}
            cancelLabel={tpay('pay.correction.removeKeep')}
            onCancel={() => setDropping(null)}
            testID={`${testID}.open.dropConfirm`}
          />
        ) : sheet === 'more' ? (
          <Sheet
            title={tpay('pay.person.more')}
            onClose={() => setSheet(null)}
            closeLabel={t('core.action.close')}
            testID={`${testID}.more`}
          >
            <Rows>
              {more.map((item) => (
                <ListRow
                  key={item.key}
                  primaryText={item.label}
                  onPress={() => {
                    setSheet(null);
                    item.onPress();
                  }}
                  testID={`${testID}.more.${item.key}`}
                />
              ))}
            </Rows>
          </Sheet>
        ) : sheet === 'hours' ? (
          <Sheet
            title={tpay('pay.attendance.hoursTitle')}
            subtitle={monthText(attendance.month)}
            onClose={() => setSheet(null)}
            closeLabel={t('core.action.close')}
            testID={`${testID}.hours`}
          >
            <Rows>
              {worked.map((tally) => (
                <View
                  key={tally.userId}
                  style={styles.tally}
                  testID={`${testID}.hours.${tally.userId}`}
                >
                  <View style={styles.tallyName}>
                    <ValueText lines={2} style={styles.rowName}>
                      {tally.name}
                    </ValueText>
                    {workNotes(tally).map((note) => (
                      <Text key={note} style={styles.muted}>
                        {note}
                      </Text>
                    ))}
                  </View>
                  <Text style={styles.rowName}>{durationText(tally.minutes)}</Text>
                </View>
              ))}
            </Rows>
          </Sheet>
        ) : opened === null ? null : (
          <PersonDaySheet
            day={opened.day}
            person={opened.person}
            dayCheck={attendance.dayCheck}
            onClose={() => setOpened(null)}
            onChecked={() => setOpened(null)}
            onRecordLeave={
              attendance.canRecordLeave &&
              opened.person.absent &&
              attendance.leavePeople.some((one) => one.id === opened.person.userId)
                ? () => {
                    setOpened(null);
                    onLeave(
                      { userId: opened.person.userId, day: opened.day.day },
                      attendance.leavePeople,
                    );
                  }
                : null
            }
            onRemoveLeave={
              attendance.canRecordLeave && opened.person.userId !== attendance.readerId
                ? setRemoving
                : null
            }
            onChangeLeave={
              keeps(opened.person.userId)
                ? (leave) => {
                    setOpened(null);
                    onLeave(
                      { userId: leave.userId, day: null, change: leave },
                      attendance.leavePeople,
                    );
                  }
                : null
            }
            onAddClock={
              keeps(opened.person.userId)
                ? () => {
                    const { day, person } = opened;
                    setOpened(null);
                    onCorrect(
                      {
                        userId: person.userId,
                        name: person.name,
                        kind: lackingKind(person),
                        day: day.day,
                      },
                      attendance.leavePeople,
                    );
                  }
                : null
            }
            onDropClock={keeps(opened.person.userId) ? setDropping : null}
            runners={[remover.runner, dropper.runner]}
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
              {start ??
                tpay(attendance.canSet ? 'pay.attendance.noStart' : 'pay.attendance.noStartOwner')}
            </Text>
          </View>
          {attendance.canSet ? (
            <View style={styles.startAction}>
              <TextButton
                label={tpay(start === null ? 'pay.attendance.setup' : 'pay.attendanceSet.edit')}
                onPress={() => onSet(setting, attendance.hours)}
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
      ) : read.data.clocks.length === 0 && read.data.leaves.length === 0 ? (
        <EmptyState title={tpay('pay.attendance.empty')} testID={`${testID}.empty`} />
      ) : (
        <>
          {setting?.startMinutes === null && tallies.length === 0 ? null : (
            <Section title={tpay('pay.attendance.lateTitle')} testID={`${testID}.late`}>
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
                      <View style={styles.tallyValues}>
                        {tallyLines(tally).map((line) => (
                          <Text
                            key={line.text}
                            style={[styles.tallyValue, line.warns ? null : styles.tallyQuiet]}
                          >
                            {line.text}
                          </Text>
                        ))}
                      </View>
                    </View>
                  ))}
                </Rows>
              )}
            </Section>
          )}
          <View style={styles.filter}>
            <View style={styles.filterViews}>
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
            <ListDownloadButton
              download={attendance.download(attendance.rows)}
              narrowed={attendance.filter !== 'all'}
              testID={testID}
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
      accessibilityLabel={[
        person.name,
        clockTimes(person),
        ...(person.leave === null ? [] : [leaveText(person.leave)]),
        ...(person.elsewhere === null ? [] : [elsewhereText(person.elsewhere)]),
        ...(person.dayOff ? [tpay('pay.schedule.dayOff')] : []),
        ...notes,
      ]
        .filter((part) => part !== '')
        .join(', ')}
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
      {clockTimes(person) === '' ? null : <Text style={styles.muted}>{clockTimes(person)}</Text>}
      {person.leave === null ? null : (
        <Text style={styles.leave} testID={`${testID}.leave`}>
          {leaveText(person.leave)}
        </Text>
      )}
      {person.elsewhere === null ? null : (
        <Text style={styles.muted} testID={`${testID}.elsewhere`}>
          {elsewhereText(person.elsewhere)}
        </Text>
      )}
      {person.dayOff ? <Text style={styles.muted}>{tpay('pay.schedule.dayOff')}</Text> : null}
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
  onRecordLeave,
  onRemoveLeave,
  onChangeLeave,
  onAddClock,
  onDropClock,
  runners,
  testID,
}: {
  readonly day: AttendanceDay;
  readonly person: PersonDay;
  readonly dayCheck: DayCheck;
  readonly onClose: () => void;
  readonly onChecked: () => void;
  /** A missing day opened by whoever records leave: record it from here. */
  readonly onRecordLeave: (() => void) | null;
  /** Asks to take the day's leave away; null for whoever may not. */
  readonly onRemoveLeave: ((leave: LeaveRow) => void) | null;
  /** Opens the day's leave to be changed; null for whoever may not. */
  readonly onChangeLeave: ((leave: LeaveRow) => void) | null;
  /** Adds a clock they forgot; null for whoever may not. */
  readonly onAddClock: (() => void) | null;
  /** Asks to take an added clock away. */
  readonly onDropClock: ((clock: ClockRow) => void) | null;
  /** What is taken away, run by the screen so its question sits over the screen. */
  readonly runners: readonly ActionRunner[];
  readonly testID: string;
}): React.JSX.Element {
  const check = dayCheck.check(person, onChecked);
  const runtime = usePayRuntime();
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
  const notes = dayNotes(person, true);
  const leave = person.leave;
  const running = [dayCheck.runner, ...runners];
  const errorCode = running.find((runner) => runner.errorCode !== null)?.errorCode ?? null;
  const busy = running.some((runner) => runner.busy);
  return (
    <Sheet
      title={person.name}
      subtitle={dayHeading(day)}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        check !== null ? (
          <Button
            label={tpay('pay.attendance.check')}
            onPress={check}
            busy={dayCheck.runner.busy}
            fill
            testID={`${testID}.check`}
          />
        ) : onRecordLeave !== null ? (
          <Button
            label={tpay('pay.leave.add')}
            onPress={onRecordLeave}
            variant="secondary"
            fill
            testID={`${testID}.recordLeave`}
          />
        ) : undefined
      }
      testID={testID}
    >
      <View style={styles.sheetBody}>
        {errorCode === null ? null : (
          <ActionErrorBanner
            errorCode={errorCode}
            onDismiss={() => {
              for (const runner of running) runner.clearError();
            }}
            testID={`${testID}.error`}
          />
        )}
        {leave === null ? null : (
          <FactGrid>
            <Fact
              label={tpay('pay.leave.kindLabel')}
              value={leaveKindText(leave.kind)}
              testID={`${testID}.leaveKind`}
            />
            <Fact label={tpay('pay.leave.dates')} value={leaveDaysText(leave)} />
            {leave.hours === null ? null : (
              <Fact label={tpay('pay.leave.hours')} value={hoursText(leave.hours)} />
            )}
            {leave.note === null ? null : (
              <Fact label={tpay('pay.leave.noteFact')} value={leave.note} />
            )}
            <Fact
              label={tpay('pay.leave.recordedBy')}
              value={runtime.nameOf(leave.createdBy) ?? tpay('pay.attendance.someone')}
            />
          </FactGrid>
        )}
        {/* Taking leave away is quiet and set apart: the sheet's next step is to close it. */}
        {leave !== null && onRemoveLeave !== null ? (
          <View style={styles.removeRow}>
            {onChangeLeave === null ? null : (
              <TextButton
                label={tpay('pay.leave.edit')}
                onPress={() => onChangeLeave(leave)}
                disabled={busy}
                edge="start"
                testID={`${testID}.changeLeave`}
              />
            )}
            <TextButton
              label={tpay('pay.leave.remove')}
              tone="danger"
              onPress={() => onRemoveLeave(leave)}
              disabled={busy}
              edge="start"
              testID={`${testID}.removeLeave`}
            />
          </View>
        ) : null}
        {notes.length === 0 && onAddClock === null ? null : (
          <View style={styles.notesRow}>
            {/* The day's gap beside what fills it; anything else to look at stands below. */}
            {notes[0] === undefined ? null : (
              <Text style={[styles.late, styles.leadNote]}>{notes[0]}</Text>
            )}
            {onAddClock === null ? null : (
              <View style={styles.notesAction}>
                <TextButton
                  label={tpay(
                    person.unclosed ? 'pay.correction.unclosedAction' : 'pay.correction.add',
                  )}
                  onPress={onAddClock}
                  edge={notes.length === 0 ? 'start' : 'end'}
                  testID={`${testID}.addClock`}
                />
              </View>
            )}
          </View>
        )}
        {notes.slice(1).map((note) => (
          <Text key={note} style={styles.late}>
            {note}
          </Text>
        ))}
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
                <Text style={styles.caption}>{placeText(clock, runtime.nameOf)}</Text>
                {clock.added === null || onDropClock === null ? null : (
                  <TextButton
                    label={tpay('pay.leave.remove')}
                    tone="danger"
                    onPress={() => onDropClock(clock)}
                    disabled={busy}
                    edge="start"
                    testID={`${testID}.dropClock.${clock.id}`}
                  />
                )}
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

// ── leave ──────────────────────────────────────────────────────────────────────────────────────

/**
 * "Catat cuti atau izin": whose, which kind, from which day and for how many days, and why. The same
 * step changes a record, and asks for one's own leave.
 */
function LeaveStep({
  chrome,
  now,
  start,
  people,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  onRegisterStepBack,
  testID = 'pay.leave',
}: {
  readonly chrome: ScreenChrome;
  readonly now: () => number;
  readonly start: LeaveStartWith;
  readonly people: readonly { readonly id: string; readonly name: string }[];
  readonly onDone: (notice: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { textScale } = useViewport();
  const form = useLeaveForm(start, people, now, onDone);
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
  const { requestLeave } = discard;
  useEffect(() => {
    onRegisterStepBack?.(() => {
      requestLeave(onCancel);
      return true;
    });
    return () => onRegisterStepBack?.(null);
  }, [onRegisterStepBack, requestLeave, onCancel]);
  // A store with many people finds one by name in a step of its own; the form keeps what was typed.
  const [picking, setPicking] = useState(false);
  const options = people.map((person) => ({ id: person.id, title: person.name }));
  const { runner } = form;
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
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={form.submitLabel}
      onPrimary={form.submit}
      primaryDisabled={form.missing !== null}
      primaryHint={form.missing === null ? undefined : tpay(form.missing)}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {start.userId === null ? (
        <AskedPart asked={form.missing === 'pay.leave.missingPerson'}>
          <Text style={styles.fieldLabel}>{tpay('pay.leave.person')}</Text>
          <View testID={`${testID}.people`}>
            <PickField
              options={options}
              value={form.userId}
              onChange={form.setUserId}
              onOpen={() => setPicking(true)}
              placeholder={tpay('pay.leave.personPick')}
              testID={`${testID}.person`}
            />
          </View>
        </AskedPart>
      ) : null}
      <View style={start.userId === null ? styles.group : undefined}>
        <Text style={styles.fieldLabel}>{tpay('pay.leave.kindLabel')}</Text>
        <SegmentedControl<LeaveKind>
          options={LEAVE_KINDS.map((kind) => ({ value: kind, label: leaveKindText(kind) }))}
          value={form.kind}
          onChange={form.setKind}
          testID={`${testID}.kind`}
        />
      </View>
      <View style={styles.group}>
        <AskedPart asked={form.missing === 'pay.leave.badDate'}>
          <Text style={styles.fieldLabel}>
            {tpay(form.byHours ? 'pay.leave.onDay' : 'pay.leave.from')}
          </Text>
          <SegmentedControl
            options={form.starts.map((from) => ({ value: from, label: leaveStartText(from) }))}
            value={form.from}
            onChange={form.setFrom}
            testID={`${testID}.from`}
          />
          {form.from === 'other' ? (
            <View style={styles.field}>
              <DayField
                label={tpay('pay.leave.dateField')}
                value={form.fromOther}
                onChange={form.setFromOther}
                now={Date.now()}
                testID={`${testID}.date`}
              />
            </View>
          ) : null}
        </AskedPart>
      </View>
      {form.offersHours ? (
        <View style={styles.group}>
          <Text style={styles.fieldLabel}>{tpay('pay.leave.span')}</Text>
          <SegmentedControl<LeaveSpan>
            options={LEAVE_SPANS.map((span) => ({
              value: span,
              label: tpay(`pay.leave.spanOf.${span}`),
            }))}
            value={form.span}
            onChange={form.setSpan}
            testID={`${testID}.span`}
          />
        </View>
      ) : null}
      {form.byHours ? (
        <View style={styles.group}>
          <AskedPart
            asked={
              form.missing === 'pay.leave.missingHours' ||
              form.missing === 'pay.leave.badHours' ||
              form.missing === 'pay.correction.badTime'
            }
          >
            <View style={styles.hoursRow}>
              <View style={[styles.hour, { flexBasis: HOUR_WIDTH * textScale }]}>
                <TextInput
                  label={tpay('pay.leave.fromTime')}
                  value={form.fromTime}
                  onChangeText={form.setFromTime}
                  placeholder={tpay('pay.attendanceSet.startPlaceholder')}
                  keyboardType="numbers-and-punctuation"
                  maxLength={5}
                  testID={`${testID}.fromTime`}
                />
              </View>
              <View style={[styles.hour, { flexBasis: HOUR_WIDTH * textScale }]}>
                <TextInput
                  label={tpay('pay.leave.toTime')}
                  value={form.toTime}
                  onChangeText={form.setToTime}
                  placeholder={tpay('pay.leave.toPlaceholder')}
                  keyboardType="numbers-and-punctuation"
                  maxLength={5}
                  testID={`${testID}.toTime`}
                />
              </View>
            </View>
          </AskedPart>
        </View>
      ) : (
        <View style={styles.group}>
          <AskedPart asked={form.missing === 'pay.leave.badDays'}>
            <QuantityStepper
              label={tpay('pay.leave.days')}
              value={form.days}
              onChange={form.setDays}
              min={1}
              max={LEAVE_MAX_DAYS}
              decreaseLabel={tpay('pay.leave.fewer')}
              increaseLabel={tpay('pay.leave.more')}
              caption={
                form.until === null ? undefined : tpay('pay.leave.until', { date: form.until })
              }
              testID={`${testID}.days`}
            />
          </AskedPart>
        </View>
      )}
      <View style={styles.group}>
        <AskedPart asked={form.missing === 'pay.leave.missingReason'}>
          <TextInput
            label={form.noteLabel}
            value={form.note}
            onChangeText={form.setNote}
            maxLength={MAX_LEAVE_NOTE}
            testID={`${testID}.note`}
          />
        </AskedPart>
        <Text style={[styles.caption, styles.field]}>{tpay('pay.leave.noPay')}</Text>
      </View>
    </FlowScreen>
  );
}

// ── the owner's setting ────────────────────────────────────────────────────────────────────────

function AttendanceSettingStep({
  chrome,
  current,
  hours,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'pay.attendanceSet',
}: {
  readonly chrome: ScreenChrome;
  readonly current: AttendanceSetting;
  readonly hours: StoreHoursRecord;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useAttendanceForm(current, hours, onDone);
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
      dirty="asks"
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
      <AskedPart asked={problem === 'pay.attendanceSet.badStart'}>
        <TextInput
          label={tpay('pay.attendanceSet.start')}
          value={form.start}
          onChangeText={form.setStart}
          placeholder={tpay('pay.attendanceSet.startPlaceholder')}
          keyboardType="numbers-and-punctuation"
          testID={`${testID}.start`}
        />
      </AskedPart>
      {form.startNote === null ? null : (
        <Text style={[styles.caption, styles.startNote]} testID={`${testID}.others`}>
          {form.startNote}
        </Text>
      )}
      <View style={styles.field}>
        <AskedPart asked={problem === 'pay.attendanceSet.badGrace'}>
          <TextInput
            label={tpay('pay.attendanceSet.grace')}
            value={form.grace}
            onChangeText={form.setGrace}
            suffix={tpay('pay.attendanceSet.graceUnit')}
            keyboardType="number-pad"
            maxLength={3}
            testID={`${testID}.grace`}
          />
        </AskedPart>
      </View>
      <View style={styles.spotField}>
        <AskedPart
          asked={
            problem === 'pay.attendanceSet.badSpot' || problem === 'pay.attendanceSet.spotAbroad'
          }
        >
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
        </AskedPart>
        {/* What the spot does, and the spot on a map beside it to check it is the store. */}
        <View style={styles.spotRow}>
          <Text style={[styles.caption, styles.spotText]}>
            {tpay('pay.attendance.spotLine', { distance: distanceText(FAR_METERS) })}
          </Text>
          {form.mapUrl === null ? null : (
            <TextButton
              label={tpay('pay.attendance.seeMap')}
              onPress={() => {
                if (form.mapUrl !== null) void openLink(form.mapUrl);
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

/** Room for the example time in one of the two hour fields; side by side only where both have it. */
const HOUR_WIDTH = 140;

const styles = StyleSheet.create({
  mine: { gap: space.xs },
  unclosed: { marginBottom: space.lg },
  mineTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  askRow: { paddingVertical: space.md },
  askText: { gap: space.xs },
  mineName: { ...type.caption, color: color.textMuted, flexShrink: 1 },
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
  tally: { paddingVertical: space.md, gap: space.xs },
  tallyName: {},
  tallyValues: { gap: space.xs },
  tallyValue: { ...type.bodySm, fontWeight: '600', color: color.warning },
  tallyQuiet: { fontWeight: '400', color: color.textMuted },
  removeRow: { marginTop: space.lg, flexDirection: 'row', gap: space.xl },
  leave: { ...type.bodySm, color: color.text },
  fieldLabel: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  group: { marginTop: space.xl },
  startRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.sm,
    minHeight: touch.min,
  },
  startText: { flex: 1, minWidth: 220, gap: space.xs },
  startAction: { marginRight: -space.sm, marginLeft: 'auto' },
  filter: {
    marginTop: space['2xl'],
    marginBottom: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  filterViews: { flex: 1, minWidth: 0 },
  sheetBody: { gap: space.md, paddingBottom: space.md },
  notesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: space.md,
  },
  leadNote: { flexShrink: 1 },
  notesAction: { flexShrink: 0 },
  dayPhoto: {
    marginTop: space.sm,
    width: size.photoStrip,
    height: size.photoStrip,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: color.surfaceAlt,
  },
  field: { marginTop: space.md },
  hoursRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  hour: { flexGrow: 1 },
  startNote: { marginTop: space.xs },
  spotField: { marginTop: space.md, gap: space.xs },
  spotRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  spotText: { flexShrink: 1, flexGrow: 1 },
});
