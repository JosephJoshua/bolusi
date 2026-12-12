// "Retur barang" on a sale in Riwayat, the same on the phone and the PC: pick how many of each item
// came back and whether it is damaged, say why, and see what goes back to the customer. An owner,
// or a Manajer within their refund limit and the return days, takes them at once; the counter asks
// with "Minta persetujuan" and the approval takes them. The server judges both the same way
// (rules.ts, `saleReturnedRule`). What was paid for them then waits to be given back, as after a
// cancel (sale-cancel.tsx).
import { useEffect, useRef, useState } from 'react';

import { formatMoney } from '@bolusi/i18n';

import { useWithdrawRequest } from '../approvals/decide.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { MONEY_PERMISSION, SYSTEM_ACCOUNT } from '../money/constants.js';
import { accountLabel } from '../money/kas.js';
import type { DocumentMoney, DrawerRow, PaymentAccountRow } from '../money/queries.js';
import { useMoneyQuery, useMoneyRuntime } from '../money/runtime.js';
import { asksApproval } from '../repair/flows.js';
import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';
import {
  MAX_DISCOUNT_REASON,
  RETURN_DAYS,
  SALES_APPROVAL_KIND,
  SALES_DOCUMENT_KIND,
  SALES_PERMISSION,
} from './constants.js';
import type { SaleReturnRow, SaleRow } from './queries.js';
import { paketsBroken, returnAmount, returnSplit, withinReturnDays } from './returns.js';
import { tsales } from './i18n.js';
import { useSalesQuery, useSalesRuntime } from './runtime.js';
import { giveBackOf } from './sale-cancel.js';

/**
 * Where a return stands for this person: nothing left or not theirs; theirs to take; to ask; asked
 * and waiting; turned down.
 */
export type SaleReturnStatus = 'unavailable' | 'own' | 'ask' | 'waiting' | 'rejected';

/** One item of the sale as the return picks it. */
export interface ReturnPickLine {
  readonly itemId: string;
  readonly name: string;
  readonly sold: number;
  readonly returnedBefore: number;
  /** Pieces that can still come back. */
  readonly left: number;
  readonly qty: number;
  readonly damaged: boolean;
  /** Jasa: nothing comes back to stock or Rusak, only its share of the sale. */
  readonly service: boolean;
}

export interface SaleReturn {
  readonly status: SaleReturnStatus;
  readonly lines: readonly ReturnPickLine[];
  readonly setQty: (itemId: string, qty: number) => void;
  readonly setDamaged: (itemId: string, damaged: boolean) => void;
  /** What these pieces take off the sale. */
  readonly amount: number;
  /**
   * How the amount reads at the foot of the form: the whole when it all goes back, else its worth,
   * what only lowers the bon and what goes back to the customer.
   */
  readonly totals: readonly ReturnTotal[];
  /** A paket these pieces leave no longer whole: its saving stops, so the refund is smaller. */
  readonly paketNote: string | null;
  /** Past the return days: only an owner takes it, so a Manajer asks too. */
  readonly late: boolean;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  /** Some pieces and a reason. */
  readonly ready: boolean;
  readonly runner: ActionRunner;
  /**
   * Takes the pieces back (own) or asks for it (ask, rejected); `onDone` after a return, and once
   * an ask sent from here is approved.
   */
  readonly run: (onDone?: () => void) => void;
  readonly note: string | null;
  /** The returns already taken off the sale, oldest first. */
  readonly done: readonly SaleReturnRow[];
  /** Taking back this person's waiting ask: its confirm, and what it says. */
  readonly withdraw: ReturnType<typeof useWithdrawRequest>;
  /** Asks to take back the waiting ask; undefined when there is none of this person's. */
  readonly askWithdraw: (() => void) | undefined;
  /**
   * How what goes back to the customer goes: each way it was paid, given back with the return
   * (`now`), or by an owner from Kas (QRIS, EDC, transfer). Empty while nothing goes back.
   */
  readonly backBy: readonly ReturnBackLine[];
  /** What the confirm says before an own return takes the pieces and gives the money; else null. */
  readonly confirming: {
    readonly title: string;
    readonly message: string;
    readonly confirmLabel: string;
  } | null;
  readonly confirm: () => void;
  readonly keep: () => void;
}

/** One way a return's money goes back. */
export interface ReturnBackLine {
  readonly key: string;
  readonly label: string;
  readonly amount: number;
  /** Given back with the return; false for an owner to give back from Kas. */
  readonly now: boolean;
}

/** One line of a return's money at the foot of its form. */
export interface ReturnTotal {
  readonly key: 'amount' | 'worth' | 'reduces' | 'refunds';
  readonly label: string;
  readonly amount: number;
}

/** A return's amount as its form shows it: split when part of it only lowers the bon. */
export function returnTotals(amount: number, owed: number): readonly ReturnTotal[] {
  const { reduces, refunds } = returnSplit(amount, owed);
  if (reduces === 0) return [{ key: 'amount', label: tsales('sales.return.amount'), amount }];
  return [
    { key: 'worth', label: tsales('sales.return.worth'), amount },
    // Shown as taken off, so the lines read as a sum down to what goes back.
    { key: 'reduces', label: tsales('sales.return.reducesBon'), amount: -reduces },
    ...(refunds > 0
      ? [{ key: 'refunds' as const, label: tsales('sales.return.amount'), amount: refunds }]
      : []),
  ];
}

/** The return's button: what it does, and the money it gives back with it. */
export function returnActionLabel(
  sale: Pick<SaleReturn, 'status' | 'backBy'>,
  /** False where the amount stands beside the button already (the PC footer). */
  withAmount = true,
): string {
  if (sale.status !== 'own') return tsales('sales.return.ask');
  const now = sale.backBy.filter((line) => line.now).reduce((sum, line) => sum + line.amount, 0);
  if (now === 0) return tsales('sales.return.action');
  return withAmount
    ? tsales('sales.return.actionMoney', { amount: formatMoney(now) })
    : tsales('sales.return.actionGive');
}

/** What an own return says before it takes the pieces back and gives the money. */
export function returnConfirm(
  pieces: number,
  backBy: readonly ReturnBackLine[],
  reducesBon: number,
): { readonly title: string; readonly message: string; readonly confirmLabel: string } {
  const now = backBy.filter((line) => line.now);
  const later = backBy.filter((line) => !line.now);
  const refunds = backBy.reduce((sum, line) => sum + line.amount, 0);
  return {
    title:
      refunds > 0
        ? tsales('sales.return.confirmTitleMoney', { count: pieces, amount: formatMoney(refunds) })
        : tsales('sales.return.confirmTitle', { count: pieces }),
    message: [
      ...now.map((line) =>
        tsales(
          line.key === SYSTEM_ACCOUNT.customerDeposits
            ? 'sales.return.confirmDeposit'
            : 'sales.return.confirmNow',
          { amount: formatMoney(line.amount) },
        ),
      ),
      ...later.map((line) =>
        tsales('sales.return.confirmLater', { amount: formatMoney(line.amount) }),
      ),
      ...(reducesBon > 0
        ? [tsales('sales.return.confirmBon', { amount: formatMoney(reducesBon) })]
        : []),
    ].join(' '),
    confirmLabel: tsales(now.length > 0 ? 'sales.return.actionGive' : 'sales.return.confirm'),
  };
}

/** The pieces and reason an ask named, as its stored input holds them. */
function askedPicks(input: Readonly<Record<string, unknown>>): {
  picks: Map<string, { qty: number; damaged: boolean }>;
  reason: string;
} {
  const picks = new Map<string, { qty: number; damaged: boolean }>();
  const lines = Array.isArray(input['lines']) ? (input['lines'] as unknown[]) : [];
  for (const line of lines) {
    if (typeof line !== 'object' || line === null) continue;
    const { itemId, qty, damaged } = line as Record<string, unknown>;
    if (typeof itemId !== 'string' || typeof qty !== 'number') continue;
    picks.set(itemId, { qty, damaged: damaged === true });
  }
  return { picks, reason: typeof input['reason'] === 'string' ? input['reason'] : '' };
}

/** Who took a return, and who asked for it when an approver took it: the same on every screen. */
export function returnByLine(row: Pick<SaleReturnRow, 'byName' | 'askedByName'>): string {
  if (row.byName === null) return tsales('sales.return.byLineUnknown');
  if (row.askedByName === null) return tsales('sales.return.byLine', { name: row.byName });
  return tsales('sales.return.byAsked', { asker: row.askedByName, name: row.byName });
}

/** One picked line in words ("2 × Tempered glass, rusak"), as an ask that waits shows it. */
export function pickedLine(line: Pick<ReturnPickLine, 'qty' | 'name' | 'damaged'>): string {
  return tsales(line.damaged ? 'sales.return.lineDamaged' : 'sales.return.line', {
    qty: line.qty,
    name: line.name,
  });
}

export function saleReturnStatus(
  sale: Pick<SaleRow, 'settled' | 'cancelled' | 'lines'>,
  amount: number,
  own: {
    readonly holds: boolean;
    readonly limit: number | null;
    readonly sells: boolean;
    readonly late: boolean;
    readonly lateAllowed: boolean;
  },
  request: Pick<ApprovalRow, 'status'> | null,
): SaleReturnStatus {
  if (sale.cancelled !== null || !sale.settled) return 'unavailable';
  if (sale.lines.every((line) => line.returned >= line.qty)) return 'unavailable';
  if (!own.holds && !own.sells) return 'unavailable';
  if (request?.status === 'waiting') return 'waiting';
  if (own.holds && (!own.late || own.lateAllowed) && !asksApproval(own.holds, own.limit, amount)) {
    return 'own';
  }
  if (request?.status === 'rejected') return 'rejected';
  return 'ask';
}

export function useSaleReturn(saleId: string, now: number): SaleReturn {
  const sales = useSalesRuntime();
  const money = useMoneyRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState<ReadonlyMap<string, { qty: number; damaged: boolean }>>(
    new Map(),
  );
  const holds = money.hasPermission(MONEY_PERMISSION.refund);
  const limit = holds ? money.limitOf(MONEY_PERMISSION.refund) : null;
  const sells = sales.hasPermission(SALES_PERMISSION.sell);
  const lateAllowed = sales.hasPermission(SALES_PERMISSION.returnLate);
  const read = useSalesQuery(
    async (rt) => (await rt.query('sale', { saleId })).rows[0] ?? null,
    `saleToReturn:${saleId}`,
  );
  const sale: SaleRow | null = read.status === 'ready' ? read.data : null;
  const roundingRead = useSalesQuery(
    async (rt) => (await rt.query('cashRounding', {})).rows[0]?.step ?? 0,
    'cashRounding',
  );
  const step = roundingRead.status === 'ready' ? roundingRead.data : 0;
  // How the sale was paid: a return lowers what is still owed on its bon first, and only the rest
  // goes back to the customer, each way it came in, so the counter never hands back money that was
  // never paid, nor through a way it did not come.
  const returnsDone = sale?.returns.length ?? 0;
  const paidRead = useMoneyQuery(
    async (rt) => {
      if (saleId === '') return null;
      const [document, drawers, accounts] = await Promise.all([
        rt.query('documentMoney', { kind: SALES_DOCUMENT_KIND, id: saleId }),
        rt.query('drawers', { includeInactive: true }),
        rt.query('paymentAccounts', { includeInactive: true }),
      ]);
      const money = (document.rows[0] as DocumentMoney | undefined) ?? null;
      return money === null
        ? null
        : {
            money,
            drawers: drawers.rows as readonly DrawerRow[],
            accounts: accounts.rows as readonly PaymentAccountRow[],
          };
    },
    `saleReturnPaid:${saleId}:${String(returnsDone)}`,
  );
  const paid = paidRead.status === 'ready' ? paidRead.data : null;
  const owed = Math.max(0, paid?.money.balance ?? 0);
  const [confirmingRun, setConfirmingRun] = useState<(() => void) | null>(null);
  const requests = useMoneyQuery(
    async (rt): Promise<readonly ApprovalRow[]> =>
      saleId === ''
        ? []
        : (await rt.approvals.query('approvalRequests', { targetId: saleId })).rows,
    `saleReturnAsks:${saleId}`,
  );
  const loaded = requests.status === 'ready';
  // Newest first: the latest ask stands for this person, until it is approved.
  const asks = (loaded ? requests.data : []).filter(
    (row) => row.mine && row.kind === SALES_APPROVAL_KIND.return,
  );
  const latest = asks[0] ?? null;
  const request = latest?.status === 'approved' ? null : latest;
  // Once the ask this screen sent is approved, the pieces are back: the form starts over and the
  // step that asked closes, as after taking them at once.
  const watched = useRef<string | null>(null);
  const afterAsk = useRef<(() => void) | undefined>(undefined);
  const waitingId = request?.status === 'waiting' ? request.id : null;
  const watchedStatus = asks.find((row) => row.id === watched.current)?.status ?? null;
  useEffect(() => {
    if (waitingId !== null) {
      watched.current = waitingId;
      return;
    }
    if (!loaded || watched.current === null || watchedStatus === 'waiting') return;
    const watchedRef = watched.current;
    watched.current = null;
    const done = afterAsk.current;
    afterAsk.current = undefined;
    if (watchedStatus !== 'approved') {
      // Turned down or taken back: the form starts from what was asked, to change and ask again.
      const was = asks.find((row) => row.id === watchedRef);
      if (was !== undefined) {
        const again = askedPicks(was.input);
        setPicked(again.picks);
        setReason(again.reason);
      }
      return;
    }
    setPicked(new Map());
    setReason('');
    done?.();
  }, [loaded, waitingId, watchedStatus]);
  // While an ask waits, the form shows what it asked for, not a fresh pick.
  const asked = request?.status === 'waiting' ? askedPicks(request.input) : null;
  const shownPicks = asked?.picks ?? picked;
  const withdraw = useWithdrawRequest(money.approvals, SALES_APPROVAL_KIND.return);
  const lines: ReturnPickLine[] = (sale?.lines ?? []).map((line) => {
    const pick = shownPicks.get(line.itemId);
    const left = Math.max(0, line.qty - line.returned);
    return {
      itemId: line.itemId,
      name: line.name,
      sold: line.qty,
      returnedBefore: line.returned,
      left,
      qty: Math.min(pick?.qty ?? 0, left),
      damaged: !line.service && (pick?.damaged ?? false),
      service: line.service,
    };
  });
  const chosen = lines
    .filter((line) => line.qty > 0)
    .map((line) => ({ itemId: line.itemId, qty: line.qty, damaged: line.damaged }));
  const amount =
    sale === null
      ? 0
      : returnAmount(
          sale,
          new Map(sale.lines.map((line) => [line.itemId, line.returned])),
          chosen,
          step,
          sale.returnedAmount,
        );
  const broken =
    sale === null
      ? { names: [], saving: 0 }
      : paketsBroken(sale, new Map(sale.lines.map((line) => [line.itemId, line.returned])), chosen);
  // What this return gives back, by way: the sale as it stands, with this return taken off
  // (giveBackOf); money already waiting from an earlier return is not counted again.
  const plan =
    paid === null || amount <= 0
      ? null
      : giveBackOf(
          { balance: owed - amount, entries: paid.money.entries },
          new Set(paid.drawers.map((row) => row.ref)),
          new Set(paid.drawers.filter((row) => row.usable).map((row) => row.ref)),
        );
  const backBy: ReturnBackLine[] =
    plan === null || paid === null
      ? []
      : [
          ...plan.cash.map((line) => ({
            key: line.account,
            label:
              line.account === SYSTEM_ACCOUNT.customerDeposits
                ? tsales('sales.return.backDeposit')
                : accountLabel(line.account, paid.accounts, paid.drawers),
            amount: line.amount,
            now: true,
          })),
          ...(plan.other > 0
            ? [
                {
                  key: 'other',
                  label: tsales('sales.return.backOther'),
                  amount: plan.other,
                  now: false,
                },
              ]
            : []),
        ];
  const late = sale !== null && !withinReturnDays(sale.soldAt, now, RETURN_DAYS);
  const status =
    sale === null
      ? 'unavailable'
      : saleReturnStatus(sale, amount, { holds, limit, sells, late, lateAllowed }, request);
  const ready = chosen.length > 0 && reason.trim() !== '';
  const set = (itemId: string, change: Partial<{ qty: number; damaged: boolean }>) =>
    setPicked((current) => {
      const next = new Map(current);
      const was = next.get(itemId) ?? { qty: 0, damaged: false };
      next.set(itemId, { ...was, ...change });
      return next;
    });
  return {
    status,
    lines,
    setQty: (itemId, qty) => set(itemId, { qty: Math.max(0, Math.floor(qty)) }),
    setDamaged: (itemId, damaged) => set(itemId, { damaged }),
    amount,
    totals: returnTotals(amount, owed),
    paketNote:
      broken.saving === 0
        ? null
        : tsales('sales.return.paketBroken', {
            name: broken.names.join(', '),
            amount: formatMoney(broken.saving),
          }),
    late,
    reason: asked?.reason ?? reason,
    setReason: (next) => setReason(next.slice(0, MAX_DISCOUNT_REASON)),
    ready,
    runner,
    note: status === 'rejected' ? (request?.note ?? null) : null,
    done: sale?.returns ?? [],
    withdraw,
    askWithdraw:
      asked === null || request === null || !request.mine || withdraw.runner.busy
        ? undefined
        : () => withdraw.ask({ id: request.id, status: 'waiting', amount: request.amount }),
    backBy,
    confirming:
      confirmingRun === null
        ? null
        : returnConfirm(
            chosen.reduce((sum, line) => sum + line.qty, 0),
            backBy,
            returnSplit(amount, owed).reduces,
          ),
    confirm: () => {
      const go = confirmingRun;
      setConfirmingRun(null);
      go?.();
    },
    keep: () => setConfirmingRun(null),
    run: (onDone) => {
      if (sale === null || !ready) return;
      const input = { saleId: sale.id, reason: reason.trim(), lines: chosen };
      if (status === 'own') {
        // Pieces back and money out: said before it is done, then the money given back with it.
        const giving = backBy.filter((line) => line.now);
        const document = { kind: SALES_DOCUMENT_KIND, id: sale.id, label: sale.saleNumber };
        setConfirmingRun(() => () => {
          void runner.run(async () => {
            await sales.run('returnSale', input);
            setPicked(new Map());
            setReason('');
            for (const line of giving) {
              await money.run('refund', {
                document,
                account: line.key,
                amount: line.amount,
                reason: tsales('sales.return.refundReason'),
                reference: null,
              });
            }
            onDone?.();
          });
        });
      } else if (status === 'ask' || status === 'rejected') {
        afterAsk.current = onDone;
        void runner.run(() =>
          money.approvals.run('requestApproval', {
            kind: SALES_APPROVAL_KIND.return,
            input,
            reason: input.reason,
          }),
        );
      }
    },
  };
}
