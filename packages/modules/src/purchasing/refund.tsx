// "Terima uang dari supplier", the same on the phone and the PC: the supplier's credit, how much came
// back and into which drawer or bank account, and the command. The screens only lay it out.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import { groupedRupiah, parseRupiah } from '../shared/rupiah.js';
import { MAX_PAYMENT, PURCHASING_PERMISSION } from './constants.js';
import { tp } from './i18n.js';
import type { PaymentSourceRow } from './payments/queries.js';
import { usePurchasingQuery, usePurchasingRuntime } from './runtime.js';

/** Who may take a supplier's credit back as money: whoever pays suppliers and reads their bills. */
export function receivesSupplierRefunds(hasPermission: (permission: string) => boolean): boolean {
  return (
    hasPermission(PURCHASING_PERMISSION.paySuppliers) && hasPermission(PURCHASING_PERMISSION.bills)
  );
}

/** The store's credit with one supplier, for whoever may take it back; null for anyone else. */
export function useSupplierCredit(supplierId: string | null): number | null {
  const runtime = usePurchasingRuntime();
  const allowed = supplierId !== null && receivesSupplierRefunds((p) => runtime.hasPermission(p));
  const credit = usePurchasingQuery(
    async (rt) =>
      allowed ? ((await rt.query('supplierCredit', { supplierId })).rows[0]?.credit ?? 0) : 0,
    `supplierCredit:${supplierId ?? ''}:${String(allowed)}`,
  );
  return allowed && credit.status === 'ready' ? credit.data : null;
}

export interface SupplierRefundDraft {
  /** As typed, grouped ("250.000"). */
  readonly amount: string;
  /** A drawer's ref or `account:<id>`; '' until the sources are known. */
  readonly account: string;
  readonly reference: string;
}

export interface SupplierRefundForm {
  readonly draft: SupplierRefundDraft;
  readonly setDraft: (draft: SupplierRefundDraft) => void;
  readonly dirty: boolean;
  /** The drawers and bank accounts it may go into: never the owner's own money. */
  readonly sources: QueryState<readonly PaymentSourceRow[]>;
  readonly retrySources: () => void;
  readonly amount: number | null;
  /** Into a bank account, which takes a reference. */
  readonly bank: boolean;
  readonly gap: string | null;
  readonly runner: ActionRunner;
  readonly save: () => void;
}

/** The amount typed, or null while there is none. */
function typedAmount(text: string): number | null {
  const amount = parseRupiah(text, MAX_PAYMENT);
  return amount === null || amount === 0 ? null : amount;
}

const EMPTY: SupplierRefundDraft = { amount: '', account: '', reference: '' };

export function useSupplierRefund(
  supplierId: string,
  credit: number,
  onDone: () => void,
): SupplierRefundForm {
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  const [typed, setTyped] = useState<SupplierRefundDraft>(() => ({
    ...EMPTY,
    amount: groupedRupiah(String(credit)),
  }));
  const [nonce, setNonce] = useState(0);
  const sources = usePurchasingQuery(
    async (rt) => (await rt.query('paymentSources', {})).rows.filter((row) => row.kind !== 'owner'),
    `refundSources:${String(nonce)}`,
  );
  const offered = sources.status === 'ready' ? sources.data : [];
  // Until one is picked, the store's first drawer.
  const draft =
    typed.account === '' || !offered.some((row) => row.source === typed.account)
      ? { ...typed, account: offered[0]?.source ?? '' }
      : typed;
  const amount = typedAmount(draft.amount);
  const bank = offered.find((row) => row.source === draft.account)?.kind === 'bank';
  const gap =
    amount === null
      ? tp('purchasing.refund.amountFirst')
      : amount > credit
        ? tp('purchasing.refund.aboveCredit', { amount: formatMoney(credit) })
        : draft.account === ''
          ? tp('purchasing.refund.amountFirst')
          : null;
  return {
    draft,
    setDraft: setTyped,
    dirty: typed.reference !== '' || typedAmount(typed.amount) !== credit,
    sources,
    retrySources: () => setNonce((n) => n + 1),
    amount,
    bank,
    gap,
    runner,
    save: () => {
      if (gap !== null || amount === null) return;
      void runner
        .run(() =>
          runtime.run('receiveSupplierRefund', {
            supplierId,
            amount,
            account: draft.account,
            reference: bank ? draft.reference : '',
          }),
        )
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}
