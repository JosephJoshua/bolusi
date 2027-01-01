/**
 * KasHome — the money surface at the shell's Kas tab, built like `RepairHome`: it owns the board →
 * step navigation as local state, binds the money runtime once and publishes its back to the
 * shell while a step is open, so hardware back closes the step instead of leaving Kas. For whoever
 * Gaji and Absensi are Tim's (TeamHome).
 */
import {
  CardSettlementStep,
  CountCashStep,
  KasBoard,
  KasHistory,
  KasPositions,
  KasVisitBoard,
  MoneyRuntimeProvider,
  MoveCashStep,
  PaymentChecksStep,
  ReceiveDebtStep,
  ReduceChargeStep,
  RefundStep,
  SettleCountStep,
  VoidPaymentStep,
  type CashCountRow,
  type DrawerRow,
  type KasLink,
  type MoneyEntryRow,
  targetOf,
  type MoneyRuntime,
  type MoneyTarget,
  type NamedBalance,
} from '@bolusi/modules/money/screens';
import type { DocumentOpener } from '@bolusi/modules/money';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { useListFilterStep, usePlaceOpen, type PlaceOpen } from '@bolusi/modules/screen-kit';
import type { CostPrefill, CountShift, KasOpenTarget, MoveDirection } from '@bolusi/modules/money';
import { storeDayBounds } from '@bolusi/schemas';

import { ta } from '@bolusi/modules/approvals/screens';
import type { DiscardGuard, DocumentPrinter } from '@bolusi/modules/screen-kit';

import type { SurfaceNav } from '../../navigation/surface.js';

type KasView =
  | { readonly kind: 'board' }
  | {
      readonly kind: 'count';
      readonly shift?: CountShift | undefined;
      /** Done or left, it goes back to the place that opened it (Mulai), not to the board. */
      readonly returns?: true;
    }
  | {
      readonly kind: 'move';
      readonly direction: MoveDirection;
      readonly prefill?: CostPrefill | undefined;
      /** As for `count`: back to the servisan, Perlu dicek or Tanya AI that opened it. */
      readonly returns?: true;
    }
  | {
      readonly kind: 'settle';
      readonly count: CashCountRow;
      readonly drawer?: DrawerRow | undefined;
    }
  | { readonly kind: 'receive'; readonly balance: NamedBalance }
  | { readonly kind: 'reduce'; readonly target: MoneyTarget }
  | {
      readonly kind: 'refund';
      readonly target: MoneyTarget;
      /** As for `count`: back to the customer's page that opened it. */
      readonly returns?: boolean | undefined;
    }
  | {
      readonly kind: 'history';
      /** As for `count`: back to the Beranda card that opened it. */
      readonly returns?: true;
    }
  | {
      readonly kind: 'cards';
      /** Opened from Tutup kas, it goes back there, which may itself go back to Mulai. */
      readonly count?: Extract<KasView, { readonly kind: 'count' }> | undefined;
    }
  | { readonly kind: 'checks' }
  | { readonly kind: 'positions' }
  | { readonly kind: 'void'; readonly entry: MoneyEntryRow; readonly cancelling: boolean };

export interface KasHomeProps {
  readonly runtime: MoneyRuntime;
  readonly now: () => number;
  /** Carts still at Jual on this phone, named at Tutup kas. */
  readonly cartsLeft?: number | undefined;
  /** Opens Jual, where the carts are; absent where this place cannot. */
  readonly onOpenSell?: (() => void) | undefined;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  /** Published while a step is open, so hardware back closes it; null on the board. */
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
  /** Another place asks to open a step here; a new nonce is a new ask. */
  readonly open?: PlaceOpen<KasOpenTarget> | null | undefined;
  /** Done with a step another place opened: the shell goes back to that place. */
  readonly onReturn?: (() => void) | undefined;
  /**
   * Another store's Kas, opened from this phone (a store visit): its differences to settle, its
   * records, its payments to check and where its money sits, nothing of a drawer.
   */
  readonly visiting?: boolean | undefined;
  /** The place's lasting banner (another store open). */
  readonly banner?: ReactNode;
  /** Opens the servisan or sale a Riwayat record was for, in its own place. */
  readonly openDocument?: DocumentOpener | undefined;
  /** Prints a counted day from Riwayat; null where this phone cannot print. */
  readonly documentPrinter?: DocumentPrinter | null | undefined;
  /** Peralatan dan pinjaman, for whoever keeps them: a route of its own, back to Kas. */
  readonly onOpenBooks?: (() => void) | undefined;
  /** "Mulai menggunakan Bolusi" (owners): a route of its own, back to Kas. */
  readonly beforeBolusi?: KasLink | undefined;
}

export function KasHome({
  runtime,
  now,
  cartsLeft = 0,
  onOpenSell,
  syncChip,
  avatar,
  onRegisterSurfaceNav,
  open,
  onReturn,
  visiting = false,
  banner,
  openDocument,
  documentPrinter = null,
  onOpenBooks,
  beforeBolusi,
}: KasHomeProps): React.JSX.Element {
  const [view, setView] = useState<KasView>({ kind: 'board' });
  const historyFilter = useListFilterStep();
  // The day Riwayat shows, kept here so it is still there back from a payment.
  const [historyDay, setHistoryDay] = useState<number | null>(null);
  // Said in Riwayat once an owner has been asked to cancel a payment.
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeEntryId, setNoticeEntryId] = useState<string | null>(null);
  // A refund or lower bill asked of an owner from the board, said there until the board is left;
  // a turned-down answer shows on the board too.
  const [boardNotice, setBoardNotice] = useState<string | null>(null);
  const guardRef = useRef<DiscardGuard | null>(null);
  const registerGuard = useCallback((guard: DiscardGuard | null): void => {
    guardRef.current = guard;
  }, []);
  const toBoard = (): void => setView({ kind: 'board' });
  usePlaceOpen(open, (target) => {
    // A record opens to be read; whether it is cancelled is chosen on it.
    if (target.kind === 'void' || target.kind === 'record') {
      setHistoryDay(storeDayBounds(target.entry.createdAt).start);
      setView({ kind: 'void', entry: target.entry, cancelling: false });
      return;
    }
    if (target.kind === 'history') {
      setHistoryDay(null);
    }
    if (target.kind === 'move') {
      // What another place fills in is always a cost.
      setView({ ...target, direction: 'out', returns: true });
      return;
    }
    setView({ ...target, returns: true });
  });
  const returnRef = useRef(onReturn);
  returnRef.current = onReturn;
  /** Leaves an open step: to the place that opened it, or to the board. */
  const closeStep = useCallback((step: KasView): void => {
    if (step.kind === 'cards' && step.count !== undefined) {
      setView(step.count);
      return;
    }
    setView({ kind: step.kind === 'void' ? 'history' : 'board' });
    if ('returns' in step && step.returns === true) returnRef.current?.();
  }, []);
  const askedFromBoard = (): void => {
    setBoardNotice(ta('approvals.done.asked'));
    toBoard();
  };
  useEffect(() => {
    if (view.kind !== 'board') setBoardNotice(null);
  }, [view.kind]);
  // A step with something typed asks before it is dropped, on back and on leaving home alike.
  const leave = useCallback((proceed: () => void): void => {
    const guard = guardRef.current;
    if (guard === null) proceed();
    else guard(proceed);
  }, []);
  const toHistory = (): void => setView({ kind: 'history' });
  // Inside a step the header keeps only the sync chip, as in repair's flows.
  const stepChrome = { syncChip, avatar: null };

  useEffect(() => {
    if (view.kind === 'board') {
      onRegisterSurfaceNav?.(null);
      return;
    }
    onRegisterSurfaceNav?.({
      handleBack: () => {
        // Riwayat's filter is a step of its own: back closes it first.
        if (view.kind === 'history' && historyFilter.close !== null) historyFilter.close();
        else leave(() => closeStep(view));
        return true;
      },
      requestLeave: leave,
    });
    return () => onRegisterSurfaceNav?.(null);
  }, [view, onRegisterSurfaceNav, leave, closeStep, historyFilter.close]);

  const screen = (() => {
    switch (view.kind) {
      case 'board':
        return visiting ? (
          <KasVisitBoard
            chrome={{ syncChip, avatar, banner }}
            now={now}
            onChecks={() => setView({ kind: 'checks' })}
            onSettle={(count, drawer) => setView({ kind: 'settle', count, drawer })}
            onHistory={() => {
              setHistoryDay(null);
              toHistory();
            }}
          />
        ) : (
          <KasBoard
            chrome={{ syncChip, avatar }}
            now={now}
            onCount={(shift) => setView({ kind: 'count', shift })}
            onMove={(direction) => setView({ kind: 'move', direction })}
            onSettle={(count, drawer) => setView({ kind: 'settle', count, drawer })}
            onReceive={(balance) => setView({ kind: 'receive', balance })}
            onRefund={(balance) => setView({ kind: 'refund', target: targetOf(balance) })}
            onHistory={() => {
              setHistoryDay(null);
              toHistory();
            }}
            onChecks={() => setView({ kind: 'checks' })}
            onCards={() => setView({ kind: 'cards' })}
            onPositions={() => setView({ kind: 'positions' })}
            onBooks={onOpenBooks}
            beforeBolusi={beforeBolusi}
            notice={boardNotice}
            onClearNotice={() => setBoardNotice(null)}
          />
        );
      case 'checks':
        return (
          <PaymentChecksStep
            chrome={stepChrome}
            now={now}
            onBack={toBoard}
            openDocument={openDocument}
          />
        );
      case 'positions':
        return <KasPositions chrome={stepChrome} now={now} onBack={toBoard} />;
      case 'count':
        return (
          <CountCashStep
            shift={view.shift}
            chrome={stepChrome}
            now={now}
            cartsLeft={cartsLeft}
            onOpenSell={onOpenSell}
            onOpenCards={() => leave(() => setView({ kind: 'cards', count: view }))}
            onRegisterDiscardGuard={registerGuard}
            onDone={() => closeStep(view)}
            onCancel={() => closeStep(view)}
          />
        );
      case 'cards':
        return (
          <CardSettlementStep
            chrome={stepChrome}
            onRegisterDiscardGuard={registerGuard}
            onDone={() => closeStep(view)}
            onCancel={() => closeStep(view)}
          />
        );
      case 'move':
        return (
          <MoveCashStep
            chrome={stepChrome}
            direction={view.direction}
            prefill={view.prefill}
            onRegisterDiscardGuard={registerGuard}
            onDone={() => closeStep(view)}
            onCancel={() => closeStep(view)}
          />
        );
      case 'settle':
        return (
          <SettleCountStep
            chrome={stepChrome}
            count={view.count}
            drawer={view.drawer}
            onRegisterDiscardGuard={registerGuard}
            onDone={toBoard}
            onCancel={toBoard}
          />
        );
      case 'receive':
        return (
          <ReceiveDebtStep
            chrome={stepChrome}
            balances={[view.balance]}
            onReduce={() =>
              leave(() => setView({ kind: 'reduce', target: targetOf(view.balance) }))
            }
            onRegisterDiscardGuard={registerGuard}
            onDone={toBoard}
            onCancel={toBoard}
          />
        );
      case 'reduce':
        return (
          <ReduceChargeStep
            chrome={stepChrome}
            target={view.target}
            onRegisterDiscardGuard={registerGuard}
            onDone={toBoard}
            onAsked={askedFromBoard}
            onCancel={toBoard}
          />
        );
      case 'refund':
        return (
          <RefundStep
            chrome={stepChrome}
            target={view.target}
            onRegisterDiscardGuard={registerGuard}
            onDone={() => closeStep(view)}
            onAsked={askedFromBoard}
            onCancel={() => closeStep(view)}
          />
        );
      case 'history':
        return (
          <KasHistory
            chrome={stepChrome}
            now={now}
            printer={documentPrinter}
            day={historyDay}
            onDay={setHistoryDay}
            onBack={() => closeStep(view)}
            onFilterStep={historyFilter.onStep}
            openDocument={openDocument}
            onVoid={(entry, cancelling) => {
              setNotice(null);
              setView({ kind: 'void', entry, cancelling });
            }}
            notice={notice}
            noticeEntryId={noticeEntryId}
            onClearNotice={() => setNotice(null)}
          />
        );
      case 'void':
        return (
          <VoidPaymentStep
            chrome={stepChrome}
            openDocument={openDocument}
            entry={view.entry}
            cancelling={view.cancelling}
            onRegisterDiscardGuard={registerGuard}
            onDone={toHistory}
            onAsked={() => {
              setNotice(ta('approvals.done.asked'));
              setNoticeEntryId(view.entry.id);
              toHistory();
            }}
            onCancel={toHistory}
          />
        );
    }
  })();

  return <MoneyRuntimeProvider runtime={runtime}>{screen}</MoneyRuntimeProvider>;
}
