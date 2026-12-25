// How a sale's requests read to whoever decides them (approvals' `ApprovalDescription`): a
// discount by the cart's total and what the customer would pay; a cancel or a return by the sale's
// number, with each piece that comes back by name, the customer and how much only lowers their
// bon. The counter's reason shows with every request.
import { formatMoney } from '@bolusi/i18n';

import type { ApprovalDescription } from '../approvals/copy.js';
import type { ApprovalSubject } from '../approvals/kinds.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { SALES_APPROVAL_KIND } from './constants.js';
import { tsales } from './i18n.js';
import { returnSplit } from './returns.js';

export function isSalesApproval(row: Pick<ApprovalRow, 'kind'>): boolean {
  return (
    row.kind === SALES_APPROVAL_KIND.discount ||
    row.kind === SALES_APPROVAL_KIND.cancel ||
    row.kind === SALES_APPROVAL_KIND.return
  );
}

/**
 * Whom a cancel or return is for, and where its amount goes: first off what the customer still owes
 * on bon, the rest back to them. The approver sees the split, not just one amount.
 */
function moneyNotes(subject: ApprovalSubject | null, amount: number): string[] {
  if (subject === null) return [];
  const notes: string[] = [];
  if (subject.customer !== undefined && subject.customer !== null) {
    notes.push(tsales('sales.approval.customer', { name: subject.customer }));
  }
  // With no bon left on the sale the whole amount goes back, as the amount already says.
  const { reduces, refunds } = returnSplit(amount, subject.owed ?? 0);
  if (reduces === 0) return notes;
  notes.push(tsales('sales.approval.reduces', { amount: formatMoney(reduces) }));
  if (refunds > 0) notes.push(tsales('sales.approval.refunds', { amount: formatMoney(refunds) }));
  return notes;
}

/** The most kinds of goods a request names before it counts the rest. */
const PIECES_NAMED = 5;

/** The pieces a request takes back, by name, so the approver knows what comes back. */
function pieceNotes(subject: ApprovalSubject | null): string[] {
  const lines = subject?.lines ?? [];
  const named = lines.length <= PIECES_NAMED + 1 ? lines : lines.slice(0, PIECES_NAMED);
  return [
    ...named.map((line) =>
      tsales(line.damaged ? 'sales.return.lineDamaged' : 'sales.return.line', {
        qty: line.qty,
        name: line.name,
      }),
    ),
    ...(named.length === lines.length
      ? []
      : [tsales('sales.return.moreLines', { count: lines.length - named.length })]),
  ];
}

export function describeSalesApproval(row: ApprovalRow): ApprovalDescription {
  if (row.kind === SALES_APPROVAL_KIND.cancel) {
    return {
      title:
        row.subject === null
          ? tsales('sales.discount.cancelTitle', { total: formatMoney(row.amount) })
          : tsales('sales.discount.cancelTitleOf', { number: row.subject.label }),
      amount: formatMoney(row.amount),
      notes: [...pieceNotes(row.subject), ...moneyNotes(row.subject, row.amount)],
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
      notes: [...pieceNotes(subject), ...moneyNotes(subject, row.amount)],
    };
  }
  const total = Number(row.input['total'] ?? 0);
  return {
    title: tsales('sales.discount.approvalTitle', { total: formatMoney(total) }),
    amount: formatMoney(row.amount),
    notes: [tsales('sales.discount.approvalAfter', { amount: formatMoney(total - row.amount) })],
  };
}
