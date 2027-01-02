// "Biaya toko" in Batas wewenang, shared by the phone and the PC: how much one person may spend on
// this store's costs in a day before a store owner has to approve it (rules.ts `costLimit`).
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import { tm } from './i18n.js';
import { useMoneyQuery, useMoneyRuntime } from './runtime.js';

/** The store's limit as saved; null while it is read. */
export function useCostLimit(): number | null {
  const read = useMoneyQuery(
    async (rt) => (await rt.query('costLimit', {})).rows[0]?.amount ?? null,
    'costLimit',
  );
  return read.status === 'ready' ? read.data : null;
}

/** What the amount typed does: up to it a person goes ahead, past it an owner approves first. */
export function costLimitMeaning(amount: number | null): string | undefined {
  if (amount === null) return undefined;
  return amount === 0
    ? tm('money.costLimit.meaningNone')
    : tm('money.costLimit.meaning', { amount: formatMoney(amount) });
}

export interface CostLimitForm {
  readonly runner: ActionRunner;
  /** Null while the field is empty, or before the saved amount is read. */
  readonly amount: number | null;
  readonly setAmount: (amount: number | null) => void;
  readonly dirty: boolean;
  /** What is wrong with the field, once a save was tried. */
  readonly error: string | undefined;
  /** Back to the saved amount. */
  readonly discard: () => void;
  /** Whether it is saved now: at once when nothing changed. */
  readonly save: () => Promise<boolean>;
}

/** The form over `saved`; until something is typed it follows what another device saves. */
export function useCostLimitForm(saved: number | null): CostLimitForm {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const [typed, setTyped] = useState<{ readonly amount: number | null } | null>(null);
  const [tried, setTried] = useState(false);
  const amount = typed === null ? saved : typed.amount;
  const dirty = typed !== null && typed.amount !== saved;
  const discard = (): void => {
    setTyped(null);
    setTried(false);
  };
  return {
    runner,
    amount,
    setAmount: (next) => setTyped({ amount: next }),
    dirty,
    error: tried && dirty && amount === null ? tm('money.costLimit.required') : undefined,
    discard,
    save: async () => {
      if (!dirty) return true;
      setTried(true);
      if (amount === null) return false;
      const done = await runner.run(async () => {
        await runtime.run('setCostLimit', { amount });
        return true;
      });
      if (done === undefined) return false;
      discard();
      return true;
    },
  };
}
