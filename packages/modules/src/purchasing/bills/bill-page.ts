// One supplier bill's page, described once for the phone and the PC (screen-kit/record-page.ts):
// whose nota it is, when it is due, each part at its price and how it compares with its order, the
// total with the ongkir, what is paid and left, and what may be done with it.
import { formatDayInText, formatDayTimeInText, formatMoney } from '@bolusi/i18n';

import type {
  RecordAction,
  RecordBlock,
  RecordFact,
  RecordPage,
} from '../../screen-kit/record-page.js';
import { tp } from '../i18n.js';
import { billChip, paymentLine } from '../payments/pay-form.js';
import { paymentCancellable, type PaymentRow } from '../payments/queries.js';
import { billCheckKey, billLineHint, billLineText, dueText, notaText } from './bill-form.js';
import type { BillDetailRow } from './queries.js';

export type BillMove =
  | { readonly kind: 'pay' | 'edit' | 'void' }
  | { readonly kind: 'voidPayment'; readonly payment: PaymentRow };

/** What cancelling a bill does, and where the money already paid for it goes, a line each. */
export function voidBillLines(bill: Pick<BillDetailRow, 'payments'>): readonly string[] {
  const paid = bill.payments.reduce(
    (sum, payment) => (payment.voidedAt === null ? sum + payment.amount : sum),
    0,
  );
  return [
    tp('purchasing.bill.voidHint'),
    ...(paid === 0 ? [] : [tp('purchasing.bill.voidHintPaid', { amount: formatMoney(paid) })]),
  ];
}

/** `pays`: whether this person pays suppliers. `today`: the start of the store's day. */
export function billPage(
  bill: BillDetailRow,
  { pays, today }: { readonly pays: boolean; readonly today: number },
): RecordPage<BillMove> {
  const open = bill.status === 'open';
  const owing = open && bill.balance > 0;
  const check = open ? billCheckKey(bill.lines) : null;
  const chip = billChip(bill, today);
  // A nota from before Bolusi is cancelled and entered again, never edited.
  const editable = open && !bill.opening;
  const edit = (label: string): RecordAction<BillMove> => ({
    id: 'edit',
    label,
    icon: 'edit',
    move: { kind: 'edit' },
  });
  return {
    title: bill.supplierName,
    number: bill.billNumber,
    reference: notaText(bill),
    chip: { label: tp(chip.key), icon: chip.icon, tone: chip.tone },
    // What is still owed leads; a paid bill shows what it came to in the same place.
    lead: !open
      ? null
      : owing
        ? tp('purchasing.bill.balanceDue', { amount: formatMoney(bill.balance) })
        : tp('purchasing.bill.totalLine', { amount: formatMoney(bill.total) }),
    when: owing ? dueText(bill) : null,
    facts: billFacts(bill),
    warning: check === null ? null : { id: 'check', text: tp(check), action: null },
    primary:
      owing && pays
        ? { id: 'pay', label: tp('purchasing.pay.action'), icon: 'pay', move: { kind: 'pay' } }
        : null,
    secondary: owing && editable ? edit(tp('purchasing.action.edit')) : null,
    send: null,
    more: [],
    blocks: [partsBlock(bill), ...paymentBlocks(bill, pays)],
    recorded:
      bill.createdByName === null
        ? tp('purchasing.bill.recordedAt', { date: formatDayInText(bill.createdAt) })
        : tp('purchasing.bill.recorded', {
            name: bill.createdByName,
            date: formatDayInText(bill.createdAt),
          }),
    last: !open
      ? []
      : [
          // A paid bill is finished: correcting it waits down here, apart from the record.
          ...(!owing && editable ? [edit(tp('purchasing.bill.editTitle'))] : []),
          {
            id: 'void',
            label: tp('purchasing.bill.voidAction'),
            icon: 'cancel',
            danger: true,
            move: { kind: 'void' },
          },
        ],
  };
}

function billFacts(bill: BillDetailRow): readonly RecordFact[] {
  const facts: RecordFact[] = [];
  if (bill.orderNumber !== null) {
    facts.push({
      id: 'order',
      text: tp('purchasing.bill.order', { number: bill.orderNumber }),
      tone: 'muted',
    });
  }
  if (bill.note !== null) {
    facts.push({
      id: 'note',
      text: tp('purchasing.bill.noteLine', { note: bill.note }),
      tone: 'text',
    });
  }
  if (bill.status === 'open') return facts;
  if (bill.voidReason !== null) {
    facts.push({
      id: 'voided',
      text: tp('purchasing.bill.voidReasonLine', { reason: bill.voidReason }),
      tone: 'text',
    });
  }
  if (bill.voidedAt !== null) {
    const date = formatDayTimeInText(bill.voidedAt);
    facts.push({
      id: 'voidedAt',
      text:
        bill.voidedByName === null
          ? tp('purchasing.bill.voided', { date })
          : tp('purchasing.bill.voidedBy', { name: bill.voidedByName, date }),
      tone: 'muted',
    });
  }
  return facts;
}

function partsBlock(bill: BillDetailRow): RecordBlock<BillMove> {
  const open = bill.status === 'open';
  const adds = bill.charges !== 0 || bill.discount !== 0;
  return {
    kind: 'rows',
    id: 'lines',
    title: tp('purchasing.bill.lines'),
    rows: bill.lines.map((line) => ({
      id: `line.${line.itemId}`,
      title: line.name,
      detail:
        line.received !== null && line.ordered === null && line.received > 0
          ? `${billLineText(line)} · ${tp('purchasing.order.unordered')}`
          : billLineText(line),
      // A voided bill waits for nothing.
      warning: open ? billLineHint(line) : null,
      amount: line.amount,
    })),
    totals: [
      // The parts' sum only when there is more than one part to add up.
      ...(adds && bill.lines.length > 1
        ? [
            {
              id: 'parts',
              label: tp('purchasing.bill.subtotal'),
              amount: bill.total - bill.charges + bill.discount,
            },
          ]
        : []),
      ...(bill.charges === 0
        ? []
        : [
            {
              id: 'charges',
              label: tp(bill.opening ? 'purchasing.bill.openingAmount' : 'purchasing.bill.charges'),
              amount: bill.charges,
            },
          ]),
      ...(bill.discount === 0
        ? []
        : [{ id: 'discount', label: tp('purchasing.bill.discount'), amount: -bill.discount }]),
      {
        id: 'total',
        label: tp('purchasing.bill.total'),
        amount: bill.total,
        strong: true,
        struck: !open,
        ruled: adds,
      },
      ...(open && bill.paid > 0
        ? [
            { id: 'paid', label: tp('purchasing.bill.paid'), amount: bill.paid },
            {
              id: 'balance',
              label: tp('purchasing.bill.balance'),
              amount: bill.balance,
              strong: true,
            },
          ]
        : []),
    ],
  };
}

/** Its payments, cancelled ones struck through, and what the supplier's credit pays or gained. */
function paymentBlocks(bill: BillDetailRow, mayCancel: boolean): readonly RecordBlock<BillMove>[] {
  const blocks: RecordBlock<BillMove>[] = [];
  if (bill.payments.length > 0 || bill.fromCredit !== 0) {
    blocks.push({
      kind: 'rows',
      id: 'payments',
      title: tp('purchasing.pay.payments'),
      rows: [
        ...bill.payments.map((payment) => ({
          id: `payment.${payment.id}`,
          title: paymentLine(payment),
          detail:
            payment.voidedAt === null
              ? null
              : tp('purchasing.pay.voided', { reason: payment.voidReason ?? '' }),
          warning: null,
          amount: payment.amount,
          struck: payment.voidedAt !== null,
          action:
            mayCancel && paymentCancellable(payment)
              ? {
                  id: `payment.${payment.id}.void`,
                  label: tp('purchasing.pay.void'),
                  icon: 'undo' as const,
                  spoken: tp('purchasing.pay.voidLabel', {
                    amount: formatMoney(payment.amount),
                    date: formatDayInText(payment.createdAt),
                  }),
                  danger: true,
                  move: { kind: 'voidPayment' as const, payment },
                }
              : null,
        })),
        ...(bill.fromCredit === 0
          ? []
          : [
              {
                id: 'fromCredit',
                title: tp(
                  bill.fromCredit > 0 ? 'purchasing.bill.fromCredit' : 'purchasing.bill.givenBack',
                ),
                detail: null,
                warning: null,
                amount: bill.fromCredit,
              },
            ]),
      ],
      totals: [],
    });
  }
  if (bill.status !== 'open' && bill.payments.some((payment) => payment.voidedAt === null)) {
    blocks.push({ kind: 'text', id: 'paidToCredit', text: tp('purchasing.bill.paidToCredit') });
  }
  if (bill.status === 'open' && bill.supplierCredit > 0) {
    blocks.push({
      kind: 'text',
      id: 'credit',
      text: tp('purchasing.bill.credit', { amount: formatMoney(bill.supplierCredit) }),
    });
  }
  return blocks;
}
