/**
 * RepairHome — the repair module surface at the shell's `home` route, built like `NotesHome`: it
 * owns the module's own navigation (board → ticket → handover, board → intake) as local state,
 * binds the runtime provider once, and publishes its back/leave to the shell so hardware back and
 * header taps go through the intake's discard confirm instead of dropping a half-done intake.
 *
 * On a wide screen (a tablet in landscape) the board stays on the left and the open ticket, its
 * steps and the handover fill the right, so the counter can move between servisan without losing
 * the list. The intake is one task from start to finish and keeps the whole screen. Navigation is
 * the same state either way: turning the tablet only changes how it is drawn.
 */
import {
  replacesIntakeText,
  sameIntakeSource,
  type BoardView,
  type IntakeDraft,
  type RepairDraft,
} from '@bolusi/modules/repair';
import type { CostPrefill } from '@bolusi/modules/money';
import {
  AssignManyStep,
  BookingsSurface,
  Handover,
  IntakeWizard,
  NoTicketOpen,
  PhoneCheck,
  PricesSurface,
  NOT_NARROWED,
  RepairBoard,
  RepairRuntimeProvider,
  TicketDetail,
  tn,
  bookingsCount,
  useBookingsToday,
  type BoardBulk,
  type BoardNarrowing,
  type DiscardGuard,
  type RepairRuntime,
  type StepBack,
} from '@bolusi/modules/repair/screens';
import {
  useListFilterStep,
  usePlaceOpen,
  useTicked,
  type BulkRefusal,
  type BulkRow,
  type PlaceOpen,
  type PlaceStep,
  useToastScope,
} from '@bolusi/modules/screen-kit';
import { t } from '@bolusi/i18n';
import { ConfirmSheet, ListDetail, SegmentedControl, space, useListDetailSplit } from '@bolusi/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { SurfaceNav } from '../../navigation/surface.js';

type RepairView =
  | { readonly kind: 'board' }
  /** An intake filled in beforehand: from the servisan a claim is on, or from a booking. */
  | {
      readonly kind: 'intake';
      readonly draft?: IntakeDraft;
      /** As on an open servisan below. */
      readonly returns?: true;
    }
  /**
   * `print`: just opened or handed over, so it opens on the customer's slip. `justOpened`: the
   * intake that made it just finished, so its number is stamped in.
   */
  | {
      readonly kind: 'ticket';
      readonly ticketId: string;
      readonly print?: true;
      readonly justOpened?: boolean;
      /** Opened on this request's answer (from Perlu dicek). */
      readonly answer?: string;
      /** Backing out of it goes back to the place that opened it, not to the board. */
      readonly returns?: true;
    }
  | { readonly kind: 'handover'; readonly ticketId: string }
  /** The servisan ticked on the board, going to one technician together. */
  | { readonly kind: 'assignMany'; readonly tickets: readonly BulkRow[] }
  /** Walking the shelves, ticking off the phones in the store. */
  | { readonly kind: 'check' };

/** What another place may open here: a servisan (on one of its requests), a booking, or a board queue. */
export type RepairOpenTarget =
  | { readonly kind: 'request'; readonly ticketId: string; readonly requestId: string }
  | { readonly kind: 'ticket'; readonly ticketId: string }
  | { readonly kind: 'booking'; readonly bookingId: string }
  | { readonly kind: 'board'; readonly view: BoardView }
  /** Janji, or Daftar harga. */
  | { readonly kind: 'section'; readonly section: Exclude<RepairSection, 'board'> }
  /** Terima HP, carrying on with an intake that waits on this device. */
  | { readonly kind: 'intake' }
  /** Terima HP filled in beforehand, from a Tanya AI answer. */
  | { readonly kind: 'newIntake'; readonly draft: IntakeDraft };

export interface RepairHomeProps {
  readonly runtime: RepairRuntime;
  readonly now: () => number;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  readonly onOpenSyncStatus: () => void;
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
  /**
   * This user's intake or handover in progress when the screens last went away (a lock, a system
   * font change, Android recreating the app), already owner-checked by the shell.
   */
  readonly restoredDraft?: RepairDraft | null;
  /** The intake waiting on this device, also while this user's handover is the one restored. */
  readonly waitingIntake?: IntakeDraft | null | undefined;
  /**
   * The colleague who started the restored intake, when it was not this person: the intake belongs
   * to the device, so they may carry on with it, but it waits on the board rather than opening.
   */
  readonly intakeStartedBy?: string | null | undefined;
  readonly onDraftChange?: ((draft: RepairDraft | null) => void) | undefined;
  /** Another place asks to show something here; a new nonce is a new ask. */
  readonly open?: PlaceOpen<RepairOpenTarget> | null | undefined;
  /** Backing out of a servisan another place opened: the shell goes back to that place. */
  readonly onReturn?: (() => void) | undefined;
  /** Opens a part taken for a servisan on its Barang page; absent where Barang does not open. */
  readonly onOpenPart?: ((itemId: string) => void) | undefined;
  /** Opens Kas's store-cost form filled in; absent for whoever does not record store costs. */
  readonly onRecordCost?: ((prefill: CostPrefill) => void) | undefined;
}

export function RepairHome({
  runtime,
  now,
  syncChip,
  avatar,
  onOpenSyncStatus,
  onRegisterSurfaceNav,
  restoredDraft,
  waitingIntake,
  intakeStartedBy = null,
  onDraftChange,
  open = null,
  onReturn,
  onOpenPart,
  onRecordCost,
}: RepairHomeProps): React.JSX.Element {
  // Read once at mount: the lock unmounts this surface and the unlock remounts it.
  const [view, setView] = useState<RepairView>(() =>
    restoredDraft === null || restoredDraft === undefined
      ? { kind: 'board' }
      : restoredDraft.kind === 'handover'
        ? { kind: 'handover', ticketId: restoredDraft.ticketId }
        : intakeStartedBy === null
          ? { kind: 'intake' }
          : { kind: 'board' },
  );
  useToastScope('ticketId' in view ? view.ticketId : null);
  // Intake and the check of the shelves are tasks from start to finish: they keep the whole screen.
  const split = useListDetailSplit() && view.kind !== 'intake' && view.kind !== 'check';
  // Inside a flow the header keeps only the sync chip: the title needs the width, and switching
  // user or language belongs on the board, not halfway through a step. Beside the board, whose
  // header already carries both, the pane keeps neither. An intake keeps the avatar: it belongs to
  // the device, so the phone may be handed to a colleague halfway through.
  const chrome = split
    ? { syncChip: null, avatar: null }
    : { syncChip, avatar: view.kind === 'intake' ? avatar : null };

  // Held here: on a phone the board unmounts while a servisan is open, and its queue must survive.
  const [boardView, setBoardView] = useState<BoardView | null>(null);
  const [narrowing, setNarrowing] = useState<BoardNarrowing>(NOT_NARROWED);
  // The board's filter step is a step of its own: back closes it, and the tabs give way.
  const { close: closeFilter, onStep: onFilterStep } = useListFilterStep();
  const [boardEmpty, setBoardEmpty] = useState(false);
  // So do its ticks, across the step that acts on them, with what that step could not change.
  const ticked = useTicked();
  const [refused, setRefused] = useState<readonly BulkRefusal[]>([]);
  const bulk: BoardBulk = {
    ticked: ticked.ids,
    onTickedChange: ticked.set,
    onAssign: (tickets) => setView({ kind: 'assignMany', tickets }),
    refused,
    onClearRefused: () => setRefused([]),
  };
  const anyTicked = ticked.ids.size > 0;
  const clearTicks = ticked.clear;

  const discardGuardRef = useRef<DiscardGuard | null>(null);
  const registerDiscardGuard = useCallback((guard: DiscardGuard | null): void => {
    discardGuardRef.current = guard;
  }, []);
  // The open screen's own back (an open ticket step, an intake step), tried before leaving it.
  const stepBackRef = useRef<StepBack | null>(null);
  const registerStepBack = useCallback((back: StepBack | null): void => {
    stepBackRef.current = back;
  }, []);

  const runLeave = useCallback((proceed: () => void): void => {
    const guard = discardGuardRef.current;
    if (guard !== null) guard(proceed);
    else proceed();
  }, []);

  // The place's sections: the servisan, who will come, and the price list everyone quotes from.
  const [section, setSection] = useState<RepairSection>('board');
  // The step open in a section other than the board, which keeps its own navigation.
  const [sectionStep, setSectionStep] = useState<PlaceStep | null>(null);
  const sectionGuard = useRef<DiscardGuard | null>(null);
  const registerSectionGuard = useCallback((guard: DiscardGuard | null): void => {
    sectionGuard.current = guard;
  }, []);

  // An ask from another place. A half-done step here asks before it is replaced.
  const [bookingOpen, setBookingOpen] = useState<{ nonce: number; bookingId: string } | null>(null);
  const leaveSection = (proceed: () => void): void => {
    const guard = section === 'board' ? null : sectionGuard.current;
    if (guard === null) runLeave(proceed);
    else guard(proceed);
  };
  usePlaceOpen(open, (target) => {
    // Terima HP while an intake is already open here: it is simply shown again.
    if (target.kind === 'intake' && view.kind === 'intake') {
      setSection('board');
      setView({ ...view, returns: true });
      return;
    }
    // An intake open here is kept as it is until the person agrees to replace it.
    if (target.kind === 'newIntake' && view.kind === 'intake') {
      startIntakeFrom(target.draft);
      return;
    }
    leaveSection(() => {
      if (target.kind === 'newIntake') {
        startIntakeFrom(target.draft);
        return;
      }
      if (target.kind === 'section') {
        setSection(target.section);
        return;
      }
      if (target.kind === 'booking') {
        setSection('bookings');
        setBookingOpen({ nonce: open?.nonce ?? 0, bookingId: target.bookingId });
        return;
      }
      setSection('board');
      if (target.kind === 'intake') {
        setView({ kind: 'intake', returns: true });
      } else if (target.kind === 'board') {
        setBoardView(target.view);
        setNarrowing(NOT_NARROWED);
        setView({ kind: 'board' });
      } else {
        setView({
          kind: 'ticket',
          ticketId: target.ticketId,
          ...(target.kind === 'request' ? { answer: target.requestId } : {}),
          returns: true,
        });
      }
    });
  });
  // An ask is over once Janji closes: opening Janji again shows its list.
  useEffect(() => {
    if (section !== 'bookings') setBookingOpen(null);
  }, [section]);
  const returnRef = useRef(onReturn);
  returnRef.current = onReturn;
  // A colleague's intake waits on this device while a claim or a booking asks for its own.
  const [intakeAsked, setIntakeAsked] = useState<IntakeDraft | null>(null);
  const startIntakeFrom = (draft: IntakeDraft): void => {
    const waiting = waitingIntake ?? (restoredDraft?.kind === 'intake' ? restoredDraft : null);
    if (waiting !== null && sameIntakeSource(waiting, draft)) {
      setSection('board');
      setView({ kind: 'intake' });
    } else if (waiting !== null) setIntakeAsked(draft);
    else {
      setSection('board');
      setView({ kind: 'intake', draft });
    }
  };
  const replaceSheet =
    intakeAsked === null ? null : (
      <ConfirmSheet
        title={tn(replacesIntakeText(intakeAsked).title)}
        message={tn('repair.warrantyClaim.replaceMessage')}
        confirmLabel={tn(replacesIntakeText(intakeAsked).confirm)}
        cancelLabel={t('core.action.back')}
        onConfirm={() => {
          setIntakeAsked(null);
          setSection('board');
          setView({ kind: 'intake', draft: intakeAsked });
        }}
        onCancel={() => setIntakeAsked(null)}
        testID="repair.replaceIntake"
      />
    );
  /** Leaves the open servisan or intake: to the place that opened it, or to the board. */
  const closeTicket = useCallback((returns: boolean): void => {
    setView({ kind: 'board' });
    if (returns) returnRef.current?.();
  }, []);

  useEffect(() => {
    if (section !== 'board') {
      if (sectionStep === null) {
        onRegisterSurfaceNav?.(null);
        return;
      }
      onRegisterSurfaceNav?.({
        handleBack: () => {
          sectionStep.back();
          return true;
        },
        requestLeave: (proceed) => {
          const guard = sectionGuard.current;
          if (guard === null) proceed();
          else guard(proceed);
        },
        listBeside: false,
      });
      return () => onRegisterSurfaceNav?.(null);
    }
    if (view.kind === 'board') {
      if (closeFilter !== null) {
        onRegisterSurfaceNav?.({
          handleBack: () => {
            closeFilter();
            return true;
          },
          requestLeave: (proceed) => proceed(),
          listBeside: false,
        });
        return () => onRegisterSurfaceNav?.(null);
      }
      // Back while servisan are ticked clears the ticks first, as everywhere else on the phone.
      if (!anyTicked) {
        onRegisterSurfaceNav?.(null);
        return;
      }
      onRegisterSurfaceNav?.({
        handleBack: () => {
          clearTicks();
          return true;
        },
        requestLeave: (proceed) => proceed(),
        listBeside: true,
      });
      return () => onRegisterSurfaceNav?.(null);
    }
    const backTo: () => void =
      view.kind === 'handover'
        ? () => setView({ kind: 'ticket', ticketId: view.ticketId })
        : () => closeTicket('returns' in view && view.returns === true);
    onRegisterSurfaceNav?.({
      handleBack: () => {
        if (stepBackRef.current?.() === true) return true;
        runLeave(backTo);
        return true;
      },
      // An intake is kept on this device as it is filled in and opens again here, so another page
      // (Tim, Absen) asks nothing: the only answers were to throw it away or to stay.
      requestLeave:
        view.kind === 'intake' && onDraftChange !== undefined ? (proceed) => proceed() : runLeave,
      keepsWorkOnSwitch: view.kind === 'intake',
      listBeside: split,
    });
    return () => onRegisterSurfaceNav?.(null);
  }, [
    view,
    split,
    section,
    sectionStep,
    anyTicked,
    clearTicks,
    closeFilter,
    onRegisterSurfaceNav,
    runLeave,
    closeTicket,
  ]);

  const sections = <RepairSections value={section} onChange={setSection} now={now} />;
  const place = useMemo(
    () => ({ title: tn('repair.board.title'), sections, onOpenSyncStatus }),
    [section, onOpenSyncStatus],
  );

  const board = (
    <RepairBoard
      view={boardView}
      onViewChange={setBoardView}
      narrowing={narrowing}
      onNarrow={setNarrowing}
      onFilterStep={onFilterStep}
      syncChip={syncChip}
      avatar={avatar}
      now={now}
      selectedTicketId={
        split && (view.kind === 'ticket' || view.kind === 'handover') ? view.ticketId : null
      }
      // Beside an open ticket, a half-done step or handover asks before another ticket replaces it.
      // Its own row again changes nothing, so there is nothing to ask about.
      onOpenTicket={(ticketId) => {
        if (view.kind === 'ticket' && view.ticketId === ticketId) return;
        runLeave(() => setView({ kind: 'ticket', ticketId }));
      }}
      onNewIntake={() => runLeave(() => setView({ kind: 'intake' }))}
      onCheckPhones={() => runLeave(() => setView({ kind: 'check' }))}
      waitingDraft={
        restoredDraft?.kind !== 'intake'
          ? null
          : restoredDraft.claimOf === null
            ? 'intake'
            : 'claim'
      }
      onOpenSyncStatus={onOpenSyncStatus}
      onEmptyChange={setBoardEmpty}
      sections={sections}
      onOpenBookings={() => runLeave(() => setSection('bookings'))}
      onTakeStoreJob={(draft) => runLeave(() => startIntakeFrom(draft))}
      bulk={bulk}
    />
  );

  const detail =
    view.kind === 'ticket' ? (
      <TicketDetail
        // A new ticket is a new screen: its open step and scroll position stay with the last one.
        key={`${view.ticketId}:${view.answer ?? ''}`}
        ticketId={view.ticketId}
        printFirst={view.print === true}
        answerRequestId={view.answer}
        chrome={chrome}
        now={now}
        hideBack={split}
        justOpened={view.justOpened === true}
        onBack={() => closeTicket(view.returns === true)}
        onHandover={(ticketId) => setView({ kind: 'handover', ticketId })}
        onStartClaim={startIntakeFrom}
        onOpenTicket={(ticketId) => setView({ kind: 'ticket', ticketId })}
        onOpenPart={onOpenPart}
        onRecordCost={onRecordCost}
        onOpenSyncStatus={onOpenSyncStatus}
        onRegisterStepBack={registerStepBack}
        onRegisterDiscardGuard={registerDiscardGuard}
      />
    ) : view.kind === 'assignMany' ? (
      <AssignManyStep
        chrome={chrome}
        tickets={view.tickets}
        now={now()}
        onDone={(outcome) => {
          // What the server refused stays ticked, said on the board, to look at or try again.
          ticked.set(new Set(outcome.refused.map((row) => row.id)));
          setRefused(outcome.refused);
          setView({ kind: 'board' });
        }}
        onCancel={() => setView({ kind: 'board' })}
      />
    ) : view.kind === 'handover' ? (
      <Handover
        key={view.ticketId}
        ticketId={view.ticketId}
        chrome={chrome}
        now={now}
        onDone={() => setView({ kind: 'ticket', ticketId: view.ticketId, print: true })}
        onCancel={() => setView({ kind: 'ticket', ticketId: view.ticketId })}
        onRegisterDiscardGuard={registerDiscardGuard}
        restoredDraft={restoredDraft?.kind === 'handover' ? restoredDraft : null}
        onDraftChange={onDraftChange}
      />
    ) : null;

  if (section !== 'board') {
    const surface = {
      chrome: sectionStep === null ? { syncChip, avatar } : { syncChip, avatar: null },
      place,
      now,
      onRegisterPlaceStep: setSectionStep,
      onRegisterDiscardGuard: registerSectionGuard,
    };
    return (
      <RepairRuntimeProvider runtime={runtime}>
        {section === 'prices' ? (
          <PricesSurface {...surface} />
        ) : (
          <BookingsSurface
            {...surface}
            onArrive={startIntakeFrom}
            openBooking={bookingOpen}
            onReturn={onReturn}
            onOpenTicket={(ticketId) => {
              setSection('board');
              setView({ kind: 'ticket', ticketId });
            }}
          />
        )}
        {replaceSheet}
      </RepairRuntimeProvider>
    );
  }

  return (
    <RepairRuntimeProvider runtime={runtime}>
      <ListDetail
        split={split}
        list={split || view.kind === 'board' ? board : null}
        detail={
          split || view.kind === 'ticket' || view.kind === 'handover' || view.kind === 'assignMany'
            ? (detail ?? <NoTicketOpen boardEmpty={boardEmpty} />)
            : null
        }
        testID="repair.split"
      >
        {view.kind === 'check' ? (
          <PhoneCheck
            chrome={chrome}
            onRegisterDiscardGuard={registerDiscardGuard}
            onCancel={() => setView({ kind: 'board' })}
            onDone={(missing) => {
              setBoardView(missing > 0 ? 'missing' : 'inStore');
              setNarrowing(NOT_NARROWED);
              setView({ kind: 'board' });
            }}
          />
        ) : null}
        {view.kind === 'intake' ? (
          <IntakeWizard
            // One started from an answer takes the place of an intake open here.
            key={view.draft?.ticketId ?? 'intake'}
            chrome={chrome}
            now={now}
            restoredDraft={view.draft ?? (restoredDraft?.kind === 'intake' ? restoredDraft : null)}
            startedBy={view.draft === undefined ? intakeStartedBy : null}
            onDraftChange={onDraftChange}
            onRegisterDiscardGuard={registerDiscardGuard}
            onRegisterStepBack={registerStepBack}
            onOpened={(ticketId) =>
              setView({
                kind: 'ticket',
                ticketId,
                print: true,
                justOpened: true,
                ...(view.returns === true ? { returns: true } : {}),
              })
            }
            // The intake waits on this device meanwhile, and the board offers to carry on with it.
            onOpenTicket={(ticketId) => setView({ kind: 'ticket', ticketId })}
            onCancel={() => closeTicket(view.returns === true)}
          />
        ) : null}
      </ListDetail>
      {replaceSheet}
    </RepairRuntimeProvider>
  );
}

type RepairSection = 'board' | 'bookings' | 'prices';

/** The place's sections; "Janji" counts the customers to answer and those still to come today. */
function RepairSections({
  value,
  onChange,
  now,
}: {
  readonly value: RepairSection;
  readonly onChange: (section: RepairSection) => void;
  readonly now: () => number;
}): React.JSX.Element {
  const waiting = bookingsCount(useBookingsToday(now));
  return (
    <View style={styles.sections}>
      <SegmentedControl<RepairSection>
        options={[
          { value: 'board', label: tn('repair.board.title') },
          {
            value: 'bookings',
            label: tn('repair.booking.section'),
            count: waiting?.count,
          },
          { value: 'prices', label: tn('repair.prices.section') },
        ]}
        value={value}
        onChange={onChange}
        layout="sections"
        testID="repair.sections"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  sections: { marginBottom: space.md },
});
