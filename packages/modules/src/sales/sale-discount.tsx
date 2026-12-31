// A discount on the cart, the same on the phone and the PC: an amount off the whole sale with a
// reason. Within the seller's own price drop limit it comes off at once; beyond it (or for the
// counter, which holds no discount of its own) the cart asks an owner or a Manajer first
// ("Minta persetujuan"), under the cart's own id, and comes off once approved. The server judges
// the sale the same way (rules.ts, `requireDiscountAllowed`).
import type { LimitRoom } from '@bolusi/core';
import { limitLine } from '../approvals/copy.js';

import type { ApprovalRow } from '../approvals/queries.js';
import { useMoneyQuery, useMoneyRuntime } from '../money/runtime.js';
import { asksApproval } from '../repair/flows.js';
import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';
import { tsales } from './i18n.js';
import { MAX_DISCOUNT_REASON, SALES_APPROVAL_KIND, SALES_PERMISSION } from './constants.js';
import { useSalesRuntime } from './runtime.js';

/** What the counter typed: an amount and why. */
export interface DiscountDraft {
  readonly amount: number | null;
  readonly reason: string;
}

export const NO_DISCOUNT: DiscountDraft = { amount: null, reason: '' };

/**
 * Where a typed discount stands: nothing typed; not complete yet; the seller's own; beyond them and
 * not asked; asked and waiting; approved; or turned down.
 */
export type DiscountStatus =
  | 'none'
  | 'incomplete'
  | 'tooLarge'
  | 'own'
  | 'quoted'
  | 'ask'
  | 'waiting'
  | 'approved'
  | 'rejected';

/**
 * The discount a quote the cart was made from still holds ("Penawaran"): up to that much, on a cart
 * no smaller than it was weighed against. The server judges it the same (rules.ts `quoteHeld`).
 */
export interface QuotedDiscount {
  readonly amount: number;
  /** The quote's lines less pakets, before its discount. */
  readonly gross: number;
}

export interface SaleDiscount {
  readonly draft: DiscountDraft;
  readonly setAmount: (amount: number | null) => void;
  readonly setReason: (reason: string) => void;
  readonly clear: () => void;
  readonly status: DiscountStatus;
  /** What comes off the total now: the amount once it is the seller's own or approved, else 0. */
  readonly applied: number;
  /** The seller's own limit while they are limited (a Manajer); null for owners and the counter. */
  readonly limit: LimitRoom | null;
  /** Whether the seller may give any discount without asking. */
  readonly holds: boolean;
  /** The approver's note on a request turned down. */
  readonly note: string | null;
  /** Who decided the last request, for the line under it. */
  readonly decidedBy: string | null;
  readonly runner: ActionRunner;
  /** "Minta persetujuan": asks for this cart's discount. */
  readonly ask: () => void;
  /** Whether asking is the cart's next step: then it takes the place of saving the sale. */
  readonly needsAsk: boolean;
  /** Whether the amount and reason stand as they are: asked and waiting, or approved. */
  readonly settled: boolean;
}

/** Discounts are typed as whole rupiah, never as much as the sale. */
function complete(draft: DiscountDraft): boolean {
  return draft.amount !== null && draft.amount > 0 && draft.reason.trim() !== '';
}

type Asked = Pick<ApprovalRow, 'status' | 'input'>;

/**
 * Whether a request covers what is typed: not one for less, nor one weighed against a bigger cart
 * than this one now (goods taken off since).
 */
function covers({ input }: Asked, amount: number | null, gross: number | null): boolean {
  return (
    Number(input['discount'] ?? 0) >= (amount ?? 0) &&
    (gross === null || Number(input['total'] ?? 0) <= gross)
  );
}

/**
 * The request this cart's discount stands on, whoever asked it, from the cart's rows newest first:
 * an approved one that covers what is typed, else the newest. One a colleague was given on the
 * shift before counts for the same cart, as the rules judge it.
 */
export function discountRequest<Row extends Asked & Pick<ApprovalRow, 'kind'>>(
  rows: readonly Row[],
  amount: number | null,
  gross: number | null,
): Row | null {
  const asked = rows.filter((row) => row.kind === SALES_APPROVAL_KIND.discount);
  return (
    asked.find((row) => row.status === 'approved' && covers(row, amount, gross)) ?? asked[0] ?? null
  );
}

export function discountStatus(
  draft: DiscountDraft,
  gross: number | null,
  own: { readonly holds: boolean; readonly limit: number | null },
  request: Asked | null,
  quoted: QuotedDiscount | null = null,
): DiscountStatus {
  if (draft.amount === null && draft.reason.trim() === '') return 'none';
  if (gross !== null && draft.amount !== null && draft.amount >= gross) return 'tooLarge';
  if (!complete(draft)) return 'incomplete';
  const amount = draft.amount!;
  if (!asksApproval(own.holds, own.limit, amount)) return 'own';
  if (quoted !== null && gross !== null && amount <= quoted.amount && gross >= quoted.gross) {
    return 'quoted';
  }
  // One that covers none of it is asked again.
  if (request === null || !covers(request, amount, gross)) return 'ask';
  if (request.status === 'approved') return 'approved';
  if (request.status === 'waiting') return 'waiting';
  return request.status === 'rejected' ? 'rejected' : 'ask';
}

export function useSaleDiscount(options: {
  readonly draft: DiscountDraft;
  readonly onDraft: (draft: DiscountDraft) => void;
  /** The cart at its prices, before the discount; null while prices load. */
  readonly gross: number | null;
  /** The cart's id, minted the first time it is needed; the sale takes it. */
  readonly cartId: () => string;
  /** The cart's id once minted, to read its requests by. */
  readonly knownCartId: string | null;
  /** A quote the cart was made from, while it holds. */
  readonly quoted?: QuotedDiscount | null | undefined;
}): SaleDiscount {
  const sales = useSalesRuntime();
  const money = useMoneyRuntime();
  const runner = useActionRunner();
  const { draft, onDraft, gross, knownCartId } = options;
  const holds = sales.hasPermission(SALES_PERMISSION.discount);
  const limit = holds ? sales.roomOf(SALES_PERMISSION.discount, knownCartId) : null;
  const requests = useMoneyQuery(
    async (rt): Promise<readonly ApprovalRow[]> =>
      knownCartId === null
        ? []
        : (await rt.approvals.query('approvalRequests', { targetId: knownCartId })).rows,
    `saleDiscountAsks:${knownCartId ?? ''}`,
  );
  const request = discountRequest(
    requests.status === 'ready' ? requests.data : [],
    draft.amount,
    gross,
  );
  const status = discountStatus(
    draft,
    gross,
    { holds, limit: limit?.amount ?? null },
    request,
    options.quoted ?? null,
  );
  const applied =
    status === 'own' || status === 'approved' || status === 'quoted' ? (draft.amount ?? 0) : 0;
  return {
    draft,
    setAmount: (amount) => onDraft({ ...draft, amount }),
    setReason: (reason) => onDraft({ ...draft, reason: reason.slice(0, MAX_DISCOUNT_REASON) }),
    clear: () => {
      onDraft(NO_DISCOUNT);
      runner.clearError();
    },
    status,
    applied,
    limit: holds ? limit : null,
    holds,
    note: status === 'rejected' ? (request?.note ?? null) : null,
    decidedBy: request?.decidedByName ?? null,
    runner,
    needsAsk: status === 'ask' || status === 'rejected',
    settled: status === 'waiting' || status === 'approved' || status === 'quoted',
    ask: () => {
      if (status !== 'ask' && status !== 'rejected') return;
      if (gross === null || draft.amount === null) return;
      const saleId = options.cartId();
      void runner.run(() =>
        money.approvals.run('requestApproval', {
          kind: SALES_APPROVAL_KIND.discount,
          input: { saleId, total: gross, discount: draft.amount },
          reason: draft.reason.trim(),
        }),
      );
    },
  };
}

/**
 * The line under the discount fields, the same on the phone and the PC: the seller's limit, what
 * asking means, or how the request stands. Null when there is nothing to say.
 */
export function discountStatusLine(
  discount: Pick<SaleDiscount, 'status' | 'limit' | 'holds' | 'note' | 'decidedBy'>,
): { readonly text: string; readonly tone: 'muted' | 'warning' } | null {
  const limit =
    discount.limit === null
      ? null
      : limitLine(discount.limit, (amount) => tsales('sales.discount.limit', { amount }));
  switch (discount.status) {
    case 'tooLarge':
      return { text: tsales('sales.discount.tooLarge'), tone: 'warning' };
    case 'ask':
    case 'waiting':
      // The bar under the cart says it, beside "Minta persetujuan".
      return limit === null ? null : { text: limit, tone: 'muted' };
    case 'quoted':
      return { text: tsales('sales.discount.quoted'), tone: 'muted' };
    case 'approved':
      return {
        text:
          discount.decidedBy === null
            ? tsales('sales.discount.approvedNoName')
            : tsales('sales.discount.approved', { name: discount.decidedBy }),
        tone: 'muted',
      };
    case 'rejected':
      return {
        text:
          discount.note === null
            ? tsales('sales.discount.rejectedNoNote')
            : tsales('sales.discount.rejected', { note: discount.note }),
        tone: 'warning',
      };
    default:
      return limit === null ? null : { text: limit, tone: 'muted' };
  }
}

/** A discount asked and still waiting: what it would take off once approved; 0 otherwise. */
export function pendingDiscount(discount: Pick<SaleDiscount, 'status' | 'draft'>): number {
  return discount.status === 'waiting' ? (discount.draft.amount ?? 0) : 0;
}
