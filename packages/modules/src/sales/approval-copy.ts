// How a sale's requests read to whoever decides them (approvals' `ApprovalDescription`): a
// discount by the cart's total and what the customer would pay; a cancel or a return by the sale's
// number, a return with each piece by name. The counter's reason shows with every request.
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
      title:
        row.subject === null
          ? tsales('sales.discount.cancelTitle', { total: formatMoney(row.amount) })
          : tsales('sales.discount.cancelTitleOf', { number: row.subject.label }),
      amount: formatMoney(row.amount),
      notes: [],
    };
  }
  if (row.kind === SALES_APPROVAL_KIND.return) {
    const lines = Array.isArray(row.input['lines']) ? row.input['lines'] : [];
    const pieces = lines.reduce(
      (sum: number, line: unknown) => sum + Number((line as { qty?: unknown } | null)?.qty ?? 0),
      0,
    );
    // The sale by its number and each piece by name, so the approver knows what comes back.
    const subject = row.subject;
    return {
      title:
        subject === null
          ? tsales('sales.return.approvalTitle', { count: pieces })
          : tsales('sales.return.approvalTitleOf', { count: pieces, number: subject.label }),
      amount: formatMoney(row.amount),
      notes: (subject?.lines ?? []).map((line) =>
        tsales(line.damaged ? 'sales.return.lineDamaged' : 'sales.return.line', {
          qty: line.qty,
          name: line.name,
        }),
      ),
    };
  }
  const total = Number(row.input['total'] ?? 0);
  return {
    title: tsales('sales.discount.approvalTitle', { total: formatMoney(total) }),
    amount: formatMoney(row.amount),
    notes: [tsales('sales.discount.approvalAfter', { amount: formatMoney(total - row.amount) })],
  };
}
