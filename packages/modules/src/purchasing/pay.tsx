// Paying a supplier and cancelling a payment, the same on the phone and the PC: the form's state,
// where the money may come from, and the commands. The screens only lay it out.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import type { BillDetailRow } from './bills/queries.js';
import {
  payAboveBalance,
  payAmount,
  payDraftOf,
  payGap,
  payInput,
  paysByBank,
  severalDrawers,
  sourceLabel,
  startingSource,
  type PayDraft,
} from './payments/pay-form.js';
import type { PaymentRow, PaymentSourceRow } from './payments/queries.js';
import { tp } from './i18n.js';
import { usePurchasingQuery, usePurchasingRuntime } from './runtime.js';

export interface PayForm {
  readonly draft: PayDraft;
  readonly setDraft: (draft: PayDraft) => void;
  /** Whether the form holds anything a close would lose. */
  readonly dirty: boolean;
  readonly sources: QueryState<readonly PaymentSourceRow[]>;
  readonly retrySources: () => void;
  /** What still has to be filled in, as the screen says it over the button. */
  readonly gap: string | null;
  /** Nothing stands in the way of saving it. */
  readonly ready: boolean;
  /** The drawer paid from holds less than the amount, and what to do: said under the source. */
  readonly short: string | null;
  /** The amount typed, or null while there is none. */
  readonly amount: number | null;
  /** More than is left on the bill: the rest becomes the supplier's credit. */
  readonly above: boolean;
  /** Paid by bank transfer, which takes a reference. */
  readonly bank: boolean;
  readonly runner: ActionRunner;
  readonly save: () => void;
}

/** Paying one bill of a supplier. */
export function usePayForm(bill: BillDetailRow, onDone: () => void): PayForm {
  const runtime = usePurchasingRuntime();
  return usePaymentForm(
    bill,
    (draft, bank) => runtime.run('paySupplier', payInput(draft, bill, bank)),
    onDone,
  );
}

/** Paying a Gudang what the store owes it (gudang/): the same form, its own command. */
export function useGudangPayForm(
  account: { readonly gudangId: string; readonly owed: number },
  onDone: () => void,
): PayForm {
  const runtime = usePurchasingRuntime();
  return usePaymentForm(
    { balance: Math.max(0, account.owed) },
    (draft, bank) => {
      const input = payInput(draft, { id: '', supplierId: '' }, bank);
      return runtime.run('payGudang', {
        gudangId: account.gudangId,
        amount: input.amount,
        source: input.source,
        reference: input.reference,
        note: null,
      });
    },
    onDone,
  );
}

/**
 * Paying a supplier what is owed for Titip jual: a payment that says so and names no bill, the
 * only money that pays Titip jual (payments/balances.ts).
 */
export function useConsignmentPayForm(
  owed: { readonly supplierId: string; readonly owed: number },
  onDone: () => void,
): PayForm {
  const runtime = usePurchasingRuntime();
  return usePaymentForm(
    { balance: Math.max(0, owed.owed) },
    (draft, bank) =>
      runtime.run('paySupplier', {
        ...payInput(draft, { id: '', supplierId: owed.supplierId }, bank),
        billId: null,
        consignment: true,
      }),
    onDone,
  );
}

/**
 * The payment form for what is owed (`balance`): how much, from where, and a bank transfer's
 * reference. `submit` runs the command that records it.
 */
function usePaymentForm(
  owed: { readonly balance: number },
  submit: (draft: PayDraft, bank: boolean) => Promise<unknown>,
  onDone: () => void,
): PayForm {
  const runner = useActionRunner();
  const [from] = useState<PayDraft>(() => payDraftOf(owed));
  const [typed, setTyped] = useState<PayDraft>(from);
  const [picked, setPicked] = useState(false);
  const [nonce, setNonce] = useState(0);
  const sources = usePurchasingQuery(
    async (rt) => (await rt.query('paymentSources', {})).rows,
    `paymentSources:${String(nonce)}`,
  );
  // Until the payer picks, it starts from a source that can cover the amount (a drawer holding
  // enough, else the bank or the owner), so it never opens blocked by an empty drawer.
  const offered = sources.status === 'ready' ? sources.data : null;
  const start = offered === null ? null : startingSource(offered, payAmount(typed));
  const draft =
    offered === null ||
    start === null ||
    (picked && offered.some((row) => row.source === typed.source))
      ? typed
      : { ...typed, source: start };
  const amount = payAmount(draft);
  const bank = paysByBank(draft, offered ?? []);
  // Out of a drawer, no more than its book says is in it, as the command checks again.
  const paidFrom = offered?.find((row) => row.source === draft.source);
  const missing = payGap(draft);
  const short =
    paidFrom?.balance !== null &&
    paidFrom?.balance !== undefined &&
    amount !== null &&
    amount > paidFrom.balance
      ? tp(
          (offered ?? []).length > 1
            ? 'purchasing.pay.aboveDrawer'
            : 'purchasing.pay.aboveOnlyDrawer',
          {
            drawer: sourceLabel(paidFrom, severalDrawers(offered ?? [])),
            amount: formatMoney(Math.max(0, paidFrom.balance)),
          },
        )
      : null;
  const gap = missing === null ? null : tp(missing);
  const ready = gap === null && short === null;
  return {
    draft,
    setDraft: (next) => {
      if (next.source !== draft.source) setPicked(true);
      setTyped(next);
    },
    dirty: JSON.stringify(typed) !== JSON.stringify(from),
    sources,
    retrySources: () => setNonce((n) => n + 1),
    gap,
    ready,
    short,
    amount,
    above: payAboveBalance(draft, owed),
    bank,
    runner,
    save: () => {
      if (!ready) return;
      void runner
        .run(() => submit(draft, bank))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

export interface VoidPaymentForm {
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  readonly ready: boolean;
  readonly runner: ActionRunner;
  readonly save: () => void;
}

export function useVoidPayment(
  payment: Pick<PaymentRow, 'id'>,
  onDone: () => void,
  command: 'voidSupplierPayment' | 'voidGudangPayment' = 'voidSupplierPayment',
): VoidPaymentForm {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  const ready = reason.trim() !== '';
  return {
    reason,
    setReason,
    ready,
    runner,
    save: () => {
      if (!ready) return;
      void runner
        .run(() => runtime.run(command, { paymentId: payment.id, reason }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}
