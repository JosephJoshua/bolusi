// How a kasbon request reads to the owner deciding it (approvals' `ApprovalDescription`): who it
// is for, how much, how much comes off each month, and what it is for.
import { formatMoney } from '@bolusi/i18n';

import type { ApprovalDescription } from '../approvals/copy.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { PAY_APPROVAL_KIND } from './constants.js';
import { tpay } from './i18n.js';

export function isPayApproval(row: ApprovalRow): boolean {
  return row.kind === PAY_APPROVAL_KIND.advance;
}

export function describePayApproval(row: ApprovalRow): ApprovalDescription {
  const input = row.input;
  return {
    title: tpay('pay.approval.title', { name: row.targetName ?? '–' }),
    amount: formatMoney(row.amount),
    notes: [
      tpay('pay.approval.installment', { amount: formatMoney(Number(input['installment'] ?? 0)) }),
      tpay('pay.approval.reason', { reason: String(input['reason'] ?? '') }),
    ],
  };
}
