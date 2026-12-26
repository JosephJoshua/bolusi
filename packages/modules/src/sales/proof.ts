// Proof that money changed hands with no sale of its own: "Titipan" left or given back, and one
// payment over what a customer owed. The same facts as a slip for the receipt printer and as a
// WhatsApp message, read back from Kas, so it says what was recorded. A sale's payments, returns
// and refunds are on its own receipt (receipt.ts).
import type { PrintHeader, ReceiptDocument } from '@bolusi/core';
import { formatMoney } from '@bolusi/i18n';

import { paperDateTime } from '../screen-kit/paper-dates.js';
import { tsales } from './i18n.js';

/** Money left as Titipan, as a DP for a penawaran, given back from it, or paid towards debts. */
export type ProofKind = 'depositTaken' | 'downPayment' | 'depositBack' | 'debtPaid';

export interface MoneyProof {
  readonly kind: ProofKind;
  readonly at: number;
  /** Who recorded it; null when this device does not know them. */
  readonly byName: string | null;
  readonly customerName: string;
  /** What was paid towards, each with its part; empty for Titipan. */
  readonly debts: readonly { readonly label: string; readonly amount: number }[];
  readonly payments: readonly { readonly method: string; readonly amount: number }[];
  readonly amount: number;
  /** Left in their Titipan, still owed on what was paid, or still to pay on the penawaran. */
  readonly left: number;
}

interface ProofRow {
  readonly key: string;
  readonly label: string;
  readonly value: number;
}

export function proofTitle(kind: ProofKind): string {
  return tsales(`sales.proof.title.${kind}`);
}

const LEFT_KEY = {
  depositTaken: 'sales.proof.balance',
  downPayment: 'sales.downPayment.left',
  depositBack: 'sales.receipt.depositLeft',
  debtPaid: 'sales.proof.owed',
} as const;

/** What was paid with, then what is left. */
export function proofRows(proof: MoneyProof): readonly ProofRow[] {
  return [
    ...proof.payments.map((payment) => ({
      key: `paid:${payment.method}`,
      // Under the debts it paid, a bare method would read as one more of them.
      label:
        proof.debts.length > 0
          ? tsales('sales.proof.paidBy', { method: payment.method })
          : payment.method,
      value: payment.amount,
    })),
    {
      key: 'left',
      label: tsales(LEFT_KEY[proof.kind]),
      value: proof.left,
    },
  ];
}

export function proofReceipt(proof: MoneyProof, header: PrintHeader): ReceiptDocument {
  const title = proofTitle(proof.kind);
  return {
    jobName: `${title} ${proof.customerName}`,
    header,
    meta: [
      { label: tsales('sales.receipt.date'), value: paperDateTime(proof.at) },
      ...(proof.byName === null
        ? []
        : [{ label: tsales('sales.receipt.seller'), value: proof.byName }]),
      { label: tsales('sales.receipt.customer'), value: proof.customerName },
    ],
    items:
      proof.debts.length === 0
        ? [{ name: title, detail: '', amount: formatMoney(proof.amount) }]
        : proof.debts.map((debt) => ({
            name: debt.label,
            detail: '',
            amount: formatMoney(debt.amount),
          })),
    totals: [
      ...(proof.debts.length === 0
        ? []
        : [{ label: title, amount: formatMoney(proof.amount), strong: true }]),
      ...proofRows(proof).map((row) => ({ label: row.label, amount: formatMoney(row.value) })),
    ],
    footer: [tsales('sales.receipt.thanks')],
  };
}

export function proofMessage(proof: MoneyProof, storeName: string): string {
  return [
    tsales('sales.receipt.greeting', { name: proof.customerName }),
    tsales(`sales.proof.message.${proof.kind}`, {
      amount: formatMoney(proof.amount),
      store: storeName,
    }),
    paperDateTime(proof.at),
    '',
    ...proof.debts.map((debt) => `${debt.label}: ${formatMoney(debt.amount)}`),
    ...proofRows(proof).map((row) => `${row.label}: ${formatMoney(row.value)}`),
    '',
    tsales('sales.receipt.thanks'),
  ].join('\n');
}
