/**
 * "Janji" on the phone: the customers who will come, by day and hour. A row takes the customer in on
 * their day, answers one who asked on the store's page, or writes the WhatsApp message a booking is
 * due; opened, it can also be changed, moved or cancelled. "Janji baru" asks when, who, and which
 * phone; "Link janji" is the page customers ask on. The rules live in `bookings-view`.
 */
import type { StoreHours } from '@bolusi/schemas';
import { formatTime, keepNumbersWhole, t, translateErrorCode } from '@bolusi/i18n';
import {
  AppShell,
  BottomActions,
  Button,
  Chip,
  ConfirmSheet,
  Fact,
  FactGrid,
  QrCode,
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
  type IconName,
} from '@bolusi/ui';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { InventoryRuntimeProvider } from '../../inventory/runtime.js';
import type { DiscardGuard, PlaceStep } from '../../screen-kit/index.js';
import { DayField } from '../../screen-kit/screens/day-field.js';
import { openLink, shareText } from '../../screen-kit/screens/open-link.js';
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
  bookingFilterLabel,
  bookingFlag,
  bookingDayLabel,
  bookingLog,
  bookingMoveLabel,
  bookingPartFlag,
  bookingStepLabel,
  bookingTime,
  bookingCancelAsk,
  bookingsCount,
  proposeHint,
  useBookingForm,
  useBookingView,
  useBookings,
  type BookingsToday,
  useProposeTime,
  type BookingDay,
  type BookingFormPart,
  type BookingHour,
  type BookingMove,
  type BookingPartSteps,
  type BookingTimePick,
  type ListedBooking,
} from '../bookings-view.js';
import { bookingLinkShown, useBookingLinkForm } from '../booking-link-form.js';
import { INTAKE_PROBLEM_KEY, type IntakeDraft, type IntakeProblem } from '../flows.js';
import { tn } from '../i18n.js';
import { useRepairRuntime } from '../runtime.js';
import { CallPhone } from './call-phone.js';
import { ConditionStep, CustomerStep, DeviceStep } from './IntakeSteps.js';
import { AwaitedPartPicker } from './TicketSteps.js';
import { FieldError, repairStyles } from './parts.js';

type Step =
  | { readonly kind: 'list' }
  /**
   * `unsent`: an answer was recorded, but WhatsApp did not open to tell the customer. `movedTo`: the
   * hour it was just moved to, for the customer to be told.
   */
  | {
      readonly kind: 'booking';
      readonly bookingId: string;
      readonly unsent?: boolean;
      readonly movedTo?: number | null;
    }
  | { readonly kind: 'propose'; readonly booking: ListedBooking }
  | { readonly kind: 'link' }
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
  /** A booking to open (its notification, its customer's page): a new `nonce` for each ask. */
  readonly openBooking?: { readonly nonce: number; readonly bookingId: string } | null | undefined;
  /** Backing out of the booking `openBooking` asked for: the shell goes back to where it was asked. */
  readonly onReturn?: (() => void) | undefined;
  readonly onRegisterPlaceStep?: ((step: PlaceStep | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

const MOVE_ICON: Readonly<Record<BookingMove, IconName>> = {
  confirm: 'check',
  propose: 'calendar',
  arrive: 'receivePhone',
  remind: 'notifications',
  rebook: 'restart',
  change: 'calendar',
  ticket: 'repair',
  resend: 'sendMessage',
  tellMoved: 'sendMessage',
};
const messageLink = Platform.OS === 'web' ? whatsAppUrl : whatsAppAppUrl;

export function BookingsSurface({
  chrome,
  place,
  now,
  onArrive,
  onOpenTicket,
  openBooking = null,
  onReturn,
  onRegisterPlaceStep,
  onRegisterDiscardGuard,
  testID = 'repair.bookings',
}: BookingsSurfaceProps): React.JSX.Element {
  const opensAt = (asked: typeof openBooking): Step =>
    asked === null ? { kind: 'list' } : { kind: 'booking', bookingId: asked.bookingId };
  const [step, setStep] = useState<Step>(() => opensAt(openBooking));
  // Read here, so the list keeps its filter and search while one of its bookings is open.
  const bookings = useBookings(now);
  const [opened, setOpened] = useState(openBooking);
  if (openBooking !== null && openBooking.nonce !== opened?.nonce) {
    setOpened(openBooking);
    setStep(opensAt(openBooking));
  }
  // The booking another place asked for, until it closes.
  const asked = useRef<string | null>(null);
  const askedNonce = openBooking?.nonce;
  useEffect(() => {
    asked.current = openBooking?.bookingId ?? null;
  }, [askedNonce]);
  const closeBooking = useCallback(
    (bookingId: string): void => {
      setStep({ kind: 'list' });
      const returns = asked.current === bookingId;
      asked.current = null;
      if (returns) onReturn?.();
    },
    [onReturn],
  );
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
    if (step.kind === 'booking') closeBooking(step.bookingId);
    else
      setStep(
        (step.kind === 'form' || step.kind === 'propose') && step.booking !== null
          ? { kind: 'booking', bookingId: step.booking.id }
          : { kind: 'list' },
      );
  }, [step, closeBooking]);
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
        hours={bookings.hours}
        onSaved={(bookingId, movedTo) => setStep({ kind: 'booking', bookingId, movedTo })}
        onBack={stepBack}
        onRegisterStepBack={registerFormBack}
        onRegisterDiscardGuard={registerGuard}
        testID={`${testID}.form`}
      />
    );
  }
  if (step.kind === 'link') {
    return (
      <BookingLinkStep
        chrome={chrome}
        onBack={() => setStep({ kind: 'list' })}
        testID={`${testID}.link`}
      />
    );
  }
  if (step.kind === 'propose') {
    const { booking } = step;
    return (
      <ProposeStep
        key={booking.id}
        chrome={chrome}
        booking={booking}
        now={now}
        hours={bookings.hours}
        onSent={(sent) => setStep({ kind: 'booking', bookingId: booking.id, unsent: !sent })}
        onBack={stepBack}
        testID={`${testID}.propose`}
      />
    );
  }
  if (step.kind === 'booking') {
    return (
      <BookingDetailStep
        key={step.bookingId}
        chrome={chrome}
        bookingId={step.bookingId}
        unsent={step.unsent === true}
        movedTo={step.movedTo ?? null}
        now={now}
        onArrive={onArrive}
        onOpenTicket={onOpenTicket}
        onChange={(booking) => setStep({ kind: 'form', booking })}
        onPropose={(booking) => setStep({ kind: 'propose', booking })}
        onBack={() => closeBooking(step.bookingId)}
        onRegisterStepBack={registerFormBack}
        testID={`${testID}.booking`}
      />
    );
  }
  return (
    <BookingList
      chrome={chrome}
      place={place}
      bookings={bookings}
      onOpen={(bookingId) => setStep({ kind: 'booking', bookingId })}
      onNew={() => setStep({ kind: 'form', booking: null })}
      onPropose={(booking) => setStep({ kind: 'propose', booking })}
      onChange={(booking) => setStep({ kind: 'form', booking })}
      onLink={() => setStep({ kind: 'link' })}
      onArrive={onArrive}
      testID={testID}
    />
  );
}

function BookingList({
  chrome,
  place,
  bookings,
  onOpen,
  onNew,
  onPropose,
  onChange,
  onLink,
  onArrive,
  testID,
}: Pick<BookingsSurfaceProps, 'chrome' | 'place' | 'onArrive'> & {
  readonly bookings: ReturnType<typeof useBookings>;
  readonly onOpen: (bookingId: string) => void;
  readonly onNew: () => void;
  readonly onPropose: (booking: ListedBooking) => void;
  readonly onChange: (booking: ListedBooking) => void;
  readonly onLink: () => void;
  readonly testID: string;
}): React.JSX.Element {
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
            query.data.length === 0 && filter === 'upcoming'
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
    if (row.next === 'propose') {
      onPropose(row);
      return;
    }
    if (row.next === 'change') {
      onChange(row);
      return;
    }
    setFailed(false);
    const send = row.next === 'confirm' ? bookings.confirm : bookings.remind;
    void send(row, openLink, messageLink).then((opened) => setFailed(opened === false));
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
          options={bookings.filters.map((value) => ({
            value,
            label: bookingFilterLabel(value),
            count: value === 'done' ? undefined : bookings.counts[value],
          }))}
          value={filter}
          onChange={bookings.setFilter}
          testID={`${testID}.filter`}
        />
        {bookings.canBook ? (
          <TextButton
            label={tn('repair.booking.link.title')}
            icon="share"
            edge="start"
            onPress={onLink}
            testID={`${testID}.openLink`}
          />
        ) : null}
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
  const flags = [
    row.status === 'missed' && !row.closed && stands?.icon === 'warning' ? null : stands,
    bookingPartFlag(row, 'row'),
  ].filter((flag) => flag !== null);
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
      accessibilityLabel={[
        formatTime(row.at),
        row.customerName,
        row.device,
        row.work,
        ...flags.map((one) => one.text),
      ]
        .filter((part) => part !== '')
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
        {flags.length === 0 ? null : (
          <View style={styles.flag}>
            {flags.map(({ text, icon, tone }) => (
              <Chip key={text} label={text} icon={icon} tone={tone} />
            ))}
          </View>
        )}
      </View>
    </Pressable>
  );
}

/** Whether the part is there, and the one tap that asks the store it comes from for it. */
function PartStanding({
  row,
  part,
  testID,
}: {
  readonly row: ListedBooking;
  readonly part: BookingPartSteps;
  readonly testID: string;
}): React.JSX.Element | null {
  const flag = bookingPartFlag(row, 'page');
  if (flag === null) return null;
  return (
    <>
      <View style={styles.partFlag}>
        <Chip label={flag.text} icon={flag.icon} tone={flag.tone} testID={`${testID}.standing`} />
      </View>
      {part.hint === null ? null : <Text style={styles.partHint}>{part.hint}</Text>}
      {part.ask === null ? null : (
        <View style={styles.partAsk}>
          <Button
            label={part.ask.label}
            variant="secondary"
            size="compact"
            onPress={part.ask.run}
            testID={`${testID}.ask`}
          />
        </View>
      )}
    </>
  );
}

/** One booking opened: when, who, which phone and why, and what may still be done with it. */
function BookingDetailStep({
  chrome,
  bookingId,
  unsent,
  movedTo,
  now,
  onArrive,
  onOpenTicket,
  onChange,
  onPropose,
  onBack,
  onRegisterStepBack,
  testID,
}: Pick<BookingsSurfaceProps, 'chrome' | 'now' | 'onArrive' | 'onOpenTicket'> & {
  readonly onRegisterStepBack: (back: (() => boolean) | null) => void;
  readonly bookingId: string;
  readonly unsent: boolean;
  readonly movedTo: number | null;
  readonly onChange: (booking: ListedBooking) => void;
  readonly onPropose: (booking: ListedBooking) => void;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const view = useBookingView(bookingId, now, true, movedTo);
  const { booking, moves } = view;
  const [cancelling, setCancelling] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [failed, setFailed] = useState(unsent);
  const [picking, setPicking] = useState(false);
  const asked = booking?.status === 'requested';
  const cancelAsk = booking === null ? null : bookingCancelAsk(booking, now());
  const cancelLabel = cancelAsk?.confirm ?? '';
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
      case 'propose':
        onPropose(row);
        return;
      case 'confirm':
      case 'remind':
      case 'tellMoved':
      case 'resend': {
        setFailed(false);
        void view[move](row, openLink, messageLink).then((opened) => setFailed(opened === false));
      }
    }
  };
  const { inventory } = useRepairRuntime();
  // The phone's back button closes the picker first, as the form's goes a step back.
  useEffect(() => {
    if (!picking) return undefined;
    onRegisterStepBack(() => {
      setPicking(false);
      return true;
    });
    return () => onRegisterStepBack(null);
  }, [picking, onRegisterStepBack]);
  if (picking && booking !== null && inventory !== undefined) {
    return (
      <InventoryRuntimeProvider runtime={inventory}>
        <AwaitedPartPicker
          chrome={chrome}
          device={{ brand: booking.deviceBrand, model: booking.deviceModel }}
          pickedId={booking.part?.itemId ?? null}
          onPick={(part) => {
            view.part.set({ itemId: part.id, name: part.name });
            setPicking(false);
          }}
          onCancel={() => setPicking(false)}
          testID={`${testID}.pick`}
        />
      </InventoryRuntimeProvider>
    );
  }
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.booking.title')}
      dirty={false}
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
        cancelling && booking !== null && cancelAsk !== null ? (
          <ConfirmSheet
            title={cancelAsk.title}
            message={cancelAsk.message}
            confirmLabel={cancelLabel}
            cancelLabel={t('core.action.back')}
            onConfirm={() => {
              setCancelling(false);
              setFailed(false);
              void view.cancel(booking, openLink, messageLink).then((opened) => {
                setFailed(opened === false);
                if (opened === true && !asked) onBack();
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
                icon: MOVE_ICON[move],
                onPress: () => perform(move, booking),
              })),
              ...(booking.part !== null && view.part.canSet
                ? [
                    {
                      key: 'removePart',
                      icon: 'partFault' as const,
                      label: tn('repair.booking.part.remove'),
                      onPress: () => view.part.set(null),
                    },
                  ]
                : []),
              ...(view.canCancel
                ? [
                    {
                      key: 'cancel',
                      icon: 'ban' as const,
                      label: cancelLabel,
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
            {row.customerPhone === null ? (
              <Text style={styles.phone}>{tn('repair.booking.noPhone')}</Text>
            ) : (
              <CallPhone phone={row.customerPhone} testID={`${testID}.phone`} />
            )}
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
                {row.part === null && !view.part.canSet ? null : (
                  <Fact
                    label={tn('repair.booking.part.title')}
                    value={row.part?.name ?? tn('repair.booking.part.none')}
                    wide
                    action={
                      !view.part.canSet ? null : (
                        <TextButton
                          label={
                            row.part === null
                              ? tn('repair.booking.part.pick')
                              : t('core.action.change')
                          }
                          onPress={() => setPicking(true)}
                          testID={`${testID}.part.pick`}
                        />
                      )
                    }
                    testID={`${testID}.part`}
                  />
                )}
              </FactGrid>
              <PartStanding row={row} part={view.part} testID={`${testID}.part`} />
            </View>
            {failed ? <WhatsAppFailed testID={`${testID}.whatsAppFailed`} /> : null}
            <Text style={styles.log}>{bookingLog(row, now()).join('\n')}</Text>
            {moves.beside === null ? null : (
              <View style={styles.cancel}>
                <TextButton
                  label={bookingMoveLabel(moves.beside, row)}
                  onPress={() => perform('propose', row)}
                  testID={`${testID}.${moves.beside}`}
                />
              </View>
            )}
            {view.canCancel ? (
              <View style={styles.cancel}>
                <TextButton
                  label={cancelLabel}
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
  hours,
  onSaved,
  onBack,
  onRegisterStepBack,
  onRegisterDiscardGuard,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly booking: ListedBooking | null;
  readonly now: () => number;
  readonly hours: StoreHours;
  readonly onSaved: (bookingId: string, movedTo: number | null) => void;
  readonly onBack: () => void;
  /** The phone's back button goes a step back; false at the first, where it leaves. */
  readonly onRegisterStepBack: (back: (() => boolean) | null) => void;
  readonly onRegisterDiscardGuard: (guard: DiscardGuard | null) => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useBookingForm(booking, now, hours, onSaved);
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
        <TimeFields time={form} now={now} testID={testID} />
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
      dirty="asks"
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

/** Which day, then which hour. */
function TimeFields({
  time,
  now,
  testID,
}: {
  readonly time: BookingTimePick;
  readonly now: () => number;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <>
      <SegmentedControl
        options={time.dayPicks}
        value={time.dayPick}
        onChange={time.pickDay}
        testID={`${testID}.day`}
      />
      {time.dayPick === 'other' ? (
        <View style={repairStyles.gap}>
          <DayField
            label={tn('repair.booking.date')}
            value={time.day}
            onChange={time.setDay}
            now={now()}
            min={now()}
            max={time.lastDay}
            closed={time.closedOn}
            say={(at) => bookingDayLabel(at, now())}
            startOpen={time.day === null}
            errorMessage={time.day === null ? time.timeProblem : undefined}
            testID={`${testID}.date`}
          />
        </View>
      ) : null}
      {time.day === null ? null : time.closedDay !== null ? (
        <View style={[styles.closedDay, repairStyles.gap]} testID={`${testID}.closedDay`}>
          <Icon name="warning" size={size.iconInline} color={color.warning} />
          <Text style={styles.closedDayText}>{time.closedDay}</Text>
        </View>
      ) : (
        <HourGrid
          hours={time.hours}
          value={time.at}
          onChange={time.setAt}
          error={time.timeProblem}
          testID={`${testID}.hour`}
        />
      )}
    </>
  );
}

/** "Usulkan jam lain": a day and an hour, asked of the customer on WhatsApp. */
function ProposeStep({
  chrome,
  booking,
  now,
  hours,
  onSent,
  onBack,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly booking: ListedBooking;
  readonly now: () => number;
  readonly hours: StoreHours;
  readonly onSent: (opened: boolean) => void;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const propose = useProposeTime(
    booking,
    now,
    hours,
    { open: openLink, link: messageLink },
    onSent,
  );
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.booking.propose')}
      dirty={propose.dirty}
      onBack={onBack}
      primaryLabel={tn('repair.booking.proposeSend')}
      onPrimary={propose.send}
      busy={propose.runner.busy}
      errorCode={propose.runner.errorCode}
      onClearError={propose.runner.clearError}
      testID={testID}
    >
      <Text style={styles.hint}>{proposeHint(booking, now())}</Text>
      <TimeFields time={propose.time} now={now} testID={testID} />
    </FlowScreen>
  );
}

/** "Link janji": the store's booking page as a QR code to scan and a link to share. */
function BookingLinkStep({
  chrome,
  onBack,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const link = useBookingLinkForm();
  const [asking, setAsking] = useState<'replace' | 'turnOff' | null>(null);
  const [failed, setFailed] = useState(false);
  const { url, message } = link;
  const share = (): void => {
    if (message === null) return;
    setFailed(false);
    shareText(message).catch(() => setFailed(true));
  };
  const act =
    link.state === 'off' && link.canManage
      ? { label: tn('repair.booking.link.make'), onPress: () => link.make() }
      : url !== null
        ? { label: tn('repair.booking.link.share'), onPress: share }
        : null;
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.booking.link.title')}
      dirty={false}
      onBack={onBack}
      {...(act === null ? {} : { primaryLabel: act.label, onPrimary: act.onPress })}
      busy={link.runner.busy}
      errorCode={link.runner.errorCode}
      onClearError={link.runner.clearError}
      overlay={
        asking === null ? null : (
          <ConfirmSheet
            title={tn(`repair.booking.link.${asking}Title`)}
            message={tn(`repair.booking.link.${asking}Hint`)}
            confirmLabel={tn(`repair.booking.link.${asking}`)}
            cancelLabel={t('core.action.back')}
            onConfirm={() => {
              setAsking(null);
              if (asking === 'replace') link.make();
              else link.turnOff();
            }}
            onCancel={() => setAsking(null)}
            testID={`${testID}.confirm`}
          />
        )
      }
      testID={testID}
    >
      {link.state === null ? null : link.state === 'off' ? (
        <View>
          <Text style={styles.when}>{tn('repair.booking.link.off')}</Text>
          <Text style={styles.linkText}>
            {tn(link.canManage ? 'repair.booking.link.offHint' : 'repair.booking.link.offAsk')}
          </Text>
        </View>
      ) : (
        <View>
          <Text style={styles.hint}>{tn('repair.booking.link.intro')}</Text>
          {url === null ? (
            <Text style={styles.problem}>{tn('repair.booking.link.noSite')}</Text>
          ) : (
            <View style={styles.qr}>
              <QrCode
                value={url}
                accessibilityLabel={tn('repair.booking.link.qr')}
                testID={`${testID}.qr`}
              />
              <Text style={styles.url} selectable testID={`${testID}.url`}>
                {bookingLinkShown(url)}
              </Text>
            </View>
          )}
          {failed ? (
            <Text style={styles.problem} testID={`${testID}.failed`}>
              {tn('repair.booking.link.failed')}
            </Text>
          ) : null}
          {link.canManage ? (
            <View style={styles.linkActions}>
              <TextButton
                label={tn('repair.booking.link.replace')}
                onPress={() => setAsking('replace')}
                testID={`${testID}.replace`}
              />
              <TextButton
                label={tn('repair.booking.link.turnOff')}
                tone="danger"
                onPress={() => setAsking('turnOff')}
                testID={`${testID}.turnOff`}
              />
            </View>
          ) : null}
        </View>
      )}
    </FlowScreen>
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

/** On the board: how many customers wait for an answer or still come today; a press opens "Janji". */
export function BookingsTodayStrip({
  today,
  onOpen,
  testID,
}: {
  readonly today: BookingsToday;
  readonly onOpen: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const count = bookingsCount(today);
  if (count === null) return null;
  const { requests, next } = today;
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
        <Text style={styles.stripCount}>{count.label}</Text>
        <Text style={styles.stripText}>
          {requests > 0 || next === null
            ? tn('repair.booking.askedHint')
            : next.closed
              ? tn('repair.booking.closed')
              : tn(next.late ? 'repair.booking.lateToday' : 'repair.booking.nextToday', {
                  time: formatTime(next.at),
                  name: next.customerName,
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
  closedDay: {
    flexDirection: 'row',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.warningBg,
  },
  closedDayText: { ...type.bodySm, color: color.text, flex: 1 },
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
  time: { ...type.name, ...numeric, color: color.info },
  rowBody: { flex: 1 },
  nameLine: { flexDirection: 'row', alignItems: 'flex-start', columnGap: space.md },
  name: { ...type.name, color: color.text, flex: 1 },
  // Up into the row's padding, so the phone stays close under the name.
  rowButton: { marginTop: -space.sm },
  device: { ...type.bodySm, color: color.text },
  work: { ...type.bodySm, color: color.textMuted },
  flag: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.sm },
  partFlag: { flexDirection: 'row', marginTop: space.sm },
  partHint: { ...type.caption, color: color.textMuted, marginTop: space.sm },
  partAsk: { marginTop: space.md, flexDirection: 'row' },
  problem: { ...type.bodySm, color: color.danger, marginTop: space.sm },
  when: { ...type.title, color: color.text },
  hint: { ...type.body, color: color.textMuted, marginBottom: space.lg },
  qr: { alignItems: 'center', rowGap: space.sm },
  linkText: { ...type.body, color: color.textMuted, marginTop: space.xs },
  url: { ...type.bodyBold, color: color.text, textAlign: 'center', alignSelf: 'stretch' },
  linkActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: space.xl,
    marginTop: space.xl,
  },
  who: { ...type.bodyBold, color: color.text, marginTop: space.xs },
  phone: { ...type.body, ...numeric, color: color.textMuted },
  facts: { marginTop: space.lg },
  log: { ...type.caption, color: color.textMuted, marginTop: space.md },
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
});
