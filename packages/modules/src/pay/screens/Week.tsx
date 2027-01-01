/**
 * "Jadwal" on a phone: the store's week as a strip of seven days, and the chosen day's people under
 * it, with who is there for the repairs and for the sales. Someone pressed has that day changed, for
 * the date or every such weekday. What it shows and the rules are the PC's (../week-board-view.tsx).
 */
import { formatShortDate, t, weekdayNames } from '@bolusi/i18n';
import {
  AppShell,
  Avatar,
  Banner,
  border,
  BottomActions,
  Button,
  Chip,
  color,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  Fact,
  FactGrid,
  Icon,
  ListRow,
  LoadingState,
  radius,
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
  useViewport,
} from '@bolusi/ui';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useDoneNote, type DiscardGuard } from '../../screen-kit/index.js';
import { AskedPart } from '../../screen-kit/screens/asked-part.js';
import { DayStepper } from '../../screen-kit/screens/day-stepper.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { Shown } from '../../screen-kit/screens/leave-step.js';
import {
  ActionErrorBanner,
  FlowScreen,
  Section,
  type PlaceHeader,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import type { StoreHoursRecord } from '../../repair/store-hours.js';
import { hoursText, leaveDaysText, leaveKindText } from '../attendance-days.js';
import type { AttendanceSetting, LeaveRow } from '../attendance-queries.js';
import { leaveRemoveText, startLine } from '../attendance-view.js';
import { tpay } from '../i18n.js';
import { useLeaveRemove, type LeaveStartWith } from '../leave-form.js';
import { usePayRuntime, type PayPerson } from '../runtime.js';
import type { PersonSchedule } from '../schedule-form.js';
import type { StoreStarts } from '../schedule.js';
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
  weekDayHeading,
  weekDayMoment,
  type DayPicked,
  type DayScope,
  type DaySide,
  type WeekBoard,
  type WeekCell,
  type WeekDay,
} from '../week-board-view.js';
import { AttendanceSettingStep, LeaveStep } from './Attendance.js';
import { discardCopy, EndField, ScheduleStep } from './AttendanceSteps.js';

type View_ =
  | { readonly kind: 'board' }
  | {
      readonly kind: 'day';
      readonly picked: DayPicked;
      readonly people: readonly PayPerson[];
      readonly starts: StoreStarts;
    }
  | {
      readonly kind: 'leave';
      readonly start: LeaveStartWith;
      readonly people: readonly PayPerson[];
    }
  | { readonly kind: 'week'; readonly picked: PersonSchedule; readonly starts: StoreStarts }
  | {
      readonly kind: 'setting';
      readonly current: AttendanceSetting;
      readonly hours: StoreHoursRecord;
    };

export interface WeekSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly now: () => number;
  /** Published while a step is open, so hardware back closes it first; null on the week. */
  readonly onRegisterBack?: ((back: (() => void) | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

export function WeekSurface({
  chrome,
  place,
  now,
  onRegisterBack,
  onRegisterDiscardGuard,
}: WeekSurfaceProps): React.JSX.Element {
  const [view, setView] = useState<View_>({ kind: 'board' });
  const week = useWeekBoard(now);
  const { note, say } = useDoneNote();
  const toBoard = (): void => {
    onRegisterBack?.(null);
    setView({ kind: 'board' });
  };
  const open = (next: View_): void => {
    say(null);
    onRegisterBack?.(toBoard);
    setView(next);
  };
  const done = (notice: string): void => {
    say(notice);
    toBoard();
    week.retry();
  };
  const step = { chrome, onCancel: toBoard, onDone: done, onRegisterDiscardGuard };
  return (
    <>
      {/* The week stays under an open step, so its day and place are kept. */}
      <Shown when={view.kind === 'board'}>
        <WeekScreen
          chrome={chrome}
          place={place}
          now={now}
          week={week}
          notice={note}
          onClearNotice={() => say(null)}
          onOpen={open}
          onNotice={done}
        />
      </Shown>
      {view.kind === 'day' ? (
        <DayStep
          {...step}
          picked={view.picked}
          now={now}
          onLeave={() => {
            const { person, cell } = view.picked;
            open({
              kind: 'leave',
              people: view.people,
              start: {
                userId: person.id,
                day: cell.day,
                ...(cell.leave === null ? {} : { change: cell.leave }),
              },
            });
          }}
          onWeek={() => open({ kind: 'week', picked: view.picked, starts: view.starts })}
        />
      ) : view.kind === 'leave' ? (
        <LeaveStep {...step} now={now} start={view.start} people={view.people} />
      ) : view.kind === 'week' ? (
        <ScheduleStep {...step} picked={view.picked} storeStarts={view.starts} />
      ) : view.kind === 'setting' ? (
        <AttendanceSettingStep
          {...step}
          current={view.current}
          hours={view.hours}
          onDone={() => done(tpay('pay.attendanceSet.done'))}
        />
      ) : null}
    </>
  );
}

function WeekScreen({
  chrome,
  place,
  now,
  week,
  notice,
  onClearNotice,
  onOpen,
  onNotice,
  testID = 'pay.week',
}: {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly now: () => number;
  readonly week: ReturnType<typeof useWeekBoard>;
  readonly notice: string | null;
  readonly onClearNotice: () => void;
  readonly onOpen: (view: View_) => void;
  readonly onNotice: (notice: string) => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { textScale } = useViewport();
  const { board, setting, hours } = week;
  /** The day of the week on show; null for the one it opens on. */
  const [chosen, setChosen] = useState<number | null>(null);
  const [seen, setSeen] = useState<{ person: PayPerson; leave: LeaveRow } | null>(null);
  const [removing, setRemoving] = useState<LeaveRow | null>(null);
  const remover = useLeaveRemove((leave) => {
    setSeen(null);
    onNotice(tpay('pay.leave.removed', { kind: leaveKindText(leave.kind) }));
  });
  const today = board?.days.findIndex((one) => one.day === week.today) ?? -1;
  const index = chosen ?? Math.max(today, 0);
  const day = board?.days[index];
  const start = setting === null ? null : startLine(setting, week.starts);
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
        week.others.length === 0 ? undefined : (
          <BottomActions
            primary={
              <Button
                label={tpay('pay.leave.add')}
                variant="secondary"
                onPress={() =>
                  onOpen({
                    kind: 'leave',
                    start: { userId: null, day: day === undefined ? null : day.day },
                    people: week.others,
                  })
                }
                testID={`${testID}.leave`}
              />
            }
          />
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
            testID={`${testID}.seen.removeConfirm`}
          />
        ) : seen !== null ? (
          <LeaveSheet
            person={seen.person}
            leave={seen.leave}
            remover={remover.runner}
            onClose={() => setSeen(null)}
            onRemove={() => setRemoving(seen.leave)}
            onChange={() => {
              setSeen(null);
              onOpen({
                kind: 'leave',
                start: { userId: seen.person.id, day: null, change: seen.leave },
                people: week.others,
              });
            }}
            testID={`${testID}.seen`}
          />
        ) : undefined
      }
      testID={testID}
    >
      {place.sections}
      <DayStepper
        label={week.period}
        previousLabel={tpay('pay.week.previous')}
        nextLabel={tpay('pay.week.next')}
        onPrevious={() => {
          setChosen(0);
          week.previous();
        }}
        onNext={() => {
          setChosen(0);
          week.next();
        }}
        testID={`${testID}.period`}
      />
      {board === null || day === undefined ? (
        week.read.status === 'loading' || week.read.status === 'ready' ? (
          <LoadingState variant="skeleton" />
        ) : (
          <ErrorState
            title={tpay('pay.week.failed')}
            retryLabel={tpay('pay.clock.retry')}
            onRetry={week.retry}
            testID={`${testID}.error`}
          />
        )
      ) : board.rows.length === 0 ? (
        <EmptyState title={tpay('pay.week.empty')} testID={`${testID}.empty`} />
      ) : (
        <>
          <DayStrip
            board={board}
            index={index}
            today={week.today}
            now={now()}
            onPick={setChosen}
            testID={`${testID}.days`}
          />
          <Section
            title={weekDayHeading(day.day, now())}
            action={
              week.isThisWeek ? undefined : (
                <TextButton
                  label={tpay('pay.week.thisWeek')}
                  onPress={() => {
                    setChosen(null);
                    week.toThisWeek();
                  }}
                  testID={`${testID}.thisWeek`}
                />
              )
            }
            testID={`${testID}.day`}
          >
            {day.closed ? (
              <Text style={styles.muted}>{tpay('pay.week.closed')}</Text>
            ) : (
              <View style={styles.sides}>
                {board.sides.map((side) => (
                  <SideChip key={side} one={day} side={side} testID={`${testID}.side.${side}`} />
                ))}
              </View>
            )}
            <Rows style={styles.rows}>
              {board.rows.map((row) => {
                const cell = row.cells[index]!;
                return (
                  <ListRow
                    key={row.person.id}
                    emphasis
                    primaryText={row.person.name}
                    secondaryText={[
                      week.isOwn(row) ? tpay('pay.week.you') : null,
                      sidesText(row.sides),
                      cellNote(cell),
                    ]
                      .filter((part) => part !== null)
                      .join(' · ')}
                    leading={
                      <Avatar
                        userId={row.person.id}
                        initials={initials(row.person.name)}
                        size="row"
                      />
                    }
                    // With large letters the hours stand under the name instead of squeezing it.
                    {...(textScale > 1.15
                      ? { below: <CellValue cell={cell} now={now()} under /> }
                      : { trailing: <CellValue cell={cell} now={now()} /> })}
                    onPress={
                      week.changes(row, cell)
                        ? () => {
                            const picked = week.dayOf(row, cell);
                            const leave = leaveOf(picked);
                            if (leave === null) {
                              onOpen({
                                kind: 'day',
                                picked,
                                people: week.others,
                                starts: week.starts,
                              });
                            } else setSeen({ person: row.person, leave });
                          }
                        : undefined
                    }
                    showChevron={week.changes(row, cell)}
                    testID={`${testID}.person.${row.person.id}`}
                  />
                );
              })}
            </Rows>
          </Section>
          {setting === null || hours === null ? null : (
            <View style={styles.start}>
              <Text style={styles.muted}>{start ?? tpay('pay.schedule.noStoreStart')}</Text>
              {start === null && week.canSetStart ? (
                <TextButton
                  label={tpay('pay.week.startSetup')}
                  edge="start"
                  onPress={() => onOpen({ kind: 'setting', current: setting, hours })}
                  testID={`${testID}.start`}
                />
              ) : null}
            </View>
          )}
        </>
      )}
    </AppShell>
  );
}

const initials = (name: string): string =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');

/** The week's seven days on one line; a day with nobody for a side carries a mark. */
function DayStrip({
  board,
  index,
  today,
  now,
  onPick,
  testID,
}: {
  readonly board: WeekBoard;
  readonly index: number;
  readonly today: string;
  readonly now: number;
  readonly onPick: (index: number) => void;
  readonly testID: string;
}): React.JSX.Element {
  const names = weekdayNames();
  const isBare = (one: WeekDay): boolean =>
    one.day >= today && board.sides.some((side) => sideNote(one, side) !== null);
  const marks = board.days.some(isBare);
  return (
    <View style={styles.strip} accessibilityRole="tablist">
      {board.days.map((one, at) => {
        const picked = at === index;
        const bare = isBare(one);
        return (
          <Pressable
            key={one.day}
            accessibilityRole="tab"
            accessibilityState={{ selected: picked }}
            accessibilityLabel={[
              weekDayHeading(one.day, now),
              ...(one.closed ? [tpay('pay.week.closed')] : []),
              ...(bare ? board.sides.flatMap((side) => sideNote(one, side) ?? []) : []),
            ].join(', ')}
            onPress={() => onPick(at)}
            style={[
              styles.stripDay,
              one.closed ? styles.stripClosed : null,
              picked ? styles.stripPicked : null,
            ]}
            testID={`${testID}.${String(at)}`}
          >
            <Text
              maxFontSizeMultiplier={1.15}
              style={[styles.stripName, picked ? styles.stripOn : null]}
            >
              {names[at]}
            </Text>
            <Text
              maxFontSizeMultiplier={1.15}
              style={[
                styles.stripDate,
                one.day === today ? styles.stripToday : null,
                picked ? styles.stripOn : null,
              ]}
            >
              {formatShortDate(weekDayMoment(one.day), now).split(/\s/)[0]}
            </Text>
            {marks ? (
              <View style={styles.stripMark}>
                {bare ? (
                  <Icon
                    name="warning"
                    size={size.iconInline}
                    color={picked ? color.onPrimary : color.danger}
                  />
                ) : null}
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** "Servisan: tidak ada", "Penjualan: kosong 17.00 – 22.00"; null where a side is covered. */
function sideNote(one: WeekDay, side: DaySide): string | null {
  const gaps = gapTexts(one, side);
  const text = uncovered(one, side)
    ? tpay('pay.week.nobody')
    : gaps.length > 0
      ? tpay('pay.week.gap', { hours: gaps.join(', ') })
      : null;
  return text === null
    ? null
    : tpay('pay.week.sideSays', {
        side: sideText(side),
        text: text.charAt(0).toLowerCase() + text.slice(1),
      });
}

function SideChip({
  one,
  side,
  testID,
}: {
  readonly one: WeekDay;
  readonly side: DaySide;
  readonly testID: string;
}): React.JSX.Element {
  const note = sideNote(one, side);
  return note === null ? (
    <Chip
      icon="success"
      tone="success"
      label={tpay('pay.week.sideSays', {
        side: sideText(side),
        text: tpay('pay.week.people', { count: one.present[side] ?? 0 }),
      })}
      testID={testID}
    />
  ) : (
    <Chip
      icon="warning"
      tone={uncovered(one, side) ? 'danger' : 'warning'}
      label={note}
      testID={testID}
    />
  );
}

function CellValue({
  cell,
  now,
  under = false,
}: {
  readonly cell: WeekCell;
  readonly now: number;
  readonly under?: boolean;
}): React.JSX.Element {
  const changed = cellChanged(cell, now);
  const works = cell.state === 'works';
  return (
    <View style={under ? styles.valueUnder : styles.value}>
      <Text
        style={[
          styles.valueText,
          works ? null : styles.valueAway,
          cell.state === 'leave' ? styles.valueLeave : null,
        ]}
      >
        {cellText(cell)}
      </Text>
      {changed === null ? null : <Text style={styles.valueChanged}>{changed}</Text>}
    </View>
  );
}

function DayStep({
  chrome,
  picked,
  now,
  onCancel,
  onDone,
  onLeave,
  onWeek,
  onRegisterDiscardGuard,
  testID = 'pay.week.form',
}: {
  readonly chrome: ScreenChrome;
  readonly picked: DayPicked;
  readonly now: () => number;
  readonly onCancel: () => void;
  readonly onDone: (notice: string) => void;
  /** Records leave on that day, or opens the izin it holds. */
  readonly onLeave: () => void;
  /** Their whole week instead. */
  readonly onWeek: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useDayForm(picked, now, onDone);
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: discardCopy(),
    onRegisterDiscardGuard,
    testID,
  });
  const note = cellNote(picked.cell);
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
      primaryHint={form.badTime || form.badEnd ? undefined : (form.problem ?? undefined)}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Text style={styles.heading}>{form.heading}</Text>
      {form.usually === null ? null : (
        <Text style={styles.muted} testID={`${testID}.usually`}>
          {form.usually}
        </Text>
      )}
      <View style={styles.field}>
        <SegmentedControl<'works' | 'off'>
          options={[
            { value: 'works', label: tpay('pay.week.works') },
            { value: 'off', label: tpay('pay.week.off') },
          ]}
          value={form.works ? 'works' : 'off'}
          onChange={(value) => form.setWorks(value === 'works')}
          testID={`${testID}.status`}
        />
      </View>
      {form.works ? (
        <>
          <View style={styles.field}>
            <AskedPart asked={form.badTime}>
              <TextInput
                label={tpay('pay.schedule.start')}
                value={form.time}
                onChangeText={form.setTime}
                errorMessage={form.badTime ? tpay('pay.attendanceSet.badStart') : undefined}
                placeholder={tpay('pay.attendanceSet.startPlaceholder')}
                keyboardType="numbers-and-punctuation"
                maxLength={5}
                testID={`${testID}.time`}
              />
            </AskedPart>
          </View>
          <EndField form={form} asked={form.badEnd} testID={`${testID}.end`} />
        </>
      ) : null}
      <View style={styles.group}>
        <Text style={styles.label}>{tpay('pay.week.applies')}</Text>
        <SegmentedControl<DayScope>
          options={DAY_SCOPES.map((one) => ({ value: one, label: form.scopeText(one) }))}
          value={form.scope}
          onChange={form.setScope}
          testID={`${testID}.scope`}
        />
      </View>
      <View style={styles.links}>
        {note === null ? null : <Text style={styles.note}>{note}</Text>}
        <Rows style={styles.rows}>
          <ListRow
            primaryText={note === null ? tpay('pay.leave.add') : tpay('pay.week.changeLeave')}
            showChevron
            onPress={() => discard.requestLeave(onLeave)}
            testID={`${testID}.leave`}
          />
          <ListRow
            primaryText={tpay('pay.week.wholeWeek')}
            showChevron
            onPress={() => discard.requestLeave(onWeek)}
            testID={`${testID}.week`}
          />
        </Rows>
      </View>
    </FlowScreen>
  );
}

/** A day of leave opened: what it is, changed or taken away from here. */
function LeaveSheet({
  person,
  leave,
  remover,
  onClose,
  onRemove,
  onChange,
  testID,
}: {
  readonly person: PayPerson;
  readonly leave: LeaveRow;
  readonly remover: ReturnType<typeof useLeaveRemove>['runner'];
  readonly onClose: () => void;
  readonly onRemove: () => void;
  readonly onChange: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const runtime = usePayRuntime();
  return (
    <Sheet
      title={person.name}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      testID={testID}
    >
      {remover.errorCode === null ? null : (
        <ActionErrorBanner
          errorCode={remover.errorCode}
          onDismiss={remover.clearError}
          testID={`${testID}.error`}
        />
      )}
      <FactGrid>
        <Fact label={tpay('pay.leave.kindLabel')} value={leaveKindText(leave.kind)} />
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
      <View style={styles.sheetActions}>
        <TextButton
          label={tpay('pay.leave.edit')}
          edge="start"
          onPress={onChange}
          testID={`${testID}.change`}
        />
        <TextButton
          label={tpay('pay.leave.remove')}
          tone="danger"
          edge="end"
          disabled={remover.busy}
          onPress={onRemove}
          testID={`${testID}.remove`}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  rows: { marginHorizontal: -space.lg },
  strip: { flexDirection: 'row', gap: space.xs, marginTop: space.md },
  stripDay: {
    flex: 1,
    minHeight: touch.row,
    alignItems: 'center',
    paddingVertical: space.sm,
    borderWidth: border.hairline,
    borderColor: color.border,
    borderRadius: radius.sm,
    backgroundColor: color.surface,
  },
  stripClosed: { backgroundColor: color.surfaceAlt },
  stripPicked: { backgroundColor: color.primary, borderColor: color.primary },
  stripName: { ...type.caption, color: color.textMuted },
  stripDate: { ...type.body, fontWeight: '600', color: color.text },
  stripToday: { color: color.primary },
  stripOn: { color: color.onPrimary },
  stripMark: { height: size.iconInline, justifyContent: 'center' },
  sides: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.sm },
  muted: { ...type.bodySm, color: color.textMuted },
  heading: { ...type.heading, color: color.text },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  note: { ...type.body, color: color.text, marginBottom: space.xs },
  field: { marginTop: space.md },
  group: { marginTop: space.xl },
  links: { marginTop: space.xl },
  start: { marginTop: space.lg, alignItems: 'flex-start' },
  value: { alignItems: 'flex-end', maxWidth: 130 },
  valueUnder: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: space.sm,
  },
  valueText: { ...type.body, fontWeight: '600', color: color.text, textAlign: 'right' },
  valueAway: { fontWeight: '400', color: color.textMuted },
  valueLeave: { fontWeight: '600', color: color.text },
  valueChanged: { ...type.caption, color: color.textMuted, textAlign: 'right' },
  sheetActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: space.lg,
  },
});
