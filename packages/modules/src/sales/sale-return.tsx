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
import { answerableAsk, standingAsk } from '../approvals/standing.js';
import { MONEY_PERMISSION, SYSTEM_ACCOUNT } from '../money/constants.js';
import { useDrawerHere } from '../money/drawers.js';
import { useMoneyQuery, useMoneyRuntime } from '../money/runtime.js';
import { asksApproval } from '../repair/flows.js';
import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';
import {
  MAX_DISCOUNT_REASON,
  RETURN_DAYS,
  SALES_APPROVAL_KIND,
  SALES_PERMISSION,
} from './constants.js';
import { RUSAK_CAUSES, type RusakCause } from '../inventory/constants.js';
import { ti } from '../inventory/i18n.js';
import type { SaleReturnRow, SaleRow } from './queries.js';
import { paketsBroken, returnAmount, returnSplit, withinReturnDays } from './returns.js';
import { tsales, type SalesKey } from './i18n.js';
import { useSalesQuery, useSalesRuntime } from './runtime.js';
import {
  cashBackAfter,
  useMoneyBack,
  type ReturnBackLine,
  type SaleCancel,
} from './sale-cancel.js';
import { saleAllows, saleStage } from './machine.js';

/**
 * Where a return stands for this person: nothing left or not theirs; theirs to take; to ask; asked
 * and waiting; turned down.
 */
/** `answerFirst`: it would be asked, but another's ask for it waits for this person's answer. */
export type SaleReturnStatus =
  'unavailable' | 'own' | 'ask' | 'waiting' | 'rejected' | 'answerFirst';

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
  /** Why damaged pieces broke: asked once they are marked damaged, null until answered. */
  readonly cause: RusakCause | null;
  /** Jasa: nothing comes back to stock or Rusak, only its share of the sale. */
  readonly service: boolean;
}

/** Pieces of a sale picked to come back, for money (a return) or for other goods (an exchange). */
export interface PiecesForm {
  readonly lines: readonly ReturnPickLine[];
  readonly setQty: (itemId: string, qty: number) => void;
  readonly setDamaged: (itemId: string, damaged: boolean) => void;
  readonly setCause: (itemId: string, cause: RusakCause) => void;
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
  /** Pieces or a reason were filled in, beyond what the form started from. */
  readonly dirty: boolean;
  /** Back to what the form started from. */
  readonly clear: () => void;
  /** Some pieces and a reason. */
  readonly ready: boolean;
}

export interface SaleReturn extends PiecesForm {
  readonly status: SaleReturnStatus;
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

export type { ReturnBackLine } from './sale-cancel.js';

/** One line of a return's money at the foot of its form. */
export interface ReturnTotal {
  readonly key: 'amount' | 'worth' | 'reduces' | 'refunds';
  readonly label: string;
  readonly amount: number;
}

/** What a form calls the figures at its foot. */
export interface ReturnTotalNames {
  readonly worth: string;
  readonly left: string;
  /** Why a paket's saving is lost, where a return's own words do not fit. */
  readonly broken?: SalesKey;
}

/** A return's amount as its form shows it: split when part of it only lowers the bon. */
export function returnTotals(
  amount: number,
  owed: number,
  /** The pieces' worth, and what is left of it once the bon is lowered: money back, or what pays. */
  names: ReturnTotalNames = {
    worth: tsales('sales.return.worth'),
    left: tsales('sales.return.amount'),
  },
): readonly ReturnTotal[] {
  const { reduces, refunds } = returnSplit(amount, owed);
  if (reduces === 0) return [{ key: 'amount', label: names.left, amount }];
  return [
    { key: 'worth', label: names.worth, amount },
    // Shown as taken off, so the lines read as a sum down to what goes back.
    { key: 'reduces', label: tsales('sales.return.reducesBon'), amount: -reduces },
    ...(refunds > 0 ? [{ key: 'refunds' as const, label: names.left, amount: refunds }] : []),
  ];
}

/** What goes back goes to their Titipan alone: no money is handed over. */
function allToDeposit(backBy: readonly ReturnBackLine[]): boolean {
  const going = backBy.filter((line) => line.amount > 0);
  return going.length > 0 && going.every((line) => line.key === SYSTEM_ACCOUNT.customerDeposits);
}

/**
 * The return's button: what it does. The money it gives back stands next to it already (the
 * PC footer, the phone's total over the dock), so the label stays one line at a large font.
 */
export function returnActionLabel(sale: Pick<SaleReturn, 'status' | 'backBy'>): string {
  if (sale.status !== 'own') return tsales('sales.return.ask');
  if (allToDeposit(sale.backBy)) return tsales('sales.return.actionDeposit');
  return sale.backBy.some((line) => line.now && line.amount > 0)
    ? tsales('sales.return.actionGive')
    : tsales('sales.return.action');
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
    title: allToDeposit(backBy)
      ? tsales('sales.return.confirmTitleDeposit', { count: pieces })
      : refunds > 0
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
    confirmLabel: tsales(
      allToDeposit(backBy)
        ? 'sales.return.actionDeposit'
        : now.length > 0
          ? 'sales.return.actionGive'
          : 'sales.return.confirm',
    ),
  };
}

interface ReturnPick {
  readonly qty: number;
  readonly damaged: boolean;
  readonly cause: RusakCause | null;
}

const NOTHING_PICKED: ReadonlyMap<string, ReturnPick> = new Map();

/** The same pieces: one put back to 0 is not picked. */
function samePicks(
  a: ReadonlyMap<string, ReturnPick>,
  b: ReadonlyMap<string, ReturnPick>,
): boolean {
  const picked = (picks: ReadonlyMap<string, ReturnPick>): string =>
    JSON.stringify(
      [...picks]
        .filter(([, pick]) => pick.qty > 0)
        .map(([itemId, pick]) => [itemId, pick.qty, pick.damaged, pick.cause])
        .sort(([x], [y]) => String(x).localeCompare(String(y))),
    );
  return picked(a) === picked(b);
}

/** The pieces and reason an ask named, as its stored input holds them. */
function askedPicks(input: Readonly<Record<string, unknown>>): {
  picks: Map<string, ReturnPick>;
  reason: string;
} {
  const picks = new Map<string, ReturnPick>();
  const lines = Array.isArray(input['lines']) ? (input['lines'] as unknown[]) : [];
  for (const line of lines) {
    if (typeof line !== 'object' || line === null) continue;
    const { itemId, qty, damaged, cause } = line as Record<string, unknown>;
    if (typeof itemId !== 'string' || typeof qty !== 'number') continue;
    picks.set(itemId, {
      qty,
      damaged: damaged === true,
      cause: (RUSAK_CAUSES as readonly unknown[]).includes(cause) ? (cause as RusakCause) : null,
    });
  }
  return { picks, reason: typeof input['reason'] === 'string' ? input['reason'] : '' };
}

/** What a sale's returns are listed under: some may be exchanges. */
export function returnsTitle(rows: readonly Pick<SaleReturnRow, 'exchange'>[]): string {
  const swaps = rows.filter((row) => row.exchange !== null).length;
  if (swaps === 0) return tsales('sales.return.title');
  return tsales(swaps === rows.length ? 'sales.exchange.title' : 'sales.exchange.titleBoth');
}

/** What came back of an opened sale and what is left of it, the same on every screen. */
export interface SaleAfterReturns {
  /** "Retur barang", "Tukar barang" or both. */
  readonly label: string;
  readonly returned: number;
  /** What is still billed: the total less what came back and what an owner took off. */
  readonly left: number;
  /** Paid for what came back and still to be given to the customer; 0 when nothing waits. */
  readonly toGiveBack: number;
}

/** Null for a sale nothing came back from, and for a cancelled one, which stands for nothing. */
export function saleAfterReturns(
  returns: readonly Pick<SaleReturnRow, 'exchange' | 'amount'>[],
  { cancelled, giveBack, left }: Pick<SaleCancel, 'cancelled' | 'giveBack' | 'left'>,
): SaleAfterReturns | null {
  if (returns.length === 0 || cancelled !== null) return null;
  const returned = returns.reduce((sum, row) => sum + row.amount, 0);
  return {
    label: returnsTitle(returns),
    returned,
    left,
    toGiveBack: giveBack === null ? 0 : giveBack.cashTotal + giveBack.other,
  };
}

/** Who took a return, and who asked for it when an approver took it: the same on every screen. */
export function returnByLine(
  row: Pick<SaleReturnRow, 'byName' | 'askedByName' | 'exchange'>,
): string {
  if (row.exchange !== null) {
    return row.byName === null
      ? tsales('sales.exchange.byLineUnknown')
      : tsales('sales.exchange.byLine', { name: row.byName });
  }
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
  /** What the return counts against the refund limit (approvalBasis `counted`). */
  amount: number,
  own: {
    readonly holds: boolean;
    readonly limit: number | null;
    readonly sells: boolean;
    readonly late: boolean;
    readonly lateAllowed: boolean;
  },
  request: Pick<ApprovalRow, 'status'> | null,
  /** Another's return ask waits that this person may answer (approvals/standing.ts). */
  answerable = false,
): SaleReturnStatus {
  if (
    !saleAllows(saleStage({ settled: sale.settled, cancelled: sale.cancelled !== null }), 'return')
  )
    return 'unavailable';
  if (sale.lines.every((line) => line.returned >= line.qty)) return 'unavailable';
  if (!own.holds && !own.sells) return 'unavailable';
  if (request?.status === 'waiting') return 'waiting';
  if (own.holds && (!own.late || own.lateAllowed) && !asksApproval(own.holds, own.limit, amount)) {
    return 'own';
  }
  if (answerable) return 'answerFirst';
  if (request?.status === 'rejected') return 'rejected';
  return 'ask';
}

/** The pieces picked on one sale, and what they are worth: what a return and an exchange share. */
export function usePiecesBack(saleId: string, now: number, names?: ReturnTotalNames) {
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState<ReadonlyMap<string, ReturnPick>>(new Map());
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
  const back = useMoneyBack(saleId, `return:${String(returnsDone)}`);
  const set = (itemId: string, change: Partial<ReturnPick>) =>
    setPicked((current) => {
      const next = new Map(current);
      const was = next.get(itemId) ?? { qty: 0, damaged: false, cause: null };
      next.set(itemId, { ...was, ...change });
      return next;
    });
  // What the form started from: an ask turned down or taken back, else nothing.
  const [from, setFrom] = useState({ picks: NOTHING_PICKED, reason: '' });
  const start = (picks: ReadonlyMap<string, ReturnPick>, why: string): void => {
    setFrom({ picks, reason: why });
    setPicked(picks);
    setReason(why);
  };
  /** The form with `shown` in place of what is being picked here (an ask that waits). */
  const form = (shown: { picks: ReadonlyMap<string, ReturnPick>; reason: string } | null) => {
    const picks = shown?.picks ?? picked;
    const lines: ReturnPickLine[] = (sale?.lines ?? []).map((line) => {
      const pick = picks.get(line.itemId);
      const pieces = Math.max(0, line.qty - line.returned);
      return {
        itemId: line.itemId,
        name: line.name,
        sold: line.qty,
        returnedBefore: line.returned,
        left: pieces,
        qty: Math.min(pick?.qty ?? 0, pieces),
        damaged: !line.service && (pick?.damaged ?? false),
        cause: !line.service && pick?.damaged === true ? pick.cause : null,
        service: line.service,
      };
    });
    const chosen = lines
      .filter((line) => line.qty > 0)
      .map((line) => ({
        itemId: line.itemId,
        qty: line.qty,
        damaged: line.damaged,
        cause: line.damaged ? line.cause : null,
      }));
    const before = new Map((sale?.lines ?? []).map((line) => [line.itemId, line.returned]));
    const amount =
      sale === null ? 0 : returnAmount(sale, before, chosen, step, sale.returnedAmount);
    const broken = sale === null ? { names: [], saving: 0 } : paketsBroken(sale, before, chosen);
    const fields: PiecesForm = {
      lines,
      setQty: (itemId, qty) => set(itemId, { qty: Math.max(0, Math.floor(qty)) }),
      setDamaged: (itemId, damaged) => set(itemId, { damaged }),
      setCause: (itemId, cause) => set(itemId, { cause }),
      amount,
      totals: returnTotals(amount, back.owed, names),
      paketNote:
        broken.saving === 0
          ? null
          : tsales(names?.broken ?? 'sales.return.paketBroken', {
              name: broken.names.join(', '),
              amount: formatMoney(broken.saving),
            }),
      late: sale !== null && !withinReturnDays(sale.returnDaysFrom, now, RETURN_DAYS),
      reason: shown?.reason ?? reason,
      setReason: (next) => setReason(next.slice(0, MAX_DISCOUNT_REASON)),
      dirty: shown === null && (reason !== from.reason || !samePicks(picked, from.picks)),
      clear: () => start(from.picks, from.reason),
      ready:
        chosen.length > 0 &&
        reason.trim() !== '' &&
        chosen.every((line) => !line.damaged || line.cause !== null),
    };
    return { fields, chosen };
  };
  return { sale, back, returnsDone, reason, start, form };
}

export function useSaleReturn(saleId: string, now: number): SaleReturn {
  const sales = useSalesRuntime();
  const money = useMoneyRuntime();
  const drawer = useDrawerHere();
  const runner = useActionRunner();
  const pieces = usePiecesBack(saleId, now);
  const { sale, back, returnsDone, reason, start } = pieces;
  const holds = money.hasPermission(MONEY_PERMISSION.refund);
  const limit = holds ? (money.roomOf(MONEY_PERMISSION.refund, saleId)?.amount ?? null) : null;
  const sells = sales.hasPermission(SALES_PERMISSION.sell);
  const lateAllowed = sales.hasPermission(SALES_PERMISSION.returnLate);
  const [confirmingRun, setConfirmingRun] = useState<(() => void) | null>(null);
  const requests = useMoneyQuery(
    async (rt): Promise<readonly ApprovalRow[]> =>
      saleId === ''
        ? []
        : (await rt.approvals.query('approvalRequests', { targetId: saleId })).rows,
    `saleReturnAsks:${saleId}`,
  );
  const loaded = requests.status === 'ready';
  // Newest first: the ask that stands for this person (their own, or another's still waiting),
  // until it is approved.
  const asks = (loaded ? requests.data : []).filter(
    (row) => row.kind === SALES_APPROVAL_KIND.return,
  );
  const latest = standingAsk(asks, SALES_APPROVAL_KIND.return, money.roomOf);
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
        start(again.picks, again.reason);
      }
      return;
    }
    start(new Map(), '');
    done?.();
  }, [loaded, waitingId, watchedStatus]);
  // While an ask waits, the form shows what it asked for, not a fresh pick.
  const asked = request?.status === 'waiting' ? askedPicks(request.input) : null;
  const withdraw = useWithdrawRequest(money.approvals, SALES_APPROVAL_KIND.return);
  const { fields, chosen } = pieces.form(asked);
  const { amount, late, ready } = fields;
  // What this return gives back, by way; money already waiting from an earlier return is not
  // counted again.
  const backBy = back.lines(amount);
  // A limited person's return is weighed as the rules weigh it: with what already came off the sale.
  const weighed = useMoneyQuery(
    async (rt) =>
      sale === null || chosen.length === 0 || !holds || limit === null
        ? amount
        : ((
            await rt.approvals.query('approvalBasis', {
              kind: SALES_APPROVAL_KIND.return,
              // Weighed by pieces alone, so a cause still to be picked never holds the figure up.
              input: {
                saleId: sale.id,
                reason: '-',
                lines: chosen.map((line) => ({
                  itemId: line.itemId,
                  qty: line.qty,
                  damaged: false,
                })),
              },
            })
          ).rows[0]?.counted ?? amount),
    `saleReturnCounted:${saleId}:${String(returnsDone)}:${JSON.stringify(chosen)}`,
  );
  const status =
    sale === null
      ? 'unavailable'
      : saleReturnStatus(
          sale,
          weighed.status === 'ready' ? weighed.data : amount,
          { holds, limit, sells, late, lateAllowed },
          request,
          answerableAsk(asks, SALES_APPROVAL_KIND.return, money.roomOf) !== null,
        );
  return {
    status,
    ...fields,
    totals: !allToDeposit(backBy)
      ? fields.totals
      : fields.totals.map((total) =>
          total.key === 'amount' || total.key === 'refunds'
            ? { ...total, label: tsales('sales.return.toDeposit') }
            : total,
        ),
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
            returnSplit(amount, back.owed).reduces,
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
        // Pieces back and money out: said before it is done, then the cash given back with it.
        setConfirmingRun(() => () => {
          void runner.run(async () => {
            await sales.run('returnSale', input);
            await cashBackAfter(money, sale, false, drawer);
            start(new Map(), '');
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

/** The pieces are picked and only the reason is still to write. */
export function returnNeedsReason(sale: Pick<SaleReturn, 'lines' | 'reason'>): boolean {
  return sale.lines.some((line) => line.qty > 0) && sale.reason.trim() === '';
}

/** What the return still needs before it can go: the pieces, the reason, or both. */
export function returnHint(sale: Pick<SaleReturn, 'lines' | 'reason'>): string {
  const picked = sale.lines.some((line) => line.qty > 0);
  const reasoned = sale.reason.trim() !== '';
  if (returnNeedsReason(sale)) return tsales('sales.return.reasonOnlyHint');
  if (picked && sale.lines.some((line) => line.qty > 0 && line.damaged && line.cause === null)) {
    return ti('inventory.rusak.causeHint');
  }
  if (!picked && reasoned) return tsales('sales.return.pickHint');
  return tsales('sales.return.reasonHint');
}
