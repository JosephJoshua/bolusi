/**
 * What each approval request comes to in the made-up store (demo.tsx): the amount, basis and count
 * its real kind (approval-kinds.ts) reads from the database, read here from the made-up
 * servisan, Kas, sales and kasbon. Who may ask and decide, and what is asked, stay the real kind's.
 */
import type { DemoDecision } from '../approvals/demo.js';
import type { ApprovalSubject, DecisionBlock } from '../approvals/kinds.js';
import {
  CASH_ACCOUNT,
  isCashOut,
  MONEY_APPROVAL_KIND,
  MONEY_PERMISSION,
  type CASH_OUT_REQUEST_KINDS,
} from '../money/constants.js';
import { voidBasis } from '../money/approval-kinds.js';
import type { DemoMoneyLedger } from '../money/demo.js';
import { clocksBeside } from '../pay/approval-copy.js';
import { clockBlocked, clockCorrectionBasis } from '../pay/approval-kinds.js';
import type { AttendanceKind } from '../pay/attendance.js';
import { PAY_APPROVAL_KIND } from '../pay/constants.js';
import type { ShiftClock } from '../pay/shifts.js';
import { SALES_APPROVAL_KIND, SALES_DOCUMENT_KIND } from '../sales/constants.js';
import { replacedPayment } from './commands.js';
import { ticketBlocked } from './approval-kinds.js';
import { REPAIR_APPROVAL_KIND, type QuoteLineKind } from './constants.js';
import { demoStep, discountsStanding, handoverBalance, judgeDiscountAsk } from './demo-rules.js';
import { cancelSubjectOf, discountSubjectOf, finishedRepair, handoverSubjectOf } from './flows.js';
import { readyToCollect, servisanOpen } from './machine.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import {
  cancelBase,
  cancelDrop,
  standardCancelFee,
  type CancelFees,
  type TicketDetailRow,
} from './queries.js';
import { freeHandoverNeedsOwner } from './rules.js';

type Input = Readonly<Record<string, unknown>>;
type Run = (name: string, input: Input) => unknown;

export interface DemoApprovalFacts {
  readonly now: () => number;
  readonly ticket: (ticketId: string) => TicketDetailRow | undefined;
  /** Whether a warranty claim was made on this servisan. */
  readonly claimed: (ticketId: string) => boolean;
  readonly cancelFees: () => CancelFees;
  /** What the price list asks for a servisan's repairs. */
  readonly listPrice: (ticket: TicketDetailRow) => number;
  readonly ledger: () => DemoMoneyLedger;
  /** The name the store gave a payment method; undefined for one it does not have. */
  readonly methodName: (account: string) => string | undefined;
  readonly sales: () => {
    readonly rungUp: (saleId: string) => boolean;
    readonly standing: (
      saleId: string,
    ) => { readonly left: number; readonly returned: number } | null;
    readonly returnable: (input: Input) => number | null;
    readonly subject: (input: Input) => ApprovalSubject | null;
    readonly handoverBon: (
      customerId: string,
      ticketId: string,
    ) => { readonly bonLimit: number; readonly bonOwed: number };
  };
  /** What an employee owes on kasbon. */
  readonly kasbon: (userId: string) => number;
  /** When each clock was added for someone, coming in or going home. */
  readonly clocksAdded: (userId: string, kind: AttendanceKind) => readonly number[];
  /** Every clock someone made or had added. */
  readonly clocksOf: (userId: string) => readonly ShiftClock[];
  /** The modules' own commands, which an approval runs. */
  readonly run: {
    readonly repair: Run;
    readonly money: Run;
    readonly sales: Run;
    readonly pay: Run;
  };
}

interface Document {
  readonly kind: string;
  readonly id: string;
}

export function demoApprovalKinds(
  facts: DemoApprovalFacts,
): Readonly<Record<string, DemoDecision>> {
  const { run } = facts;
  const money = (id: string) => facts.ledger().documentMoney(id);

  /** `read` of the servisan asked about; null when there is none, or nothing to read. */
  const onTicket =
    <T>(read: (ticket: TicketDetailRow, input: Input) => T | null) =>
    (input: Input): T | null => {
      const ticket = facts.ticket(String(input['ticketId']));
      return ticket === undefined ? null : read(ticket, input);
    };
  const stepBlocked =
    (check: (ticket: TicketDetailRow, input: Input) => void) =>
    (input: Input): DecisionBlock | null => {
      const ticket = facts.ticket(String(input['ticketId']));
      return ticket === undefined ? null : ticketBlocked(() => check(ticket, input));
    };
  const ticketBasis = (t: TicketDetailRow): string =>
    [t.outcome, t.location, t.quoteTotal, t.quoteLines.length, t.customerId].join('|');
  const feeBasis = (t: TicketDetailRow): string => `${ticketBasis(t)}|${t.cancelFee ?? ''}`;
  const billed = (t: TicketDetailRow): number => {
    const of = money(t.id);
    return of === null ? 0 : of.charged - of.reduced;
  };
  const charged = (t: TicketDetailRow): boolean => (money(t.id)?.charged ?? 0) > 0;
  const cancelBasis = (t: TicketDetailRow) => ({
    standard: standardCancelFee(t, facts.cancelFees()),
    finished: finishedRepair(t),
    quoteTotal: t.quoteTotal,
  });
  const feeOf = (t: TicketDetailRow, input: Input): number =>
    Number(input['fee'] ?? cancelBasis(t).standard);
  const belowBase = (t: TicketDetailRow, input: Input): number =>
    Math.max(0, cancelBase(cancelBasis(t)) - feeOf(t, input));
  const dropWithDiscounts = (t: TicketDetailRow, input: Input): number =>
    cancelDrop(cancelBasis(t), feeOf(t, input), discountsStanding(t));
  const chargedCut = (t: TicketDetailRow, input: Input): number | null =>
    t.outcome === 'cancelled' && charged(t) ? Math.max(0, billed(t) - Number(input['fee'])) : null;

  /** The payments on a document that still count, oldest first. */
  const livePayments = (id: string) =>
    (money(id)?.entries ?? [])
      .filter((entry) => entry.kind === 'payment_received' && entry.voidedAt === null)
      .sort((a, b) => a.createdAt - b.createdAt);
  const downPaymentTakenOff = (t: TicketDetailRow, input: Input): number | null => {
    const live = livePayments(t.id);
    if (live.length === 0) return null;
    const amount = Number(input['amount']);
    const account = (input['account'] as string | undefined) ?? live[0]?.account ?? CASH_ACCOUNT;
    const replaced = amount > 0 ? replacedPayment(live, account) : undefined;
    return facts.ledger().takenOff.byFix(t.id, {
      voiding: live,
      ...(replaced === undefined ? {} : { paying: { replaces: replaced.id, amount } }),
    });
  };

  const documentOf = (input: Input): Document => input['document'] as Document;
  const documentSubject = (input: Input) => {
    const label = money(documentOf(input).id)?.entries.find((e) => e.documentLabel !== null);
    return label?.documentLabel == null ? null : { label: label.documentLabel, lines: [] };
  };
  /** Any money moving on a document moves it; null with no money on it. */
  const documentBasis = ({ id }: Document): string | null => {
    const entries = money(id)?.entries;
    if (entries === undefined) return null;
    const voided = entries.filter((entry) => entry.voidedAt !== null).length;
    return `${id}|${String(entries.length)}|${String(voided)}`;
  };
  const livePayment = (input: Input) => {
    const entry = facts.ledger().entry(String(input['entryId']));
    const { kind, id } = documentOf(input);
    return entry?.kind === 'payment_received' &&
      entry.voidedAt === null &&
      entry.documentKind === kind &&
      entry.documentId === id
      ? entry
      : null;
  };
  const askedAmount = (input: Input): number | null =>
    money(documentOf(input).id) === null ? null : Number(input['amount']);
  const cashOutOpen = (input: Input): boolean =>
    isCashOut(input['kind'] as (typeof CASH_OUT_REQUEST_KINDS)[number]) &&
    facts.ledger().entry(String(input['entryId'])) === null;

  const clockOf = (input: Input) => ({
    userId: String(input['userId']),
    kind: input['kind'] === 'out' ? ('out' as const) : ('in' as const),
    at: Number(input['at']),
  });

  const standing = (input: Input) => facts.sales().standing(String(input['saleId']));
  const leftOf = (input: Input): number | null => {
    const sale = standing(input);
    return sale === null ? null : sale.left;
  };
  const offSale = (input: Input, amount: number | null): number =>
    amount === null
      ? 0
      : facts
          .ledger()
          .takenOff.by(
            { kind: SALES_DOCUMENT_KIND, id: String(input['saleId']) },
            { reduced: amount },
          );
  const discountOpen = (input: Input): boolean => !facts.sales().rungUp(String(input['saleId']));

  return {
    [REPAIR_APPROVAL_KIND.discount]: {
      amount: onTicket((_, input) => -Number(input['amount'])),
      counted: onTicket((t, input) => discountsStanding(t) - Number(input['amount'])),
      basis: onTicket(ticketBasis),
      subject: onTicket(discountSubjectOf),
      blocked: stepBlocked((t, input) =>
        judgeDiscountAsk(
          t,
          {
            kind: input['kind'] as QuoteLineKind,
            description: String(input['description']),
            amount: Number(input['amount']),
          },
          money(t.id),
        ),
      ),
      apply: (input, lineId) => run.repair('changeQuote', { ...input, lineId }),
    },
    [REPAIR_APPROVAL_KIND.cancel]: {
      amount: onTicket((t, input) => (servisanOpen(t) ? belowBase(t, input) : null)),
      counted: onTicket(dropWithDiscounts),
      basis: onTicket(ticketBasis),
      subject: (input, may) => {
        const t = facts.ticket(String(input['ticketId']));
        if (t === undefined || !servisanOpen(t)) return null;
        const paid = may(MONEY_PERMISSION.read) ? Math.max(0, -(money(t.id)?.balance ?? 0)) : null;
        return cancelSubjectOf(t.ticketNumber, feeOf(t, input), paid);
      },
      blocked: stepBlocked((t) => demoStep('cancel', t)),
      apply: (input) => run.repair('cancelTicket', input),
    },
    [REPAIR_APPROVAL_KIND.cancelFee]: {
      amount: onTicket((t, input) =>
        t.outcome === 'cancelled' && !charged(t) ? belowBase(t, input) : null,
      ),
      counted: onTicket(dropWithDiscounts),
      basis: onTicket(feeBasis),
      blocked: stepBlocked((t) => demoStep('cancelFee', t)),
      apply: (input) => run.repair('changeCancelFee', input),
    },
    [REPAIR_APPROVAL_KIND.cancelFeeCharged]: {
      amount: onTicket(chargedCut),
      counted: onTicket((t, input) =>
        facts
          .ledger()
          .takenOff.by(
            { kind: REPAIR_DOCUMENT_KIND, id: t.id },
            { reduced: chargedCut(t, input) ?? 0 },
          ),
      ),
      basis: onTicket((t) => {
        const moved = documentBasis({ kind: REPAIR_DOCUMENT_KIND, id: t.id });
        return moved === null ? null : `${feeBasis(t)}|${moved}`;
      }),
      blocked: stepBlocked((t) => demoStep('cancelFee', t)),
      apply: (input) => run.repair('changeCancelFee', input),
    },
    [REPAIR_APPROVAL_KIND.undoHandover]: {
      amount: onTicket(billed),
      basis: onTicket(ticketBasis),
      blocked: stepBlocked((t) =>
        demoStep('undoHandover', { ...t, at: facts.now(), claimed: facts.claimed(t.id) }),
      ),
      apply: (input) => run.repair('undoHandover', input),
    },
    [REPAIR_APPROVAL_KIND.payLater]: {
      amount: onTicket((t, input) =>
        readyToCollect(t)
          ? Math.max(0, handoverBalance(t, money(t.id), []) - Number(input['paidNow'] ?? 0))
          : null,
      ),
      basis: onTicket(ticketBasis),
      subject: onTicket((t) =>
        handoverSubjectOf(t.ticketNumber, facts.sales().handoverBon(t.customerId, t.id)),
      ),
    },
    [REPAIR_APPROVAL_KIND.freeHandover]: {
      amount: onTicket((t) =>
        t.location === 'in_store' && freeHandoverNeedsOwner(t) ? facts.listPrice(t) : null,
      ),
      basis: onTicket(ticketBasis),
    },
    [REPAIR_APPROVAL_KIND.downPayment]: {
      amount: onTicket(downPaymentTakenOff),
      basis: onTicket((t) =>
        [ticketBasis(t), ...livePayments(t.id).map((entry) => entry.id)].join('|'),
      ),
      apply: (input) => run.repair('correctDownPayment', input),
    },
    [MONEY_APPROVAL_KIND.voidPayment]: {
      amount: (input) => livePayment(input)?.amount ?? null,
      counted: (input) => {
        const entry = livePayment(input);
        return entry === null ? 0 : facts.ledger().takenOff.byVoid(entry);
      },
      basis: (input) => {
        const entry = livePayment(input);
        const { id } = documentOf(input);
        return entry === null ? null : voidBasis(entry.id, entry.amount, money(id)?.balance ?? 0);
      },
      subject: documentSubject,
      apply: ({ entryId, reason }) => run.money('voidPayment', { entryId, reason }),
    },
    [MONEY_APPROVAL_KIND.refund]: {
      amount: askedAmount,
      counted: (input) => {
        const document = documentOf(input);
        const amount = Number(input['amount']);
        const credit = Math.max(0, -(money(document.id)?.balance ?? 0));
        return facts.ledger().takenOff.by(document, {
          reduced: Math.max(0, amount - credit),
          refund: { account: String(input['account']), amount },
        });
      },
      basis: (input) => {
        const account = String(input['account']);
        return account !== CASH_ACCOUNT && facts.methodName(account) !== input['methodLabel']
          ? null
          : documentBasis(documentOf(input));
      },
      subject: documentSubject,
      apply: ({ document, account, amount, reason, reference }) =>
        run.money('refund', { document, account, amount, reason, reference }),
    },
    [MONEY_APPROVAL_KIND.reduceCharge]: {
      amount: askedAmount,
      counted: (input) =>
        facts.ledger().takenOff.by(documentOf(input), { reduced: Number(input['amount']) }),
      basis: (input) => documentBasis(documentOf(input)),
      subject: documentSubject,
      apply: (input) => run.money('reduceCharge', input),
    },
    [MONEY_APPROVAL_KIND.cashOut]: {
      amount: (input) => (cashOutOpen(input) ? Number(input['amount']) : null),
      basis: (input) => (cashOutOpen(input) ? `${String(input['entryId'])}|open` : null),
    },
    [SALES_APPROVAL_KIND.discount]: {
      amount: (input) => (discountOpen(input) ? Number(input['discount']) : null),
      basis: (input) => (discountOpen(input) ? `${String(input['saleId'])}|open` : null),
    },
    [SALES_APPROVAL_KIND.cancel]: {
      amount: leftOf,
      counted: (input) => offSale(input, leftOf(input)),
      basis: (input) => {
        const sale = standing(input);
        return sale === null
          ? null
          : `${String(input['saleId'])}|standing|${String(sale.returned)}`;
      },
      subject: (input) => facts.sales().subject(input),
      apply: (input) => run.sales('cancelSale', input),
    },
    [SALES_APPROVAL_KIND.return]: {
      amount: (input) => facts.sales().returnable(input),
      counted: (input) => offSale(input, facts.sales().returnable(input)),
      basis: (input) => {
        const sale = standing(input);
        return sale === null || facts.sales().returnable(input) === null
          ? null
          : `${String(input['saleId'])}|${String(sale.returned)}`;
      },
      subject: (input) => facts.sales().subject(input),
      apply: (input) => run.sales('returnSale', input),
    },
    [PAY_APPROVAL_KIND.advance]: {
      amount: (input) => Number(input['amount']),
      counted: (input) => facts.kasbon(String(input['userId'])) + Number(input['amount']),
      basis: (input) => {
        const userId = String(input['userId']);
        return `${userId}|${String(facts.kasbon(userId))}`;
      },
      apply: (input) => run.pay('giveAdvance', input),
    },
    [PAY_APPROVAL_KIND.clockCorrection]: {
      amount: () => 0,
      basis: (input) => {
        const clock = clockOf(input);
        return clockCorrectionBasis(
          clock,
          facts.clocksOf(clock.userId),
          facts.clocksAdded(clock.userId, clock.kind),
        );
      },
      subject: (input) => {
        const clock = clockOf(input);
        return { label: clocksBeside(facts.clocksOf(clock.userId), clock), lines: [] };
      },
      blocked: (input) => {
        const clock = clockOf(input);
        return clockBlocked(clock, facts.clocksOf(clock.userId), facts.now());
      },
      apply: (input) => run.pay('correctClock', input),
    },
  };
}
