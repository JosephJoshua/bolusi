// "Batalkan penjualan" on a sale in Riwayat, the same on the phone and the PC. An owner, or a
// Manajer within their refund limit, takes the sale back at once; the counter (or a Manajer past
// the limit) asks with "Minta persetujuan" and the approval cancels it. The server judges both the
// same way and refuses once the drawer is counted (rules.ts, `saleCancelledRule`). Once cancelled,
// what was paid waits to be given back: cash from the drawer here, the rest by an owner from Kas.
import { useWithdrawRequest } from '../approvals/decide.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { answerableAsk, standingAsk } from '../approvals/standing.js';
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { MONEY_PERMISSION, SYSTEM_ACCOUNT } from '../money/constants.js';
import { useDrawerHere, type DrawerHere } from '../money/drawers.js';
import { accountLabel, swapAsCash } from '../money/kas.js';
import { overpaidByAccount, paidAtSale } from '../money/rules.js';
import type { DocumentMoney, DrawerRow, PaymentAccountRow } from '../money/queries.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyRuntime } from '../money/runtime.js';
import { asksApproval } from '../repair/flows.js';
import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';
import {
  MAX_DISCOUNT_REASON,
  SALES_APPROVAL_KIND,
  SALES_DOCUMENT_KIND,
  SALES_PERMISSION,
} from './constants.js';
import { saleItemsLine } from './history.js';
import { tsales } from './i18n.js';
import type { SaleRow } from './queries.js';
import { useSalesQuery, useSalesRuntime } from './runtime.js';
import { saleAllows, saleStage } from './machine.js';

/**
 * Where taking a sale back stands for this person: not theirs to do or ask; theirs to do; to ask;
 * asked and waiting; turned down; or done.
 */
/** `answerFirst`: it would be asked, but another's ask for it waits for this person's answer. */
export type SaleCancelStatus =
  'unavailable' | 'own' | 'ask' | 'waiting' | 'rejected' | 'cancelled' | 'answerFirst';

/** What a cancelled sale still owes the customer back, by where it was paid. */
export interface SaleGiveBack {
  /**
   * What this person may give back now: cash drawer by drawer, and what a deposit paid back onto
   * it (`customer_deposits`).
   */
  readonly cash: readonly { readonly account: string; readonly amount: number }[];
  readonly cashTotal: number;
  /** Paid by QRIS, EDC or transfer: an owner gives it back from Kas. */
  readonly other: number;
}

export interface SaleCancel {
  readonly status: SaleCancelStatus;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  /** A reason was typed, beyond what the form started from. */
  readonly dirty: boolean;
  /** Back to what the form started from. */
  readonly clear: () => void;
  readonly runner: ActionRunner;
  /**
   * Cancels the sale (own) or asks for it (ask, rejected). Once either went through, calls `onDone`,
   * so the step closes back to the sale, which shows it cancelled or waiting.
   */
  readonly run: (onDone?: () => void) => void;
  /** The approver's note on a request turned down. */
  readonly note: string | null;
  /** When, by whom and why the sale was cancelled; null while it stands. */
  readonly cancelled: SaleRow['cancelled'];
  /** What is still billed: the total less what came back and what an owner took off. */
  readonly left: number;
  /** Null until cancelled, and once nothing is left to give back. */
  readonly giveBack: SaleGiveBack | null;
  /** Before it is cancelled: how its money would go back, by way (a bon owed is lowered first). */
  readonly backBy: readonly ReturnBackLine[];
  /** Hands the cash back from its drawers. */
  readonly giveCashBack: () => void;
  /** What the step says it does: at once for one's own, once approved for an ask. */
  readonly hint: string;
  /** The sale it takes back, said first: its number, then what was sold. Null until read. */
  readonly what: string | null;
  /** Taking back this person's waiting ask: its confirm, and what it says. */
  readonly withdraw: ReturnType<typeof useWithdrawRequest>;
  /** Takes back this person's waiting ask; undefined while none of theirs waits. */
  readonly askWithdraw: (() => void) | undefined;
}

export function saleCancelStatus(
  sale: Pick<SaleRow, 'left' | 'settled' | 'cancelled' | 'lines'>,
  own: { readonly holds: boolean; readonly limit: number | null; readonly sells: boolean },
  request: Pick<ApprovalRow, 'status'> | null,
  /**
   * What the cancel counts against the refund limit, with what was already taken off and given
   * back on the sale (approvalBasis `counted`); absent, only what it gives back.
   */
  counted?: number,
  /** Another's cancel ask waits that this person may answer (approvals/standing.ts). */
  answerable = false,
): SaleCancelStatus {
  const stage = saleStage({ settled: sale.settled, cancelled: sale.cancelled !== null });
  if (stage === 'cancelled') return 'cancelled';
  if (!saleAllows(stage, 'cancel')) return 'unavailable';
  // Every piece already came back by returns: nothing is left to cancel.
  if (sale.lines.every((line) => line.returned >= line.qty)) return 'unavailable';
  // What its returns or an owner already took off is not taken again.
  const weighed = counted ?? sale.left;
  if (own.holds && !asksApproval(own.holds, own.limit, weighed)) {
    return 'own';
  }
  if (!own.holds && !own.sells) return 'unavailable';
  if (request?.status === 'waiting') return 'waiting';
  if (answerable) return 'answerFirst';
  if (request?.status === 'rejected') return 'rejected';
  return 'ask';
}

/** Per account, what came in on the document less what went back. */
function paidThrough(money: Pick<DocumentMoney, 'entries'>): Map<string, number> {
  const net = new Map<string, number>();
  for (const entry of money.entries) {
    if (entry.account === null || entry.voidedAt !== null) continue;
    if (entry.account === SYSTEM_ACCOUNT.salesRevenue) continue;
    const sign = entry.kind === 'payment_received' ? 1 : entry.kind === 'refund_paid' ? -1 : 0;
    if (sign === 0) continue;
    net.set(entry.account, (net.get(entry.account) ?? 0) + sign * entry.amount);
  }
  return net;
}

/** Per account, what someone without the refund permission may give back through it. */
function counterShare({
  charged,
  reduced,
  entries,
}: Pick<DocumentMoney, 'charged' | 'reduced' | 'entries'>): Map<string, number> {
  return overpaidByAccount(
    entries.map((entry) => ({ ...entry, voidedBy: entry.voidedAt === null ? null : '' })),
    charged - reduced,
    paidAtSale(entries),
  );
}

/**
 * What the sale owes back, by account: cash first, since staff can hand it over at the counter, then
 * the rest in the order it was paid. Never more through one than came in through it.
 */
export function giveBackOf(
  money: Pick<DocumentMoney, 'balance' | 'charged' | 'reduced' | 'entries'>,
  drawers: ReadonlySet<string>,
  usable: ReadonlySet<string>,
  /**
   * The drawer here, for someone who may refund: what goods brought back by a swap paid goes back
   * as cash from it. Null for anyone else: an owner gives it back, and each account only what the
   * rules let the counter give through it (money/rules.ts `overpaidByAccount`).
   */
  drawer: string | null = null,
): SaleGiveBack | null {
  if (money.balance >= 0) return null;
  const owed = drawer === null ? counterShare(money) : swapAsCash(paidThrough(money), drawer);
  const here = (account: string): boolean => drawers.has(account) && usable.has(account);
  const inOrder = [
    ...[...owed].filter(([account]) => here(account)),
    ...[...owed].filter(([account]) => !here(account)),
  ];
  let left = -money.balance;
  const cash: { account: string; amount: number }[] = [];
  let other = 0;
  for (const [account, amount] of inOrder) {
    const take = Math.min(left, Math.max(0, amount));
    if (take === 0) continue;
    left -= take;
    // Cash from a drawer this person uses, or back onto the customer's deposit, is given back now.
    if (here(account) || account === SYSTEM_ACCOUNT.customerDeposits)
      cash.push({ account, amount: take });
    else other += take;
  }
  const cashTotal = cash.reduce((sum, line) => sum + line.amount, 0);
  return cashTotal + other === 0 ? null : { cash, cashTotal, other };
}

export function useSaleCancel(saleId: string): SaleCancel {
  const sales = useSalesRuntime();
  const money = useMoneyRuntime();
  const drawer = useDrawerHere();
  const runner = useActionRunner();
  const [reason, setReasonState] = useReason();
  // What it opened with: the reason of an ask taken back or turned down, else nothing.
  const [start, setStart] = useState('');
  const holds = money.hasPermission(MONEY_PERMISSION.refund);
  const limit = holds ? (money.roomOf(MONEY_PERMISSION.refund, saleId)?.amount ?? null) : null;
  const sells = sales.hasPermission(SALES_PERMISSION.sell);
  const read = useSalesQuery(
    async (rt) => (await rt.query('sale', { saleId })).rows[0] ?? null,
    `saleToCancel:${saleId}`,
  );
  const sale: SaleRow | null = read.status === 'ready' ? read.data : null;
  const requests = useMoneyQuery(
    async (rt): Promise<readonly ApprovalRow[]> =>
      saleId === ''
        ? []
        : (await rt.approvals.query('approvalRequests', { targetId: saleId })).rows,
    `saleCancelAsks:${saleId}`,
  );
  const asks = requests.status === 'ready' ? requests.data : [];
  const request = standingAsk(asks, SALES_APPROVAL_KIND.cancel, money.roomOf);
  const cancelled = sale?.cancelled ?? null;
  // Money waits to be given back once the sale is cancelled or anything on it came back.
  const takenBack = cancelled !== null || (sale?.returns.length ?? 0) > 0;
  const owed = useMoneyQuery(
    async (rt) => {
      if (saleId === '' || !takenBack) return null;
      const [document, drawers] = await Promise.all([
        rt.query('documentMoney', { kind: SALES_DOCUMENT_KIND, id: saleId }),
        rt.query('drawers', { includeInactive: true }),
      ]);
      const rows = drawers.rows as readonly DrawerRow[];
      return giveBackOf(
        document.rows[0] as DocumentMoney,
        new Set(rows.map((row) => row.ref)),
        new Set(rows.filter((row) => row.usable).map((row) => row.ref)),
        holds ? drawer.ref : null,
      );
    },
    `saleGiveBack:${saleId}:${cancelled === null ? 'standing' : 'cancelled'}:${String(sale?.returns.length ?? 0)}`,
  );
  // A limited person's cancel is weighed as the rules weigh it: with what already came off the sale.
  const weighed = useMoneyQuery(
    async (rt) =>
      sale === null || cancelled !== null || !holds || limit === null
        ? undefined
        : ((
            await rt.approvals.query('approvalBasis', {
              kind: SALES_APPROVAL_KIND.cancel,
              input: { saleId: sale.id, reason: '-' },
            })
          ).rows[0]?.counted ?? undefined),
    `saleCancelCounted:${saleId}:${String(sale?.returns.length ?? 0)}:${cancelled === null ? 'standing' : 'cancelled'}`,
  );
  const status =
    sale === null
      ? 'unavailable'
      : saleCancelStatus(
          sale,
          { holds, limit, sells },
          request,
          weighed.status === 'ready' ? weighed.data : undefined,
          answerableAsk(asks, SALES_APPROVAL_KIND.cancel, money.roomOf) !== null,
        );
  const giveBack = owed.status === 'ready' ? owed.data : null;
  const back = useMoneyBack(saleId, `cancel:${String(sale?.returns.length ?? 0)}`);
  const withdraw = useWithdrawRequest(money.approvals, SALES_APPROVAL_KIND.cancel);
  return {
    what:
      sale === null
        ? null
        : `${sale.saleNumber}\n${saleItemsLine({ itemNames: sale.lines.map((line) => line.name) })}`,
    hint: [
      tsales(status === 'own' ? 'sales.cancel.hint' : 'sales.cancel.hintAsk'),
      ...(back.owed > 0 && cancelled === null
        ? [tsales('sales.cancel.bonGone', { amount: formatMoney(back.owed) })]
        : []),
    ].join(' '),
    withdraw,
    askWithdraw:
      status !== 'waiting' || request === null || !request.mine || withdraw.runner.busy
        ? undefined
        : () => withdraw.ask({ id: request.id, status: 'waiting', amount: request.amount }),
    backBy: sale === null || cancelled !== null ? [] : back.lines(sale.left),
    status,
    reason,
    setReason: setReasonState,
    dirty: status !== 'waiting' && reason !== start,
    clear: () => setReasonState(start),
    runner,
    note: status === 'rejected' ? (request?.note ?? null) : null,
    cancelled,
    left: sale?.left ?? 0,
    giveBack,
    run: (onDone) => {
      if (sale === null || reason.trim() === '') return;
      const input = { saleId: sale.id, reason: reason.trim() };
      if (status === 'own') {
        void runner.run(async () => {
          await sales.run('cancelSale', input);
          await cashBackAfter(money, sale, true, drawer);
          onDone?.();
        });
      } else if (status === 'ask' || status === 'rejected') {
        void runner
          .run(() =>
            money.approvals.run('requestApproval', {
              kind: SALES_APPROVAL_KIND.cancel,
              input,
              reason: input.reason,
            }),
          )
          .then((result) => {
            if (result === undefined) return;
            setStart(reason);
            onDone?.();
          });
      }
    },
    giveCashBack: () => {
      if (sale === null) return;
      void runner.run(() => handCashBack(money, sale, cancelled !== null, drawer));
    },
  };
}

/**
 * Hands back, from the drawers it was paid into, the cash a cancelled or returned sale now owes
 * the customer. What was paid by QRIS, EDC or transfer stays for an owner to give back from Kas.
 * Cash that goes back from this device's own drawer opens it, once.
 */
export async function handCashBack(
  money: MoneyRuntime,
  sale: Pick<SaleRow, 'id' | 'saleNumber'>,
  cancelled: boolean,
  drawer: DrawerHere,
  /** Told of each amount as it goes back. */
  given: (amount: number) => void = () => undefined,
): Promise<void> {
  const [document, drawers] = await Promise.all([
    money.query('documentMoney', { kind: SALES_DOCUMENT_KIND, id: sale.id }),
    money.query('drawers', { includeInactive: true }),
  ]);
  const rows = drawers.rows as readonly DrawerRow[];
  const giveBack = giveBackOf(
    document.rows[0] as DocumentMoney,
    new Set(rows.map((row) => row.ref)),
    new Set(rows.filter((row) => row.usable).map((row) => row.ref)),
    money.hasPermission(MONEY_PERMISSION.refund) ? drawer.ref : null,
  );
  let opens = false;
  try {
    for (const line of giveBack?.cash ?? []) {
      await money.run('refund', {
        document: { kind: SALES_DOCUMENT_KIND, id: sale.id, label: sale.saleNumber },
        account: line.account,
        amount: line.amount,
        reason: tsales(cancelled ? 'sales.cancel.refundReason' : 'sales.return.refundReason'),
        reference: null,
      });
      given(line.amount);
      opens ||= line.account === drawer.ref;
    }
  } finally {
    // Also when a later amount could not go: what was recorded has to come out.
    if (opens) drawer.open();
  }
}

/**
 * Right after this person took a sale or its pieces back, its cash goes back in the same step
 * (owner decision 2026-12-12). The sale is already taken back when this runs: if the cash cannot
 * go now (the drawer is short, say), the sale keeps offering "Kembalikan tunai". Returns the cash
 * that did go back.
 */
export async function cashBackAfter(
  money: MoneyRuntime,
  sale: Pick<SaleRow, 'id' | 'saleNumber'>,
  cancelled: boolean,
  drawer: DrawerHere,
): Promise<number> {
  if (!money.hasPermission(MONEY_PERMISSION.refund)) return 0;
  let cash = 0;
  await handCashBack(money, sale, cancelled, drawer, (amount) => {
    cash += amount;
  }).catch(() => undefined);
  return cash;
}

function useReason(): [string, (reason: string) => void] {
  const [reason, setReason] = useState('');
  return [reason, (next) => setReason(next.slice(0, MAX_DISCOUNT_REASON))];
}

/** One way money taken back from a sale goes back to the customer. */
export interface ReturnBackLine {
  readonly key: string;
  readonly label: string;
  readonly amount: number;
  /** Given back in the same step; false for an owner to give back from Kas. */
  readonly now: boolean;
}

/**
 * How a sale was paid, for saying how money taken off it would go back: `owed` is what its bon still
 * owes, and `lines(amount)` says what goes back by way once `amount` is taken off the sale (a bon owed
 * is lowered first).
 */
export function useMoneyBack(
  saleId: string,
  /** Changes whenever the sale's money may have. */
  key: string,
): {
  /** The sale's money is read: before that `owed` is nothing. */
  readonly known: boolean;
  readonly owed: number;
  readonly lines: (amount: number) => readonly ReturnBackLine[];
} {
  const { hasPermission } = useMoneyRuntime();
  const { ref } = useDrawerHere();
  const here = hasPermission(MONEY_PERMISSION.refund) ? ref : null;
  const read = useMoneyQuery(async (rt) => {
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
  }, `saleMoneyBack:${saleId}:${key}`);
  const paid = read.status === 'ready' ? read.data : null;
  const owed = Math.max(0, paid?.money.balance ?? 0);
  return {
    known: paid !== null,
    owed,
    lines: (amount) => {
      const planned = (balance: number): SaleGiveBack | null =>
        paid === null
          ? null
          : giveBackOf(
              // As if the bill had already come down to it.
              {
                ...paid.money,
                balance,
                reduced: paid.money.reduced + paid.money.balance - balance,
              },
              new Set(paid.drawers.map((row) => row.ref)),
              new Set(paid.drawers.filter((row) => row.usable).map((row) => row.ref)),
              here,
            );
      const plan = paid === null || amount <= 0 ? null : planned(paid.money.balance - amount);
      if (plan === null || paid === null) return [];
      // Cash already waiting is handed over in the same step, so it is part of it; what an owner
      // already has to give back is not.
      const other = plan.other - (planned(paid.money.balance)?.other ?? 0);
      return [
        ...plan.cash.map((line) => ({
          key: line.account,
          label:
            line.account === SYSTEM_ACCOUNT.customerDeposits
              ? tsales('sales.return.backDeposit')
              : accountLabel(line.account, paid.accounts, paid.drawers),
          amount: line.amount,
          now: true,
        })),
        ...(other > 0
          ? [
              {
                key: 'other',
                label: tsales('sales.return.backOther'),
                amount: other,
                now: false,
              },
            ]
          : []),
      ];
    },
  };
}
