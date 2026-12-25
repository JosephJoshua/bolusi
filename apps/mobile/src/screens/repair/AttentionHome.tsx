/**
 * AttentionHome — Perlu dicek at the shell's first tab, for whoever may answer requests. Each row
 * opens where the work is done: a request on its servisan's answer, phones not collected on the
 * board's queue, stock below zero, orders partly in, transfers to settle and an opname to approve
 * under Barang, a delivery that came in over its order on that order, refused changes in Sync
 * Status. The shell takes the person there, and back brings them here again. A request with no
 * servisan (a kasbon, a cash-out) is answered here.
 */
import type { ItemsOpenTarget } from '../inventory/ItemsHome.js';
import type { RepairOpenTarget } from './RepairHome.js';
import { ApprovalStep } from '@bolusi/modules/approvals/screens';
import { recordsCosts, type CostPrefill, type MoneyEntryRow } from '@bolusi/modules/money';
import { useDoneNote } from '@bolusi/modules/screen-kit';
import { ShellTabsProvider } from '@bolusi/ui';
import {
  answersInPlace,
  AttentionList,
  attentionTime,
  describeAttentionRequest,
  readAttention,
  RepairRuntimeProvider,
  type AttentionCount,
  type AttentionRequest,
  type HeldWorkPort,
  type StoreSetup,
  type WaitingBrowsersPort,
  type RepairRuntime,
  type ReportSpot,
} from '@bolusi/modules/repair/screens';
import { useEffect, useState, type ReactNode } from 'react';

/** Where a row of Perlu dicek leads. */
export type AttentionTarget =
  | { readonly place: 'repair'; readonly open: RepairOpenTarget }
  | { readonly place: 'items'; readonly open: ItemsOpenTarget }
  /**
   * Kas; with `cost`, its store-cost form filled in for a month of a monthly cost; with `entry`, that
   * record, to cancel it.
   */
  | {
      readonly place: 'kas';
      readonly cost?: CostPrefill | undefined;
      readonly entry?: MoneyEntryRow | undefined;
    }
  | { readonly place: 'sell' }
  /** Someone's pay, in Gaji under Tim. */
  | { readonly place: 'pay'; readonly userId: string }
  | { readonly place: 'customer'; readonly customerId: string }
  /** Laporan, on this report. */
  | { readonly place: 'reports'; readonly report: ReportSpot }
  | { readonly place: 'syncStatus' };

const LIST_TARGET: Readonly<Record<AttentionCount, AttentionTarget>> = {
  missing: { place: 'repair', open: { kind: 'board', view: 'missing' } },
  outside: { place: 'repair', open: { kind: 'board', view: 'outside' } },
  uncollected: { place: 'repair', open: { kind: 'board', view: 'uncollected' } },
  belowZero: { place: 'items', open: { section: 'stock', stock: 'belowZero' } },
  ordersOverdue: { place: 'items', open: { section: 'orders', orders: 'open' } },
  partlyReceived: { place: 'items', open: { section: 'orders', orders: 'open' } },
  transfersOver: { place: 'items', open: { section: 'transfers' } },
  transfersLate: { place: 'items', open: { section: 'transfers' } },
  opnameWaiting: { place: 'items', open: { section: 'opname', show: 'waiting' } },
  opnameUnapplied: { place: 'items', open: { section: 'opname', show: 'unapplied' } },
  // Jual lists them, to save each as its sale.
  lostCarts: { place: 'sell' },
  // Kas shows the count and settles it.
  kasDifference: { place: 'kas' },
  kasOpening: { place: 'kas' },
  refused: { place: 'syncStatus' },
};

export interface AttentionHomeProps {
  readonly runtime: RepairRuntime;
  readonly now: () => number;
  readonly refused: number;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  readonly onOpen: (target: AttentionTarget) => void;
  readonly onOpenSyncStatus: () => void;
  /**
   * A request to open as its row would (a tapped notification). Taken once Perlu dicek has read it:
   * one no longer waiting for this person leaves the list showing.
   */
  readonly openRequestId?: string | undefined;
  readonly onOpenedRequest?: () => void;
  /**
   * Another store's Perlu dicek, opened from this phone (a store visit): every request is answered
   * here, its owner decisions open where they are made, and the rest, which needs hands at the
   * store, only counts.
   */
  readonly visiting?: boolean | undefined;
  /** This person runs Gaji here, so a flag on someone's pay opens it. */
  readonly opensPay?: boolean | undefined;
  /** The place's lasting banner (another store open). */
  readonly banner?: ReactNode;
  /** Work of staff who have since left, for an owner (online; absent for everyone else). */
  readonly heldWork?: HeldWorkPort | undefined;
  /** Browsers waiting for this owner's approval, opened on Perangkat (online; absent for others). */
  readonly browsers?: WaitingBrowsersPort | undefined;
  /** What the store still lacks before its first day, for an owner. */
  readonly setup?: StoreSetup | undefined;
  /** Beranda's name and sections, where Perlu dicek is Beranda's first section. */
  readonly place?: { readonly title: string; readonly sections: ReactNode } | undefined;
  /** Laporan opens on this phone for this person. */
  readonly opensReports?: boolean | undefined;
}

export function AttentionHome({
  runtime,
  now,
  refused,
  syncChip,
  avatar,
  onOpen,
  onOpenSyncStatus,
  openRequestId,
  onOpenedRequest,
  visiting = false,
  opensPay,
  banner,
  heldWork,
  browsers,
  setup,
  place,
  opensReports = false,
}: AttentionHomeProps): React.JSX.Element {
  const [deciding, setDeciding] = useState<AttentionRequest | null>(null);
  const done = useDoneNote();
  const openRequest = (item: AttentionRequest): void => {
    const { request } = item;
    if (visiting || answersInPlace(request)) {
      setDeciding(item);
      return;
    }
    onOpen({
      place: 'repair',
      open: { kind: 'request', ticketId: request.targetId, requestId: request.id },
    });
  };
  useEffect(() => {
    if (openRequestId === undefined) return;
    let live = true;
    void readAttention(runtime, now()).then(
      (attention) => {
        if (!live) return;
        onOpenedRequest?.();
        const item = attention.requests.find((one) => one.request.id === openRequestId);
        if (item !== undefined) openRequest(item);
      },
      () => {
        if (live) onOpenedRequest?.();
      },
    );
    return () => {
      live = false;
    };
    // Once per request asked to open; the runtime and handlers of that moment open it.
  }, [openRequestId]);
  if (deciding !== null) {
    return (
      // A step with a back arrow owns the bottom: the place tabs make way as in every other flow.
      <ShellTabsProvider tabs={null}>
        <ApprovalStep
          chrome={{ syncChip, avatar: null, banner }}
          port={runtime.approvals}
          request={deciding.request}
          description={describeAttentionRequest(deciding, { namesTicket: visiting })}
          now={now()}
          askedAt={attentionTime(deciding.request.requestedAt, now())}
          onDone={(notice) => {
            done.say(notice);
            setDeciding(null);
          }}
          onCancel={() => setDeciding(null)}
        />
      </ShellTabsProvider>
    );
  }
  return (
    <RepairRuntimeProvider runtime={runtime}>
      <AttentionList
        chrome={{ syncChip, avatar, banner }}
        now={now}
        refused={visiting ? 0 : refused}
        onOpenRequest={openRequest}
        onOpenTicket={
          visiting
            ? undefined
            : (ticketId) => onOpen({ place: 'repair', open: { kind: 'ticket', ticketId } })
        }
        onOpenList={(list) => onOpen(LIST_TARGET[list])}
        visiting={visiting}
        onOpenOrder={
          visiting
            ? undefined
            : (orderId) =>
                onOpen({ place: 'items', open: { section: 'orders', orders: 'done', orderId } })
        }
        onOpenPay={
          visiting || opensPay !== true ? undefined : (userId) => onOpen({ place: 'pay', userId })
        }
        onOpenEntry={visiting ? undefined : (entry) => onOpen({ place: 'kas', entry })}
        onOpenReport={
          visiting || !opensReports ? undefined : (report) => onOpen({ place: 'reports', report })
        }
        onOpenCustomer={
          visiting ? undefined : (customerId) => onOpen({ place: 'customer', customerId })
        }
        onRecordCost={
          visiting || !recordsCosts(runtime.money)
            ? undefined
            : (cost) => onOpen({ place: 'kas', cost })
        }
        onOpenReturns={
          visiting
            ? undefined
            : (returnId) =>
                onOpen({ place: 'items', open: { section: 'orders', orders: 'returns', returnId } })
        }
        onOpenSyncStatus={onOpenSyncStatus}
        heldWork={heldWork}
        browsers={visiting ? undefined : browsers}
        setup={visiting ? undefined : setup}
        place={place}
      />
    </RepairRuntimeProvider>
  );
}
