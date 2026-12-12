/**
 * KasHome — the money surface at the shell's Kas tab, built like `RepairHome`: it owns the board →
 * step navigation as local state, binds the money runtime once and publishes its back to the
 * shell while a step is open, so hardware back closes the step instead of leaving Kas. For whoever
 * keeps pay, Gaji is a second section, kept mounted like Barang's, with its own steps.
 */
import {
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
  type MoneyEntryRow,
  targetOf,
  tm,
  type MoneyRuntime,
  type MoneyTarget,
  type NamedBalance,
} from '@bolusi/modules/money/screens';
import type { DocumentOpener } from '@bolusi/modules/money';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AttendanceSurface,
  opensAttendance,
  opensPay,
  PayRuntimeProvider,
  PaySurface,
  tpay,
  type PayRuntime,
} from '@bolusi/modules/pay/screens';
import {
  useListFilterStep,
  usePlaceOpen,
  useToastScope,
  type PlaceOpen,
  type PlaceStep,
} from '@bolusi/modules/screen-kit';
import type { CostPrefill } from '@bolusi/modules/money';
import { SegmentedControl, space } from '@bolusi/ui';

import { ta } from '@bolusi/modules/approvals/screens';
import type { DiscardGuard } from '@bolusi/modules/screen-kit';

import type { SurfaceNav } from '../../navigation/surface.js';

type KasView =
  | { readonly kind: 'board' }
  | { readonly kind: 'count' }
  | { readonly kind: 'move'; readonly prefill?: CostPrefill | undefined }
  | {
      readonly kind: 'settle';
      readonly count: CashCountRow;
      readonly drawer?: DrawerRow | undefined;
    }
  | { readonly kind: 'receive'; readonly balance: NamedBalance }
  | { readonly kind: 'reduce'; readonly target: MoneyTarget }
  | { readonly kind: 'refund'; readonly target: MoneyTarget }
  | { readonly kind: 'history' }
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
  /** Gaji's runtime; its section shows only for whoever reads pay or keeps kasbon. */
  readonly pay?: PayRuntime | null | undefined;
  /** Whether this person works the drawer; without it the place is Gaji alone. */
  readonly showsDrawer?: boolean | undefined;
  readonly onOpenSyncStatus?: (() => void) | undefined;
  /** Opens Uang keluar filled in elsewhere (a Tanya AI draft), to check and save. */
  readonly open?: PlaceOpen<CostPrefill> | null | undefined;
  /**
   * Another store's Kas, opened from this phone (a store visit): its differences to settle, its
   * records, its payments to check and where its money sits, nothing of a drawer.
   */
  readonly visiting?: boolean | undefined;
  /** The place's lasting banner (another store open). */
  readonly banner?: ReactNode;
  /** Opens the servisan or sale a Riwayat record was for, in its own place. */
  readonly openDocument?: DocumentOpener | undefined;
}

type Section = 'kas' | 'pay' | 'attendance';

export function KasHome({
  runtime,
  now,
  cartsLeft = 0,
  onOpenSell,
  syncChip,
  avatar,
  onRegisterSurfaceNav,
  pay = null,
  showsDrawer = true,
  onOpenSyncStatus,
  open,
  visiting = false,
  banner,
  openDocument,
}: KasHomeProps): React.JSX.Element {
  const paid = pay !== null && opensPay(pay);
  // Absensi, beside Gaji, for owners and Manajer.
  const attends = pay !== null && opensAttendance(pay);
  const [picked, setPicked] = useState<Section>('kas');
  // A section taken away (a grant changed) falls back to one still here.
  const shown: readonly Section[] = [
    ...(showsDrawer ? (['kas'] as const) : []),
    ...(paid ? (['pay'] as const) : []),
    ...(attends ? (['attendance'] as const) : []),
  ];
  const section: Section = shown.includes(picked) ? picked : (shown[0] ?? 'kas');
  const [attendanceBack, setAttendanceBack] = useState<(() => void) | null>(null);
  const attendanceGuard = useRef<DiscardGuard | null>(null);
  const registerAttendanceGuard = useCallback((guard: DiscardGuard | null) => {
    attendanceGuard.current = guard;
  }, []);
  const registerAttendanceBack = useCallback((back: (() => void) | null) => {
    setAttendanceBack(() => back);
  }, []);
  useToastScope(section);
  const [payStep, setPayStep] = useState<PlaceStep | null>(null);
  const payGuard = useRef<DiscardGuard | null>(null);
  const registerPayGuard = useCallback((guard: DiscardGuard | null) => {
    payGuard.current = guard;
  }, []);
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
  usePlaceOpen(open, (prefill) => {
    setPicked('kas');
    setView({ kind: 'move', prefill });
  });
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
    if (section === 'attendance') {
      if (attendanceBack === null) {
        onRegisterSurfaceNav?.(null);
        return;
      }
      onRegisterSurfaceNav?.({
        handleBack: () => {
          const guard = attendanceGuard.current;
          if (guard === null) attendanceBack();
          else guard(attendanceBack);
          return true;
        },
        requestLeave: (proceed) => {
          const guard = attendanceGuard.current;
          if (guard === null) proceed();
          else guard(proceed);
        },
      });
      return () => onRegisterSurfaceNav?.(null);
    }
    if (section === 'pay') {
      if (payStep === null) {
        onRegisterSurfaceNav?.(null);
        return;
      }
      onRegisterSurfaceNav?.({
        handleBack: () => {
          payStep.back();
          return true;
        },
        requestLeave: (proceed) => {
          const guard = payGuard.current;
          if (guard === null) proceed();
          else guard(proceed);
        },
        listBeside: payStep.listBeside,
      });
      return () => onRegisterSurfaceNav?.(null);
    }
    if (view.kind === 'board') {
      onRegisterSurfaceNav?.(null);
      return;
    }
    onRegisterSurfaceNav?.({
      handleBack: () => {
        // Riwayat's filter is a step of its own: back closes it first.
        if (view.kind === 'history' && historyFilter.close !== null) historyFilter.close();
        else leave(() => setView({ kind: view.kind === 'void' ? 'history' : 'board' }));
        return true;
      },
      requestLeave: leave,
    });
    return () => onRegisterSurfaceNav?.(null);
  }, [view, onRegisterSurfaceNav, leave, section, payStep, attendanceBack, historyFilter.close]);

  const sectionLabel: Readonly<Record<Section, string>> = {
    kas: tm('money.kas.title'),
    pay: tpay('pay.place.title'),
    attendance: tpay('pay.attendance.title'),
  };
  const sections =
    shown.length > 1 ? (
      <View style={styles.sections}>
        <SegmentedControl<Section>
          options={shown.map((value) => ({ value, label: sectionLabel[value] }))}
          value={section}
          onChange={setPicked}
          layout="sections"
          testID="kas.sections"
        />
      </View>
    ) : undefined;
  const chrome = useMemo(() => ({ syncChip, avatar }), [syncChip, avatar]);
  const place = useMemo(
    () => ({
      title: showsDrawer ? tm('money.kas.title') : tpay('pay.place.title'),
      sections,
      onOpenSyncStatus: onOpenSyncStatus ?? (() => undefined),
    }),
    [showsDrawer, sections, onOpenSyncStatus],
  );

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
            onCount={() => setView({ kind: 'count' })}
            onMove={() => setView({ kind: 'move' })}
            onSettle={(count, drawer) => setView({ kind: 'settle', count, drawer })}
            onReceive={(balance) => setView({ kind: 'receive', balance })}
            onRefund={(balance) => setView({ kind: 'refund', target: targetOf(balance) })}
            onHistory={() => {
              setHistoryDay(null);
              toHistory();
            }}
            onChecks={() => setView({ kind: 'checks' })}
            onPositions={() => setView({ kind: 'positions' })}
            notice={boardNotice}
            onClearNotice={() => setBoardNotice(null)}
            sections={sections}
          />
        );
      case 'checks':
        return <PaymentChecksStep chrome={stepChrome} now={now} onBack={toBoard} />;
      case 'positions':
        return <KasPositions chrome={stepChrome} now={now} onBack={toBoard} />;
      case 'count':
        return (
          <CountCashStep
            chrome={stepChrome}
            now={now}
            cartsLeft={cartsLeft}
            onOpenSell={onOpenSell}
            onRegisterDiscardGuard={registerGuard}
            onDone={toBoard}
            onCancel={toBoard}
          />
        );
      case 'move':
        return (
          <MoveCashStep
            chrome={stepChrome}
            prefill={view.prefill}
            onRegisterDiscardGuard={registerGuard}
            onDone={toBoard}
            onCancel={toBoard}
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
            onDone={toBoard}
            onAsked={askedFromBoard}
            onCancel={toBoard}
          />
        );
      case 'history':
        return (
          <KasHistory
            chrome={stepChrome}
            now={now}
            day={historyDay}
            onDay={setHistoryDay}
            onBack={toBoard}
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

  return (
    <MoneyRuntimeProvider runtime={runtime}>
      {showsDrawer ? (
        <View style={section === 'kas' ? styles.fill : styles.hidden}>{screen}</View>
      ) : null}
      {paid && pay !== null ? (
        <PayRuntimeProvider runtime={pay}>
          <View style={section === 'pay' ? styles.fill : styles.hidden}>
            <PaySurface
              chrome={chrome}
              place={place}
              now={now}
              onRegisterPlaceStep={setPayStep}
              onRegisterDiscardGuard={registerPayGuard}
            />
          </View>
        </PayRuntimeProvider>
      ) : null}
      {attends && pay !== null ? (
        <PayRuntimeProvider runtime={pay}>
          <View style={section === 'attendance' ? styles.fill : styles.hidden}>
            <AttendanceSurface
              chrome={chrome}
              place={place}
              now={now}
              onRegisterBack={registerAttendanceBack}
              onRegisterDiscardGuard={registerAttendanceGuard}
            />
          </View>
        </PayRuntimeProvider>
      ) : null}
    </MoneyRuntimeProvider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
  sections: { marginBottom: space.md },
});
