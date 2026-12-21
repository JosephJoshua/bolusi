/**
 * "Janji" on the phone: the customers who will come, by day and hour. A row takes the customer in on
 * their day, or writes the WhatsApp message a booking is due; opened, it can also be changed, moved
 * or cancelled. "Janji baru" asks when, who, and which phone. The rules live in `bookings-view`.
 */
import { formatPhone, formatTime, keepNumbersWhole, t, translateErrorCode } from '@bolusi/i18n';
import {
  AppShell,
  BottomActions,
  Button,
  Chip,
  ConfirmSheet,
  Fact,
  FactGrid,
  Icon,
  List,
  RevealWhen,
  RowDivider,
  SegmentedControl,
  StepHeader,
  Text,
  TextButton,
  StepTransition,
  useStepDirection,
  border,
  color,
  numeric,
  radius,
  size,
  space,
  touch,
  type,
  useViewport,
  type ListState,
} from '@bolusi/ui';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';

import type { DiscardGuard, PlaceStep } from '../../screen-kit/index.js';
import { DayField } from '../../screen-kit/screens/day-field.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { ListSearchBar } from '../../screen-kit/screens/list-tools.js';
import {
  ActionErrorBanner,
  FlowScreen,
  MoreSheet,
  QueryView,
  Section,
  type PlaceHeader,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { whatsAppAppUrl, whatsAppUrl } from '../../shared/whatsapp.js';
import {
  BOOKING_FILTERS,
  bookingFilterLabel,
  bookingFlag,
  bookingDayLabel,
  bookingLog,
  bookingMoveLabel,
  bookingStepLabel,
  bookingTime,
  bookingTimeInText,
  useBookingForm,
  useBookingView,
  useBookings,
  useBookingsToday,
  type BookingDay,
  type BookingFormPart,
  type BookingHour,
  type BookingMove,
  type ListedBooking,
} from '../bookings-view.js';
import { INTAKE_PROBLEM_KEY, type IntakeDraft, type IntakeProblem } from '../flows.js';
import { tn } from '../i18n.js';
import { ConditionStep, CustomerStep, DeviceStep } from './IntakeSteps.js';
import { repairStyles } from './parts.js';

type Step =
  | { readonly kind: 'list' }
  | { readonly kind: 'booking'; readonly bookingId: string }
  /** `null` makes a new one; saving opens the booking, new or changed. */
  | { readonly kind: 'form'; readonly booking: ListedBooking | null };

export interface BookingsSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly place: PlaceHeader;
  readonly now: () => number;
  /** "Terima HP": the intake filled in from the booking. */
  readonly onArrive: (draft: IntakeDraft) => void;
  /** The servisan a booking became. */
  readonly onOpenTicket: (ticketId: string) => void;
  readonly onRegisterPlaceStep?: ((step: PlaceStep | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

const openLink = (url: string): Promise<unknown> => Linking.openURL(url);
const messageLink = Platform.OS === 'web' ? whatsAppUrl : whatsAppAppUrl;

export function BookingsSurface({
  chrome,
  place,
  now,
  onArrive,
  onOpenTicket,
  onRegisterPlaceStep,
  onRegisterDiscardGuard,
  testID = 'repair.bookings',
}: BookingsSurfaceProps): React.JSX.Element {
  const [step, setStep] = useState<Step>({ kind: 'list' });
  const guardRef = useRef<DiscardGuard | null>(null);
  const formBackRef = useRef<(() => boolean) | null>(null);
  const registerFormBack = useCallback((back: (() => boolean) | null): void => {
    formBackRef.current = back;
  }, []);
  const registerGuard = useCallback(
    (guard: DiscardGuard | null): void => {
      guardRef.current = guard;
      onRegisterDiscardGuard?.(guard);
    },
    [onRegisterDiscardGuard],
  );
  const stepBack = useCallback((): void => {
    setStep(
      step.kind === 'form' && step.booking !== null
        ? { kind: 'booking', bookingId: step.booking.id }
        : { kind: 'list' },
    );
  }, [step]);
  useEffect(() => {
    if (step.kind === 'list') {
      onRegisterPlaceStep?.(null);
      return;
    }
    onRegisterPlaceStep?.({
      back: () => {
        if (formBackRef.current?.() === true) return;
        const guard = guardRef.current;
        if (guard === null) stepBack();
        else guard(stepBack);
      },
      listBeside: false,
    });
    return () => onRegisterPlaceStep?.(null);
  }, [step, stepBack, onRegisterPlaceStep]);

  if (step.kind === 'form') {
    return (
      <BookingFormStep
        key={step.booking?.id ?? 'new'}
        chrome={chrome}
        booking={step.booking}
        now={now}
        onSaved={(bookingId) => setStep({ kind: 'booking', bookingId })}
        onBack={stepBack}
        onRegisterStepBack={registerFormBack}
        onRegisterDiscardGuard={registerGuard}
        testID={`${testID}.form`}
      />
    );
  }
  if (step.kind === 'booking') {
    return (
      <BookingDetailStep
        key={step.bookingId}
        chrome={chrome}
        bookingId={step.bookingId}
        now={now}
        onArrive={onArrive}
        onOpenTicket={onOpenTicket}
        onChange={(booking) => setStep({ kind: 'form', booking })}
        onBack={() => setStep({ kind: 'list' })}
        testID={`${testID}.booking`}
      />
    );
  }
  return (
    <BookingList
      chrome={chrome}
      place={place}
      now={now}
      onOpen={(bookingId) => setStep({ kind: 'booking', bookingId })}
      onNew={() => setStep({ kind: 'form', booking: null })}
      onArrive={onArrive}
      testID={testID}
    />
  );
}

function BookingList({
  chrome,
  place,
  now,
  onOpen,
  onNew,
  onArrive,
  testID,
}: Pick<BookingsSurfaceProps, 'chrome' | 'place' | 'now' | 'onArrive'> & {
  readonly onOpen: (bookingId: string) => void;
  readonly onNew: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const bookings = useBookings(now);
  const { query, days, inFilter, filter, search, retry } = bookings;
  const [failed, setFailed] = useState(false);
  const { onOpenSyncStatus } = place;
  const state = useMemo((): ListState<BookingDay> => {
    switch (query.status) {
      case 'loading':
        return { kind: 'loading' };
      case 'unauthorized':
        return {
          kind: 'unauthorized',
          unauthorized: {
            title: t('core.errors.PERMISSION_DENIED'),
            hint: t('core.unauthorized.askOwner'),
            backLabel: t('sync.status.screenTitle'),
            onBack: onOpenSyncStatus,
          },
        };
      case 'error':
        return {
          kind: 'error',
          error: {
            title: translateErrorCode(query.code),
            errorCode: query.code,
            detailsLabel: t('core.status.supportDetails'),
            retryLabel: t('core.action.retry'),
            onRetry: retry,
          },
        };
      case 'ready':
        if (days.length > 0) return { kind: 'ready', items: days };
        return {
          kind: 'empty',
          empty:
            query.data.length === 0
              ? { title: tn('repair.booking.none'), hint: tn('repair.booking.noneHint') }
              : {
                  title: tn(
                    inFilter.length > 0 && search.trim() !== ''
                      ? 'repair.booking.noMatches'
                      : `repair.booking.noneIn.${filter}`,
                  ),
                },
        };
    }
  }, [query, days, inFilter, filter, search, retry, onOpenSyncStatus]);
  const act = (row: ListedBooking): void => {
    if (row.next === 'arrive') {
      onArrive(bookings.intake(row));
      return;
    }
    setFailed(false);
    void bookings.remind(row, openLink, messageLink).then((opened) => setFailed(!opened));
  };
  return (
    <AppShell
      title={place.title}
      titleVariant="root"
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        bookings.canBook ? (
          <BottomActions
            primary={
              <Button label={tn('repair.booking.new')} onPress={onNew} testID={`${testID}.new`} />
            }
          />
        ) : undefined
      }
      testID={testID}
    >
      {place.sections}
      <View style={styles.tools}>
        <ListSearchBar
          value={search}
          onChangeText={bookings.setSearch}
          placeholder={tn('repair.booking.search')}
          clearLabel={t('core.action.clearSearch')}
          actions={[]}
          download={null}
          narrowed={search.trim() !== '' || filter !== 'upcoming'}
          testID={testID}
        />
        <SegmentedControl
          size="compact"
          layout="scroll"
          bleed
          options={BOOKING_FILTERS.map((value) => ({
            value,
            label: bookingFilterLabel(value),
            count: value === 'done' ? undefined : bookings.counts[value],
          }))}
          value={filter}
          onChange={bookings.setFilter}
          testID={`${testID}.filter`}
        />
      </View>
      <ActionErrorBanner
        errorCode={bookings.runner.errorCode}
        onDismiss={bookings.runner.clearError}
        testID={`${testID}.error`}
      />
      {failed ? <WhatsAppFailed testID={`${testID}.whatsAppFailed`} /> : null}
      <List
        key={filter}
        state={state}
        keyExtractor={(day) => day.key}
        renderRow={(day) => (
          <View>
            <Text style={styles.day}>{day.title}</Text>
            {day.rows.map((row, index) => (
              <Fragment key={row.id}>
                {index === 0 ? null : <RowDivider edgeToEdge />}
                <BookingRowView
                  row={row}
                  acts={bookings.canBook}
                  busy={bookings.runner.busy}
                  onAct={() => act(row)}
                  onOpen={() => onOpen(row.id)}
                  testID={`${testID}.row.${row.id}`}
                />
              </Fragment>
            ))}
          </View>
        )}
        edgeToEdge
        testID={`${testID}.list`}
      />
    </AppShell>
  );
}

function WhatsAppFailed({ testID }: { readonly testID: string }): React.JSX.Element {
  return (
    <Text style={styles.problem} testID={testID}>
      {tn('repair.booking.whatsAppFailed')}
    </Text>
  );
}

/** One booking: its hour, who comes, with which phone and for what, and the step it needs now. */
function BookingRowView({
  row,
  acts,
  busy,
  onAct,
  onOpen,
  testID,
}: {
  readonly row: ListedBooking;
  readonly acts: boolean;
  readonly busy: boolean;
  readonly onAct: () => void;
  readonly onOpen: () => void;
  readonly testID: string;
}): React.JSX.Element {
  // Under "Tidak datang" every row did not come: only what was done about it is said.
  const stands = bookingFlag(row);
  const flag = row.status === 'missed' && stands?.icon === 'warning' ? null : stands;
  const button =
    !acts || row.next === null ? null : (
      <Button
        label={bookingStepLabel(row)}
        onPress={onAct}
        variant="secondary"
        size="compact"
        disabled={busy}
        testID={`${testID}.act`}
      />
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[formatTime(row.at), row.customerName, row.device, row.work, flag?.text]
        .filter((part) => part !== undefined && part !== '')
        .join(', ')}
      onPress={onOpen}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      testID={testID}
    >
      <Text style={styles.time}>{formatTime(row.at)}</Text>
      <View style={styles.rowBody}>
        {/* The button beside the name only, so the phone and the work keep the row's width. */}
        <View style={styles.nameLine}>
          <Text style={styles.name}>{row.customerName}</Text>
          {button === null ? null : <View style={styles.rowButton}>{button}</View>}
        </View>
        <Text style={styles.device}>{keepNumbersWhole(row.device)}</Text>
        <Text style={styles.work}>{row.work}</Text>
        {flag === null ? null : (
          <View style={styles.flag}>
            <Chip label={flag.text} icon={flag.icon} tone={flag.tone} />
          </View>
        )}
      </View>
    </Pressable>
  );
}

/** One booking opened: when, who, which phone and why, and what may still be done with it. */
function BookingDetailStep({
  chrome,
  bookingId,
  now,
  onArrive,
  onOpenTicket,
  onChange,
  onBack,
  testID,
}: Pick<BookingsSurfaceProps, 'chrome' | 'now' | 'onArrive' | 'onOpenTicket'> & {
  readonly bookingId: string;
  readonly onChange: (booking: ListedBooking) => void;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const view = useBookingView(bookingId, now);
  const { booking, moves } = view;
  const [cancelling, setCancelling] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const flag = booking === null ? null : bookingFlag(booking);
  const perform = (move: BookingMove, row: ListedBooking): void => {
    switch (move) {
      case 'arrive': {
        const draft = view.intake();
        if (draft !== null) onArrive(draft);
        return;
      }
      case 'rebook':
      case 'change':
        onChange(row);
        return;
      case 'ticket':
        if (row.ticketId !== null) onOpenTicket(row.ticketId);
        return;
      case 'remind':
        setFailed(false);
        void view.remind(row, openLink, messageLink).then((opened) => setFailed(!opened));
    }
  };
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.booking.title')}
      onBack={onBack}
      bottomAction={
        booking === null || moves.lead === null ? undefined : (
          <BottomActions
            primary={
              <Button
                label={bookingMoveLabel(moves.lead.move, booking)}
                variant={moves.lead.next ? 'primary' : 'secondary'}
                disabled={view.runner.busy}
                onPress={() => perform(moves.lead!.move, booking)}
                testID={`${testID}.${moves.lead.move}`}
              />
            }
            more={
              moves.others.length === 0 && !view.canCancel ? undefined : (
                <Button
                  label={tn('repair.action.more')}
                  variant="secondary"
                  disabled={view.runner.busy}
                  onPress={() => setMoreOpen(true)}
                  testID={`${testID}.more.open`}
                />
              )
            }
          />
        )
      }
      busy={view.runner.busy}
      errorCode={view.runner.errorCode}
      onClearError={view.runner.clearError}
      overlay={
        cancelling && booking !== null ? (
          <ConfirmSheet
            title={tn('repair.booking.cancelTitle', { name: booking.customerName })}
            message={tn('repair.booking.cancelMessage', {
              time: bookingTimeInText(booking.at, now()),
            })}
            confirmLabel={tn('repair.booking.cancel')}
            cancelLabel={t('core.action.back')}
            onConfirm={() => {
              setCancelling(false);
              void view.cancel().then((done) => {
                if (done) onBack();
              });
            }}
            onCancel={() => setCancelling(false)}
            testID={`${testID}.cancelConfirm`}
          />
        ) : moreOpen && booking !== null ? (
          <MoreSheet
            title={tn('repair.action.more')}
            moves={[
              ...moves.others.map((move) => ({
                key: move,
                label: bookingMoveLabel(move, booking),
                onPress: () => perform(move, booking),
              })),
              ...(view.canCancel
                ? [
                    {
                      key: 'cancel',
                      label: tn('repair.booking.cancel'),
                      danger: true,
                      onPress: () => setCancelling(true),
                    },
                  ]
                : []),
            ]}
            onClose={() => setMoreOpen(false)}
            testID={`${testID}.more`}
          />
        ) : null
      }
      testID={testID}
    >
      <QueryView query={view.query} onBack={onBack} onRetry={view.retry} testID={`${testID}.read`}>
        {(row) => (
          <>
            <Text style={styles.when} testID={`${testID}.when`}>
              {bookingTime(row.at, now())}
            </Text>
            <Text style={styles.who}>{row.customerName}</Text>
            <Text style={styles.phone}>
              {row.customerPhone === null
                ? tn('repair.booking.noPhone')
                : keepNumbersWhole(formatPhone(row.customerPhone))}
            </Text>
            {flag === null ? null : (
              <View style={styles.flag}>
                <Chip label={flag.text} icon={flag.icon} tone={flag.tone} />
              </View>
            )}
            <View style={styles.facts}>
              <FactGrid>
                <Fact label={tn('repair.booking.device')} value={row.device} wide />
                <Fact label={tn('repair.booking.problem')} value={row.problem} wide />
                {row.repairTypes.length === 0 ? null : (
                  <Fact label={tn('repair.booking.repairs')} value={row.work} wide />
                )}
              </FactGrid>
            </View>
            {failed ? <WhatsAppFailed testID={`${testID}.whatsAppFailed`} /> : null}
            <Text style={styles.log}>{bookingLog(row, now()).join('\n')}</Text>
            {view.canCancel ? (
              <View style={styles.cancel}>
                <TextButton
                  label={tn('repair.booking.cancel')}
                  tone="danger"
                  onPress={() => setCancelling(true)}
                  testID={`${testID}.cancel`}
                />
              </View>
            ) : null}
          </>
        )}
      </QueryView>
    </FlowScreen>
  );
}

/** "Janji baru", one question at a time like intake; a booking being changed is one page instead. */
const FORM_STEPS: readonly {
  readonly title: 'when' | 'who' | 'what';
  readonly parts: readonly BookingFormPart[];
}[] = [
  { title: 'when', parts: ['time'] },
  { title: 'who', parts: ['customer'] },
  { title: 'what', parts: ['device', 'condition'] },
];

/** "Janji baru" and "Ubah janji": when they come, who they are, and which phone with what problem. */
function BookingFormStep({
  chrome,
  booking,
  now,
  onSaved,
  onBack,
  onRegisterStepBack,
  onRegisterDiscardGuard,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly booking: ListedBooking | null;
  readonly now: () => number;
  readonly onSaved: (bookingId: string) => void;
  readonly onBack: () => void;
  /** The phone's back button goes a step back; false at the first, where it leaves. */
  readonly onRegisterStepBack: (back: (() => boolean) | null) => void;
  readonly onRegisterDiscardGuard: (guard: DiscardGuard | null) => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useBookingForm(booking, now, onSaved);
  const [stepIndex, setStepIndex] = useState(0);
  const stepFrom = useStepDirection(stepIndex);
  const whole = booking !== null;
  const step = FORM_STEPS[stepIndex]!;
  const last = whole || stepIndex === FORM_STEPS.length - 1;
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: tn('repair.booking.discardTitle'),
      message: tn('repair.booking.discardMessage'),
      confirm: tn('repair.booking.discard'),
      keep: tn('repair.booking.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  const stepBack = (): boolean => {
    if (stepIndex === 0) return false;
    setStepIndex(stepIndex - 1);
    return true;
  };
  useEffect(() => {
    onRegisterStepBack(stepBack);
    return () => onRegisterStepBack(null);
  });
  const error = (problem: IntakeProblem): string | undefined =>
    form.problem(problem) ? tn(INTAKE_PROBLEM_KEY[problem]) : undefined;
  /** Brings a part into sight when going on was refused over it. */
  const revealAt = (part: BookingFormPart) => (form.refused?.part === part ? form.refused : null);
  const fields = { draft: form.draft, update: form.update, options: form.options };
  const parts = {
    when: (
      <RevealWhen token={revealAt('time')}>
        <SegmentedControl
          options={form.dayPicks}
          value={form.dayPick}
          onChange={form.pickDay}
          testID={`${testID}.day`}
        />
        {form.dayPick === 'other' ? (
          <View style={repairStyles.gap}>
            <DayField
              label={tn('repair.booking.date')}
              value={form.day}
              onChange={form.setDay}
              now={now()}
              min={now()}
              max={form.lastDay}
              say={(at) => bookingDayLabel(at, now())}
              startOpen={form.day === null}
              errorMessage={form.day === null ? form.timeProblem : undefined}
              testID={`${testID}.date`}
            />
          </View>
        ) : null}
        {form.day === null ? null : (
          <HourGrid
            hours={form.hours}
            value={form.at}
            onChange={form.setAt}
            error={form.timeProblem}
            testID={`${testID}.hour`}
          />
        )}
      </RevealWhen>
    ),
    who: (
      <RevealWhen token={revealAt('customer')}>
        <CustomerStep
          {...fields}
          nameError={error('customerName')}
          phoneError={error('customerPhone')}
          testID={`${testID}.customer`}
        />
      </RevealWhen>
    ),
    what: (
      <>
        <RevealWhen token={revealAt('device')}>
          <DeviceStep
            {...fields}
            brief
            brandError={error('deviceBrand')}
            modelError={error('deviceModel')}
            testID={`${testID}.device`}
          />
        </RevealWhen>
        <View style={repairStyles.gap}>
          <RevealWhen token={revealAt('condition')}>
            <ConditionStep
              {...fields}
              brief
              complaintError={error('complaint')}
              hints={null}
              testID={`${testID}.condition`}
            />
          </RevealWhen>
        </View>
      </>
    ),
  };
  return (
    <FlowScreen
      chrome={chrome}
      title={tn(
        booking === null
          ? 'repair.booking.new'
          : booking.status === 'missed'
            ? 'repair.booking.rebook'
            : 'repair.booking.edit',
      )}
      onBack={() => {
        if (!stepBack()) discard.requestLeave(onBack);
      }}
      primaryLabel={tn(last ? 'repair.booking.save' : 'repair.action.next')}
      onPrimary={() => {
        if (last) form.save();
        else if (form.check(step.parts)) setStepIndex(stepIndex + 1);
      }}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      overlay={discard.overlay}
      scrollKey={stepIndex}
      testID={testID}
    >
      {whole ? (
        FORM_STEPS.map(({ title }, index) => (
          <Section key={title} title={tn(`repair.booking.${title}`)} first={index === 0}>
            {parts[title]}
          </Section>
        ))
      ) : (
        <>
          <StepHeader
            step={stepIndex + 1}
            total={FORM_STEPS.length}
            progressLabel={tn('repair.intake.progress', {
              step: stepIndex + 1,
              total: FORM_STEPS.length,
            })}
            title={tn(`repair.booking.${step.title}`)}
            testID={`${testID}.header`}
          />
          <StepTransition from={stepFrom}>
            <View style={styles.stepBody} testID={`${testID}.step.${step.title}`}>
              {parts[step.title]}
            </View>
          </StepTransition>
        </>
      )}
    </FlowScreen>
  );
}

/** What a field that is not a text box still needs, as text boxes say theirs. */
function FieldError({
  text,
  testID,
}: {
  readonly text: string | undefined;
  readonly testID: string;
}): React.JSX.Element | null {
  return text === undefined ? null : (
    <View style={styles.errorRow} testID={testID}>
      <Icon name="warning" size={size.iconChip} color={color.danger} />
      <Text style={styles.errorText}>{text}</Text>
    </View>
  );
}

/** The day's hours in equal cells, each saying how many customers already come then. */
function HourGrid({
  hours,
  value,
  onChange,
  error,
  testID,
}: {
  readonly hours: readonly BookingHour[];
  readonly error: string | undefined;
  readonly value: number | null;
  readonly onChange: (at: number) => void;
  readonly testID: string;
}): React.JSX.Element {
  const { textScale } = useViewport();
  const [width, setWidth] = useState(0);
  const columns = Math.max(
    2,
    Math.floor((width + touch.gap) / (HOUR_CELL * textScale + touch.gap)),
  );
  // One height for every hour, whether or not someone already comes then.
  const twoLines = hours.some((hour) => hour.booked > 0);
  const minHeight = twoLines
    ? (type.bodySm.lineHeight + type.caption.lineHeight) * textScale + 2 * space.sm
    : touch.min;
  const cell = width === 0 ? 0 : Math.floor((width - (columns - 1) * touch.gap) / columns);
  return (
    <View style={repairStyles.gap}>
      <Text style={styles.label}>{tn('repair.booking.hour')}</Text>
      <FieldError text={error} testID={`${testID}.error`} />
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={tn('repair.booking.hour')}
        style={styles.hours}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        testID={testID}
      >
        {cell === 0
          ? null
          : hours.map((hour) => {
              const picked = hour.at === value;
              const booked =
                hour.booked === 0 ? null : tn('repair.booking.hourBooked', { count: hour.booked });
              return (
                <Pressable
                  key={hour.at}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: picked, selected: picked }}
                  accessibilityLabel={[hour.label, booked]
                    .filter((part) => part !== null)
                    .join(', ')}
                  onPress={() => onChange(hour.at)}
                  style={[
                    styles.hour,
                    { width: cell, minHeight },
                    picked ? styles.hourPicked : null,
                  ]}
                  testID={`${testID}.${hour.label}`}
                >
                  <Text style={[styles.hourLabel, picked ? styles.pickedText : null]}>
                    {hour.label}
                  </Text>
                  {booked === null ? null : <Text style={styles.hourBooked}>{booked}</Text>}
                </Pressable>
              );
            })}
      </View>
    </View>
  );
}

/** On the board: how many customers still come today and who is next; a press opens "Janji". */
export function BookingsTodayStrip({
  now,
  onOpen,
  testID,
}: {
  readonly now: () => number;
  readonly onOpen: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const today = useBookingsToday(now);
  if (today.next === null) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onOpen}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [styles.strip, pressed ? styles.pressed : null]}
      testID={testID}
    >
      <Icon name="calendar" size={size.iconInline} color={color.info} />
      <View style={styles.stripBody}>
        <Text style={styles.stripCount}>{tn('repair.booking.today', { count: today.count })}</Text>
        <Text style={styles.stripText}>
          {tn(today.next.late ? 'repair.booking.lateToday' : 'repair.booking.nextToday', {
            time: formatTime(today.next.at),
            name: today.next.customerName,
          })}
        </Text>
      </View>
      <Icon name="chevron" size={size.iconInline} color={color.textMuted} />
    </Pressable>
  );
}

/** The least width of an hour's cell at the normal font: "10.00" over "2 orang". */
const HOUR_CELL = 72;

const styles = StyleSheet.create({
  stepBody: { marginTop: space.lg },
  tools: { marginBottom: space.xs, gap: space.sm },
  day: {
    ...type.bodySm,
    fontWeight: '600',
    color: color.textMuted,
    marginTop: space.lg,
    marginBottom: space.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    columnGap: space.md,
    minHeight: touch.rowMin,
    marginHorizontal: -space.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  pressed: { backgroundColor: color.surfaceAlt },
  time: { ...type.bodyBold, ...numeric, color: color.info },
  rowBody: { flex: 1 },
  nameLine: { flexDirection: 'row', alignItems: 'flex-start', columnGap: space.md },
  name: { ...type.bodyBold, color: color.text, flex: 1 },
  // Up into the row's padding, so the phone stays close under the name.
  rowButton: { marginTop: -space.sm },
  device: { ...type.bodySm, color: color.text },
  work: { ...type.bodySm, color: color.textMuted },
  flag: { flexDirection: 'row', marginTop: space.sm },
  problem: { ...type.bodySm, color: color.danger, marginTop: space.sm },
  when: { ...type.title, color: color.text },
  who: { ...type.bodyBold, color: color.text, marginTop: space.xs },
  phone: { ...type.body, ...numeric, color: color.textMuted },
  facts: { marginTop: space.lg },
  log: { ...type.caption, color: color.textMuted, marginTop: space.xl },
  cancel: {
    marginTop: space.lg,
    marginBottom: space.lg,
    flexDirection: 'row',
    justifyContent: 'center',
  },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  hours: { flexDirection: 'row', flexWrap: 'wrap', gap: touch.gap },
  hour: {
    paddingVertical: space.xs,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  hourPicked: {
    borderWidth: border.focus,
    borderColor: color.primary,
    backgroundColor: color.infoBg,
  },
  hourLabel: { ...type.bodySm, ...numeric, fontWeight: '600', color: color.text },
  pickedText: { color: color.info },
  hourBooked: { ...type.caption, color: color.textMuted },
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: space.sm,
    minHeight: touch.min,
    marginBottom: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    backgroundColor: color.infoBg,
  },
  stripBody: { flex: 1 },
  stripText: { ...type.bodySm, color: color.text },
  stripCount: { ...type.bodySm, fontWeight: '600', color: color.text },
  errorRow: { flexDirection: 'row', alignItems: 'center', marginBottom: space.sm },
  errorText: { ...type.bodySm, color: color.danger, marginLeft: space.xs, flex: 1 },
});
