// A new price line after intake, the same on the phone and the PC. The cashier changes the price
// directly, answering whether the customer agreed as the save itself; a technician only proposes
// it for the cashier to decide. A discount the cashier may not give (or not that large) goes to an
// owner instead, and asks the customer once it is approved. Each app only draws the form.
import { formatMoney, t } from '@bolusi/i18n';
import { useMemo } from 'react';

import { ta } from '../approvals/i18n.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import { tm } from '../money/i18n.js';
import { useActionRunner } from '../screen-kit/index.js';

import { REPAIR_APPROVAL_KIND, REPAIR_PERMISSION } from './constants.js';
import {
  askedBecauseKey,
  asksApproval,
  priceKinds,
  belowBillBy,
  signedAmount,
  type PriceKind,
} from './flows.js';
import { tn } from './i18n.js';
import { discountLimitHint, overDiscountLimitLine, repairTypeLabel } from './labels.js';
import { useTicketLastPaid } from './last-paid.js';
import { listedLines, type ListedLine } from './listed-quote.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import type { QuoteLineRow } from './queries.js';
import { readApprovals, useRepairQuery, useRepairRuntime } from './runtime.js';
import { useSmallPriceCheck } from './small-price-check.js';

/** The kinds of line this person may add; a discount too where one may be asked of an owner. */
export function usePriceKinds(askable = false): readonly PriceKind[] {
  const runtime = useRepairRuntime();
  const discount = askable || runtime.hasPermission(REPAIR_PERMISSION.discount);
  return useMemo(() => priceKinds(discount), [discount]);
}

/**
 * The list's lines for a servisan that charges nothing yet (taken in at Rp 0 to be checked first):
 * its first price comes from the list, like an intake's. Empty once it charges, and for a claim.
 */
export function useListedForTicket(ticketId: string): readonly ListedLine[] {
  const listed = useRepairQuery(async (rt) => {
    const ticket = (await rt.query('getTicket', { ticketId })).rows[0];
    if (ticket === undefined || ticket.claimOfTicketId !== null) return [];
    const charged = ticket.quoteLines.some(
      (line) => line.amount > 0 && (line.status === 'intake' || line.status === 'applied'),
    );
    if (charged || ticket.repairTypes.length === 0) return [];
    const prices = await rt.query('pricesForModels', {
      models: [{ brand: ticket.deviceBrand, model: ticket.deviceModel }],
    });
    return listedLines(
      prices.rows,
      ticket.repairTypes.map((type) => ({
        repairType: type.item,
        grade: type.grade?.item ?? null,
        title: repairTypeLabel(type),
        graded: type.grade !== null,
      })),
    );
  }, `listedForTicket:${ticketId}`);
  return listed.status === 'ready' ? listed.data : [];
}

/**
 * What a charged servisan's bill says now (charged less what was taken off it) and its price, or
 * null while it is not charged or this person cannot read its money. A servisan is charged once it
 * went home; one taken back keeps its bill, and its price never goes below it (rules.ts
 * `requireNotBelowCharged`): lowering it is "Kurangi tagihan".
 */
function useChargedBill(
  ticketId: string,
): { readonly billed: number; readonly quoteTotal: number } | null {
  const runtime = useRepairRuntime();
  const readsMoney = runtime.hasPermission(MONEY_PERMISSION.receive);
  const bill = useRepairQuery(async (rt) => {
    if (!readsMoney) return null;
    const [ticket, money] = await Promise.all([
      rt.query('getTicket', { ticketId }),
      rt.money.query('documentMoney', { kind: REPAIR_DOCUMENT_KIND, id: ticketId }),
    ]);
    const row = ticket.rows[0];
    const document = money.rows[0];
    if (row === undefined || document === undefined || document.charged === 0) return null;
    return { billed: document.charged - document.reduced, quoteTotal: row.quoteTotal };
  }, `chargedBill:${ticketId}`);
  return bill.status === 'ready' ? bill.data : null;
}

/** What the page says once it is saved: the price moves only when the customer agreed. */
export type PriceChangeDone =
  'repair.done.priceChanged' | 'repair.done.priceUnagreed' | 'repair.done.priceProposed';

const PRICE_CHANGE_TITLE = {
  change: { cost: 'repair.price.addRow', discount: 'repair.price.addDiscount' },
  propose: { cost: 'repair.price.proposeAdded', discount: 'repair.price.proposeDiscount' },
} as const;

export interface PriceChangeFacts {
  readonly ticketId: string;
  readonly mode: 'change' | 'propose';
  /** What the discounts already on the servisan take off; a limit counts them too. */
  readonly discounted: number;
  /** The agreed total now, which the line is added to. */
  readonly total: number;
}

/**
 * `onAsked` is set where a discount may be asked of an owner (changing the price, not proposing
 * it). `amount` is the line as typed, unsigned, null while it is not an amount yet.
 */
export function usePriceChange(
  facts: PriceChangeFacts,
  form: {
    readonly kind: PriceKind;
    readonly description: string;
    readonly amount: number | null;
    readonly reason: string;
  },
  done: {
    readonly onDone: (said: PriceChangeDone) => void;
    readonly onAsked?: (() => void) | undefined;
    /**
     * Opens "Kurangi tagihan" for this servisan, where the person may lower a bill, filled in with
     * how far the new total falls below it.
     */
    readonly onReduce?: ((amount: number) => void) | undefined;
  },
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { ticketId, mode, discounted, total } = facts;
  const { kind, description, amount, reason } = form;
  const kinds = usePriceKinds(done.onAsked !== undefined);
  const listed = useListedForTicket(ticketId);
  const lastPaid = useTicketLastPaid(ticketId);
  const holdsDiscount = runtime.hasPermission(REPAIR_PERMISSION.discount);
  // A limited role (a manager) sees how far they may discount before it goes to an owner.
  const discountLimit = runtime.roomOf(REPAIR_PERMISSION.discount, ticketId);
  const complete = description.trim() !== '' && amount !== null && reason.trim() !== '';
  const bill = useChargedBill(ticketId);
  // Below the bill already recorded the change cannot be saved: the bill itself is lowered instead.
  const shortfall = belowBillBy(bill, kind, amount);
  const belowBill = shortfall > 0;
  const onReduce = done.onReduce;
  const reduce =
    belowBill && onReduce !== undefined && runtime.hasPermission(MONEY_PERMISSION.refund)
      ? () => onReduce(shortfall)
      : null;
  const asking =
    !belowBill &&
    done.onAsked !== undefined &&
    kind === 'discount' &&
    asksApproval(holdsDiscount, discountLimit?.amount ?? null, discounted + (amount ?? 0));
  // One discount is asked of an owner at a time (approvals `alreadyAsked`).
  const waitingDiscount = useRepairQuery(
    async (rt) =>
      (await readApprovals(rt, Date.now(), ticketId)).find(
        (row) => row.kind === REPAIR_APPROVAL_KIND.discount && row.status === 'waiting',
      ) ?? null,
    `waitingDiscount:${ticketId}`,
  );
  const waiting = asking && waitingDiscount.status === 'ready' ? waitingDiscount.data : null;
  const small = useSmallPriceCheck<boolean>([amount]);

  const submit = (customerAgreed: boolean): void => {
    if (!complete || amount === null || belowBill || waiting !== null) return;
    if (!small.passes(customerAgreed)) return;
    const line = { ticketId, kind, description, amount: signedAmount(kind, amount), reason };
    void runner
      .run<unknown>(() =>
        asking
          ? runtime.approvals.run('requestApproval', {
              kind: REPAIR_APPROVAL_KIND.discount,
              input: { ...line, customerAgreed: false },
              reason,
            })
          : mode === 'change'
            ? runtime.run('changeQuote', { ...line, customerAgreed })
            : runtime.run('proposeQuoteChange', line),
      )
      .then((result) => {
        if (result === undefined) return;
        if (asking) done.onAsked?.();
        else if (mode === 'propose') done.onDone('repair.done.priceProposed');
        else done.onDone(customerAgreed ? 'repair.done.priceChanged' : 'repair.done.priceUnagreed');
      });
  };

  return {
    runner,
    kinds,
    /**
     * Whether the save can go ahead: every field filled, not below a charged bill, and no discount
     * asked already still waiting for its answer.
     */
    complete: complete && !belowBill && waiting === null,
    /** The field `hint` is about; null when it is about none. */
    asks:
      belowBill || waiting !== null || complete
        ? null
        : description.trim() === ''
          ? ('description' as const)
          : amount === null
            ? ('amount' as const)
            : ('reason' as const),
    /** What the save still waits for: everything at first, then the next field still empty. */
    // Below a charged bill, the line under the amount says why instead.
    hint: belowBill
      ? null
      : waiting !== null
        ? tn('repair.price.discountWaiting', { amount: formatMoney(waiting.amount) })
        : complete
          ? null
          : description.trim() === '' && amount === null && reason.trim() === ''
            ? tn('repair.hint.priceLine')
            : description.trim() === ''
              ? tn('repair.hint.priceDescription')
              : amount === null
                ? tn('repair.hint.priceAmount')
                : tn('repair.hint.reason'),
    asking,
    /** What the first save of a price typed very small asks, with its own answers; null otherwise. */
    small: small.question(submit),
    /** The save is the customer's answer: agreed, or applied before they answer. Asking skips it. */
    deciding: mode === 'change' && !asking && !belowBill,
    /** The bill already recorded on a servisan taken back, while it has one. */
    billLine:
      bill === null ? null : tn('repair.price.chargedBill', { amount: formatMoney(bill.billed) }),
    /** Set while the new total would fall below that bill: why it cannot be saved. */
    belowBillLine: !belowBill
      ? null
      : tn(reduce === null ? 'repair.price.belowBillOwner' : 'repair.price.belowBill'),
    /** Opens "Kurangi tagihan" in its place, for whoever may lower a bill; null otherwise. */
    reduce,
    reduceLabel: tm('money.reduce.action'),
    // It adds a line to the price and replaces none, which its title and amount say.
    title: tn(PRICE_CHANGE_TITLE[mode][kind === 'discount' ? 'discount' : 'cost']),
    amountLabel: tn(kind === 'discount' ? 'repair.price.discountAmount' : 'repair.price.added'),
    /** What the customer pays once it is saved: "Total Rp 500.000 → Rp 650.000". */
    totalLine:
      amount === null || amount === 0
        ? null
        : tn('repair.price.newTotal', {
            from: formatMoney(total),
            to: formatMoney(total + signedAmount(kind, amount)),
          }),
    /** The save's label where it is not the customer's answer. */
    sendLabel: asking ? ta('approvals.action.ask') : tn('repair.action.proposePrice'),
    /** How far this person may still discount, under a discount, while they are limited. */
    limitLine:
      kind !== 'discount' || !holdsDiscount || discountLimit === null || asking
        ? null
        : discountLimitHint(discountLimit, discounted),
    /** The list's prices for the servisan's repairs while it charges nothing yet, to start from. */
    listed,
    /** What this customer paid the last time for the same repair, beside its first price. */
    lastPaid,
    /** Why it goes to an owner, while it does. */
    // Past one's own limit, one line names it: the limit and the owner it goes to.
    askedBecause:
      !asking || waiting !== null
        ? null
        : holdsDiscount && discountLimit !== null
          ? overDiscountLimitLine(discountLimit, discounted)
          : tn(askedBecauseKey(holdsDiscount)),
    submit,
  };
}

/**
 * A mistyped price put right on its own line (Koreksi harga). A lower one is a price drop: whoever
 * may not give it, or not that much, asks an owner. A higher one is saved as the customer's yes.
 * `line` is the price as it read when the step opened; `amount` what it should be, as typed.
 */
export function usePriceCorrection(
  facts: {
    readonly ticketId: string;
    readonly line: Pick<QuoteLineRow, 'id' | 'amount'>;
    /** What the price drops already on the servisan take off; a limit counts them too. */
    readonly discounted: number;
    /** The agreed total now, with the price as it reads. */
    readonly total: number;
  },
  form: { readonly amount: number | null; readonly reason: string },
  done: {
    readonly onDone: () => void;
    readonly onAsked: () => void;
    /** Opens "Kurangi tagihan", filled in with how far the new total falls below the bill. */
    readonly onReduce: (amount: number) => void;
  },
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { ticketId, line, discounted, total } = facts;
  const { amount, reason } = form;
  const change = amount === null ? 0 : amount - line.amount;
  const holdsDiscount = runtime.hasPermission(REPAIR_PERMISSION.discount);
  const discountLimit = runtime.roomOf(REPAIR_PERMISSION.discount, ticketId);
  const bill = useChargedBill(ticketId);
  const shortfall = belowBillBy(bill, 'adjustment', change);
  const belowBill = change < 0 && shortfall > 0;
  const asking =
    change < 0 &&
    !belowBill &&
    asksApproval(holdsDiscount, discountLimit?.amount ?? null, discounted - change);
  // One correction is asked of an owner at a time (approvals `alreadyAsked`).
  const waitingCorrection = useRepairQuery(
    async (rt) =>
      (await readApprovals(rt, Date.now(), ticketId)).some(
        (row) => row.kind === REPAIR_APPROVAL_KIND.correctPrice && row.status === 'waiting',
      ),
    `waitingCorrection:${ticketId}`,
  );
  const waiting = asking && waitingCorrection.status === 'ready' && waitingCorrection.data;
  const small = useSmallPriceCheck<undefined>([amount]);
  const complete = change !== 0 && reason.trim() !== '' && !belowBill && !waiting;

  const submit = (): void => {
    if (!complete || amount === null) return;
    if (!small.passes(undefined)) return;
    const input = {
      ticketId,
      lineId: line.id,
      was: line.amount,
      amount,
      reason,
      customerAgreed: change > 0,
    };
    void runner
      .run<unknown>(() =>
        asking
          ? runtime.approvals.run('requestApproval', {
              kind: REPAIR_APPROVAL_KIND.correctPrice,
              input,
              reason,
            })
          : runtime.run('correctPrice', input),
      )
      .then((result) => {
        if (result === undefined) return;
        if (asking) done.onAsked();
        else done.onDone();
      });
  };

  return {
    runner,
    complete,
    dirty: (amount !== null && change !== 0) || reason.trim() !== tn('repair.price.correctReason'),
    /** What the save still waits for; below a charged bill, the line under the amount says why. */
    hint: belowBill
      ? null
      : waiting
        ? tn('repair.price.correctWaiting')
        : change === 0
          ? tn('repair.hint.correctAmount')
          : reason.trim() === ''
            ? tn('repair.hint.reason')
            : null,
    small: small.question(submit),
    submitLabel: asking
      ? ta('approvals.action.ask')
      : change > 0
        ? tn('repair.action.customerAgreed')
        : t('core.action.save'),
    /** What the customer pays once it is saved: "Total Rp 3.500.000 → Rp 350.000". */
    totalLine:
      change === 0
        ? null
        : tn('repair.price.newTotal', {
            from: formatMoney(total),
            to: formatMoney(total + change),
          }),
    /** One line under the total: what a higher price needs, why it goes to an owner, or the limit left. */
    note:
      change > 0
        ? tn('repair.price.correctRaise')
        : belowBill
          ? null
          : asking && !waiting
            ? holdsDiscount && discountLimit !== null
              ? overDiscountLimitLine(discountLimit, discounted)
              : tn('repair.price.correctLower')
            : change < 0 && holdsDiscount && discountLimit !== null
              ? discountLimitHint(discountLimit, discounted)
              : null,
    /** Set while the new total would fall below the bill: why it cannot be saved. */
    belowBillLine: !belowBill
      ? null
      : tn(
          runtime.hasPermission(MONEY_PERMISSION.refund)
            ? 'repair.price.belowBill'
            : 'repair.price.belowBillOwner',
        ),
    /** Opens "Kurangi tagihan" in its place, for whoever may lower a bill; null otherwise. */
    reduce:
      belowBill && runtime.hasPermission(MONEY_PERMISSION.refund)
        ? () => done.onReduce(shortfall)
        : null,
    reduceLabel: tm('money.reduce.action'),
    submit,
  };
}

/** The counter decides a waiting price change with the customer's answer as the choice itself. */
export function useDecideProposal(
  facts: {
    readonly ticketId: string;
    readonly line: Pick<QuoteLineRow, 'id' | 'amount' | 'approved'>;
  },
  note: string,
  onDone: () => void,
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { ticketId, line } = facts;
  const small = useSmallPriceCheck<'agreed'>([line.amount]);
  const decide = (decision: 'agreed' | 'declined'): void => {
    if (decision === 'agreed' && !small.passes(decision)) return;
    void runner
      .run(() =>
        decision === 'declined'
          ? runtime.run('declineProposal', { ticketId, lineId: line.id, note })
          : runtime.run('applyProposal', { ticketId, lineId: line.id, customerAgreed: true, note }),
      )
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    /** What the first yes to a very small price asks, with its own answers; null otherwise. */
    small: small.question(decide),
    // A line that lowers the price is an owner's to apply, unless one approved this very discount:
    // then only the customer's yes is left. Anyone deciding may still decline it.
    mayApply:
      line.amount >= 0 || line.approved || runtime.hasPermission(REPAIR_PERMISSION.discount),
    decide,
  };
}
