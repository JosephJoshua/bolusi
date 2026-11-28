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
import type { BoardView, IntakeDraft, RepairDraft } from '@bolusi/modules/repair';
import {
  Handover,
  IntakeWizard,
  NoTicketOpen,
  PricesSurface,
  RepairBoard,
  RepairRuntimeProvider,
  TicketDetail,
  tn,
  type DiscardGuard,
  type RepairRuntime,
  type StepBack,
} from '@bolusi/modules/repair/screens';
import { usePlaceOpen, type PlaceOpen, type PlaceStep } from '@bolusi/modules/screen-kit';
import { ListDetail, PlaceSections, space, useListDetailSplit } from '@bolusi/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { SurfaceNav } from '../../navigation/surface.js';

type RepairView =
  | { readonly kind: 'board' }
  /** A warranty claim's intake starts from a draft made from the servisan it claims on. */
  | { readonly kind: 'intake'; readonly draft?: IntakeDraft }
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
  | { readonly kind: 'handover'; readonly ticketId: string };

/** What another place may open here: a servisan (on one of its requests), or a board queue. */
export type RepairOpenTarget =
  | { readonly kind: 'request'; readonly ticketId: string; readonly requestId: string }
  | { readonly kind: 'ticket'; readonly ticketId: string }
  | { readonly kind: 'board'; readonly view: BoardView };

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
}

export function RepairHome({
  runtime,
  now,
  syncChip,
  avatar,
  onOpenSyncStatus,
  onRegisterSurfaceNav,
  restoredDraft,
  intakeStartedBy = null,
  onDraftChange,
  open = null,
  onReturn,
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
  const split = useListDetailSplit() && view.kind !== 'intake';
  // Inside a flow the header keeps only the sync chip: the title needs the width, and switching
  // user or language belongs on the board, not halfway through a step. Beside the board, whose
  // header already carries both, the pane keeps neither. An intake keeps the avatar: it belongs to
  // the device, so the phone may be handed to a colleague halfway through.
  const chrome = split
    ? { syncChip: null, avatar: null }
    : { syncChip, avatar: view.kind === 'intake' ? avatar : null };

  // Held here: on a phone the board unmounts while a servisan is open, and its queue must survive.
  const [boardView, setBoardView] = useState<BoardView | null>(null);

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

  // The place's two sections: the servisan, and the price list everyone quotes from.
  const [section, setSection] = useState<'board' | 'prices'>('board');
  const [priceStep, setPriceStep] = useState<PlaceStep | null>(null);
  const priceGuard = useRef<DiscardGuard | null>(null);
  const registerPriceGuard = useCallback((guard: DiscardGuard | null): void => {
    priceGuard.current = guard;
  }, []);

  // An ask from another place. A half-done step here asks before it is replaced.
  usePlaceOpen(open, (target) =>
    runLeave(() => {
      setSection('board');
      if (target.kind === 'board') {
        setBoardView(target.view);
        setView({ kind: 'board' });
      } else {
        setView({
          kind: 'ticket',
          ticketId: target.ticketId,
          ...(target.kind === 'request' ? { answer: target.requestId } : {}),
          returns: true,
        });
      }
    }),
  );
  const returnRef = useRef(onReturn);
  returnRef.current = onReturn;
  /** Leaves the open servisan: to the place that opened it, or to the board. */
  const closeTicket = useCallback((returns: boolean): void => {
    setView({ kind: 'board' });
    if (returns) returnRef.current?.();
  }, []);

  useEffect(() => {
    if (section === 'prices') {
      if (priceStep === null) {
        onRegisterSurfaceNav?.(null);
        return;
      }
      onRegisterSurfaceNav?.({
        handleBack: () => {
          priceStep.back();
          return true;
        },
        requestLeave: (proceed) => {
          const guard = priceGuard.current;
          if (guard === null) proceed();
          else guard(proceed);
        },
        listBeside: false,
      });
      return () => onRegisterSurfaceNav?.(null);
    }
    if (view.kind === 'board') {
      onRegisterSurfaceNav?.(null);
      return;
    }
    const backTo: () => void =
      view.kind === 'handover'
        ? () => setView({ kind: 'ticket', ticketId: view.ticketId })
        : () => closeTicket(view.kind === 'ticket' && view.returns === true);
    onRegisterSurfaceNav?.({
      handleBack: () => {
        if (stepBackRef.current?.() === true) return true;
        runLeave(backTo);
        return true;
      },
      requestLeave: runLeave,
      keepsWorkOnSwitch: view.kind === 'intake',
      listBeside: split,
    });
    return () => onRegisterSurfaceNav?.(null);
  }, [view, split, section, priceStep, onRegisterSurfaceNav, runLeave, closeTicket]);

  const sections = (
    <View style={styles.sections}>
      <PlaceSections<'board' | 'prices'>
        options={[
          { value: 'board', label: tn('repair.board.title') },
          { value: 'prices', label: tn('repair.prices.section') },
        ]}
        value={section}
        onChange={setSection}
        testID="repair.sections"
      />
    </View>
  );
  const place = useMemo(
    () => ({ title: tn('repair.board.title'), sections, onOpenSyncStatus }),
    [section, onOpenSyncStatus],
  );

  const board = (
    <RepairBoard
      view={boardView}
      onViewChange={setBoardView}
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
      waitingDraft={
        restoredDraft?.kind !== 'intake'
          ? null
          : restoredDraft.claimOf === null
            ? 'intake'
            : 'claim'
      }
      onOpenSyncStatus={onOpenSyncStatus}
      sections={sections}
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
        onStartClaim={(draft) => setView({ kind: 'intake', draft })}
        onOpenTicket={(ticketId) => setView({ kind: 'ticket', ticketId })}
        onOpenSyncStatus={onOpenSyncStatus}
        onRegisterStepBack={registerStepBack}
        onRegisterDiscardGuard={registerDiscardGuard}
      />
    ) : view.kind === 'handover' ? (
      <Handover
        key={view.ticketId}
        ticketId={view.ticketId}
        chrome={chrome}
        onDone={() => setView({ kind: 'ticket', ticketId: view.ticketId, print: true })}
        onCancel={() => setView({ kind: 'ticket', ticketId: view.ticketId })}
        onRegisterDiscardGuard={registerDiscardGuard}
        restoredDraft={restoredDraft?.kind === 'handover' ? restoredDraft : null}
        onDraftChange={onDraftChange}
      />
    ) : null;

  if (section === 'prices') {
    return (
      <RepairRuntimeProvider runtime={runtime}>
        <PricesSurface
          chrome={priceStep === null ? { syncChip, avatar } : { syncChip, avatar: null }}
          place={place}
          onRegisterPlaceStep={setPriceStep}
          onRegisterDiscardGuard={registerPriceGuard}
        />
      </RepairRuntimeProvider>
    );
  }

  return (
    <RepairRuntimeProvider runtime={runtime}>
      <ListDetail
        split={split}
        list={split || view.kind === 'board' ? board : null}
        detail={
          split || view.kind === 'ticket' || view.kind === 'handover'
            ? (detail ?? <NoTicketOpen />)
            : null
        }
        testID="repair.split"
      >
        {view.kind === 'intake' ? (
          <IntakeWizard
            chrome={chrome}
            now={now}
            restoredDraft={view.draft ?? (restoredDraft?.kind === 'intake' ? restoredDraft : null)}
            startedBy={view.draft === undefined ? intakeStartedBy : null}
            onDraftChange={onDraftChange}
            onRegisterDiscardGuard={registerDiscardGuard}
            onRegisterStepBack={registerStepBack}
            onOpened={(ticketId) =>
              setView({ kind: 'ticket', ticketId, print: true, justOpened: true })
            }
            onCancel={() => setView({ kind: 'board' })}
          />
        ) : null}
      </ListDetail>
    </RepairRuntimeProvider>
  );
}

const styles = StyleSheet.create({
  sections: { marginBottom: space.md },
});
