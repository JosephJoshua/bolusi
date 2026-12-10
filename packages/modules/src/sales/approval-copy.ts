// How a sale's discount request reads to whoever decides it (approvals' `ApprovalDescription`):
// the cart's total, the amount off, and what the customer would pay. The counter's reason shows
// with every request.
import { formatMoney } from '@bolusi/i18n';

import type { ApprovalDescription } from '../approvals/copy.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { SALES_APPROVAL_KIND } from './constants.js';
import { tsales } from './i18n.js';

export function isSalesApproval(row: Pick<ApprovalRow, 'kind'>): boolean {
  return (
    row.kind === SALES_APPROVAL_KIND.discount ||
    row.kind === SALES_APPROVAL_KIND.cancel ||
    row.kind === SALES_APPROVAL_KIND.return
  );
}

export function describeSalesApproval(row: ApprovalRow): ApprovalDescription {
  if (row.kind === SALES_APPROVAL_KIND.cancel) {
    return {
      title: tsales('sales.discount.cancelTitle', { total: formatMoney(row.amount) }),
      amount: formatMoney(row.amount),
      notes: [],
    };
  }
  if (row.kind === SALES_APPROVAL_KIND.return) {
    const lines = Array.isArray(row.input['lines']) ? row.input['lines'] : [];
    const pieces = lines.reduce(
      (sum: number, line: unknown) =>
        sum + Number((line as { qty?: unknown } | null)?.qty ?? 0),
      0,
    );
    return {
      title: tsales('sales.return.approvalTitle', { count: pieces }),
      amount: formatMoney(row.amount),
      notes: [],
    };
  }
  const total = Number(row.input['total'] ?? 0);
  return {
    title: tsales('sales.discount.approvalTitle', { total: formatMoney(total) }),
    amount: formatMoney(row.amount),
    notes: [tsales('sales.discount.approvalAfter', { amount: formatMoney(total - row.amount) })],
  };
}
