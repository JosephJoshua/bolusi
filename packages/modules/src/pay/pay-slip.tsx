// "Slip gaji": one month's pay as it was handed over, on paper or as a PDF. It carries only what was
// really paid or held back. A part that was nothing (no BPJS, no PPh 21, no kasbon) is not on it:
// nobody is made to look registered, or not registered, for something the store does not do.
import type { PrintDocument, PrintHeader } from '@bolusi/core';
import { formatMoney } from '@bolusi/i18n';

import { paperDate } from '../screen-kit/paper-dates.js';
import { tpay } from './i18n.js';
import type { PayoutRow } from './queries.js';
import { monthText, payoutParts } from './statement-view.js';

export interface PaySlip {
  readonly payout: PayoutRow;
  readonly personName: string;
  /** Who paid it out; null for someone this device does not know. */
  readonly paidByName: string | null;
  /** The drawer or account it left from, by name. */
  readonly accountName: string;
}

export function paySlipDocument(slip: PaySlip, header: PrintHeader): PrintDocument {
  const { payout, personName } = slip;
  const month = monthText(payout.month);
  return {
    jobName: tpay('pay.slip.jobName', { name: personName, month }),
    header,
    title: tpay('pay.slip.paper'),
    reference: month,
    meta: [],
    blocks: [
      {
        kind: 'fields',
        fields: [
          { label: tpay('pay.slip.name'), value: personName },
          { label: tpay('pay.slip.paidAt'), value: paperDate(payout.createdAt) },
          { label: tpay('pay.slip.account'), value: slip.accountName },
        ],
      },
      { kind: 'heading', text: tpay('pay.slip.parts') },
      {
        kind: 'amounts',
        rows: payoutParts(payout).map(({ label, amount }) => ({
          label,
          amount: formatMoney(amount),
        })),
        totals: [
          {
            label: tpay('pay.slip.received'),
            amount: formatMoney(payout.paid),
            strong: true,
          },
        ],
      },
      ...(payout.note === null
        ? []
        : [{ kind: 'paragraph' as const, text: tpay('pay.slip.note', { note: payout.note }) }]),
    ],
    aside: [],
    closing: [
      {
        kind: 'signatures',
        slots: [
          { role: tpay('pay.slip.receivedBy'), name: personName, image: null },
          { role: tpay('pay.slip.paidBy'), name: slip.paidByName, image: null },
        ],
      },
    ],
    copies: [],
  };
}
