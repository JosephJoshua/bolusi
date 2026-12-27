// A payment of a sale someone asked to have cancelled (money/void-ask.tsx) stands until an owner
// answers. The sale says so, the same on the phone and the PC, and whoever asked takes it back there.
import { formatMoney } from '@bolusi/i18n';

import { APPROVAL_PERMISSION } from '../approvals/constants.js';
import { useWithdrawRequest } from '../approvals/decide.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { answerableAsk } from '../approvals/standing.js';
import { MONEY_APPROVAL_KIND } from '../money/constants.js';
import { accountLabel } from '../money/kas.js';
import { useMoneyQuery, useMoneyRuntime } from '../money/runtime.js';
import { SALES_DOCUMENT_KIND } from './constants.js';
import { tsales } from './i18n.js';

export interface PaymentCancelAsk {
  readonly id: string;
  readonly message: string;
  /** Takes back this person's ask; undefined on another's. */
  readonly onWithdraw: (() => void) | undefined;
}

export interface PaymentCancelAsks {
  /** The cancels waiting for an answer, oldest first. */
  readonly waiting: readonly PaymentCancelAsk[];
  readonly withdraw: ReturnType<typeof useWithdrawRequest>;
}

export function usePaymentCancelAsks(saleId: string): PaymentCancelAsks {
  const money = useMoneyRuntime();
  const sees = money.approvals.hasPermission(APPROVAL_PERMISSION.use);
  const withdraw = useWithdrawRequest(money.approvals, MONEY_APPROVAL_KIND.voidPayment);
  const read = useMoneyQuery(
    async (rt) => {
      if (!sees) return [];
      const requests = (await rt.approvals.query('approvalRequests', { targetId: saleId })).rows;
      const waiting = requests
        .filter((row) => row.kind === MONEY_APPROVAL_KIND.voidPayment && row.status === 'waiting')
        .reverse();
      if (waiting.length === 0) return [];
      const [document, accounts, drawers] = await Promise.all([
        rt.query('documentMoney', { kind: SALES_DOCUMENT_KIND, id: saleId }),
        rt.query('paymentAccounts', { includeInactive: true }),
        rt.query('drawers', { includeInactive: true }),
      ]);
      return waiting.map((request) => {
        const entry = document.rows[0]?.entries.find((row) => row.id === request.input['entryId']);
        return {
          request,
          method: accountLabel(entry?.account ?? '', accounts.rows, drawers.rows),
        };
      });
    },
    `paymentCancelAsks:${saleId}:${String(sees)}`,
  );
  const rows = read.status === 'ready' ? read.data : [];
  const message = (request: ApprovalRow, method: string): string =>
    tsales(
      answerableAsk([request], request.kind, money.limitOf) === null
        ? 'sales.history.detail.paymentCancelWaiting'
        : 'sales.history.detail.paymentCancelAnswer',
      { method, amount: formatMoney(request.amount) },
    );
  return {
    waiting: rows.map(({ request, method }) => ({
      id: request.id,
      message: message(request, method),
      onWithdraw:
        !request.mine || withdraw.runner.busy
          ? undefined
          : () => withdraw.ask({ id: request.id, status: 'waiting', amount: request.amount }),
    })),
    withdraw,
  };
}
