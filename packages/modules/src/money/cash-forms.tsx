// The cash drawer's own steps, the same on the phone and the PC: counting it, moving money in or
// out of it, and settling a count that came out different. Each app only draws the form.
import type { MediaRef } from '@bolusi/schemas';
import { useState } from 'react';

import { useActionRunner, useToast } from '../screen-kit/index.js';

import {
  cashCountView,
  cashMoveCheck,
  NEW_CASH_COUNT,
  seesExpected,
  settleState,
  type CashCountForm,
} from './kas.js';
import { categoryChoices, useMoneyCategories } from './category-settings.js';
import { CASH_MOVE_KINDS, MONEY_PERMISSION, hasCategory, type CashMoveKind } from './constants.js';
import { cashOutAsk, cashOutRequest } from './cash-out.js';
import { drawerLabel, useCashDrawer } from './drawers.js';
import { tm, type MoneyKey } from './i18n.js';
import { rupiah } from './payment-entry.js';
import type { CashCountRow } from './queries.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyRuntime } from './runtime.js';

/** This device's drawer as the ledger has it: what should be in it, and its counts. */
export function useDrawer(drawer: string) {
  return useMoneyQuery(
    async (rt) => (await rt.query('cashDrawer', { drawer })).rows[0] ?? { expected: 0, counts: [] },
    `drawer:${drawer}`,
  );
}

/** A Kasir counts blind: what should be in the drawer is not shown to them. */
function countsBlind(runtime: MoneyRuntime): boolean {
  return !seesExpected(
    (id) => runtime.hasPermission(id),
    (id) => runtime.limitOf(id),
  );
}

/** Counting the drawer: an amount that is off is checked once, and then needs a note. */
export function useCashCount(onDone: () => void) {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const cash = useCashDrawer();
  const drawer = useDrawer(cash.ref);
  const [form, setForm] = useState<CashCountForm>(NEW_CASH_COUNT);
  const [note, setNote] = useState('');
  const view = cashCountView(
    form,
    drawer.status === 'ready' ? drawer.data.expected : null,
    countsBlind(runtime),
  );
  const { amount } = view;
  const noteMissing = view.noteRequired && note.trim() === '';
  const submit = (): void => {
    if (amount === null) return;
    if (view.next === 'check') {
      setForm({ ...form, checked: true });
      return;
    }
    if (noteMissing) return;
    void runner
      .run(() => runtime.run('countCash', { counted: amount, note, drawer: cash.ref }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    cash,
    drawer,
    form,
    setForm,
    note,
    setNote,
    view,
    amount,
    noteMissing,
    dirty: form.counted !== '' || note.trim() !== '',
    submit,
  };
}

/**
 * Taking money out of the drawer or putting it in, to a bank account where it goes to one. A
 * cash-out above the drawer's limit is asked of a store owner instead: a toast says so, and the
 * request waits on the board, so `onDone` runs either way.
 */
export function useCashMove(onDone: () => void) {
  const runtime = useMoneyRuntime();
  const toast = useToast();
  const runner = useActionRunner();
  const accounts = useMoneyQuery(
    async (rt) => (await rt.query('paymentAccounts', {})).rows,
    'accounts',
  );
  const cash = useCashDrawer();
  const drawer = useDrawer(cash.ref);
  const [kind, setKind] = useState<CashMoveKind>('withdrawal');
  const [account, setAccount] = useState<string | null>(null);
  // Pindah kas, to another drawer this person uses: offered only where there is one.
  const targets = cash.drawers.filter((row) => row.ref !== cash.ref);
  // Other money in is the owners' and the Manajer's (`money.record_income`).
  const kinds = CASH_MOVE_KINDS.filter(
    (option) =>
      (option !== 'transfer' || targets.length > 0) &&
      (option !== 'income' || runtime.hasPermission(MONEY_PERMISSION.recordIncome)),
  );
  const lists = useMoneyCategories();
  // The category picked for each kind: undefined until one is, null for "Lainnya".
  const [picked, setPicked] = useState<Readonly<Partial<Record<CashMoveKind, string | null>>>>({});
  const to =
    kind === 'transfer'
      ? (targets.find((row) => row.ref === account) ?? (targets.length === 1 ? targets[0]! : null))
      : null;
  const [digits, setDigits] = useState('');
  const [reason, setReason] = useState('');
  const amount = rupiah(digits);
  const categories = hasCategory(kind) ? categoryChoices(kind, lists) : [];
  const category = hasCategory(kind) ? picked[kind] : null;
  const check = cashMoveCheck({
    kind,
    account,
    amount,
    reason,
    accounts: accounts.status === 'ready' ? accounts.data : [],
    drawer: drawer.status === 'ready' ? drawer.data.expected : null,
    blind: countsBlind(runtime),
    to: to?.ref ?? null,
    category,
  });
  const ask = cashOutAsk(runtime, { kind, amount }, cash.current);
  const blocked = ask.asking && !ask.mayAsk;
  // A store cost carries its receipt photo; one asked of the owner is photographed once approved.
  const [receipt, setReceipt] = useState<MediaRef | null>(null);
  const needsReceipt = kind === 'expense' && !ask.asking;
  const { depositAccount } = check;
  const missing: MoneyKey | null =
    check.missing ?? (needsReceipt && receipt === null ? 'money.move.hintReceipt' : null);
  const takeReceipt = (): void => {
    void runner
      .run(() => runtime.capturePhoto({ title: tm('money.move.receipt') }))
      .then((captured) => {
        if (captured !== undefined && captured !== null) setReceipt(captured.mediaRef);
      });
  };
  // Where several drawers are kept, the form says which one the money moves in or out of: it was
  // picked on the board behind it.
  const fromDrawer =
    cash.several && cash.current !== null
      ? tm('money.move.inDrawer', { drawer: drawerLabel(cash.current) })
      : null;
  const submit = (): void => {
    if (missing !== null || amount === null || blocked) return;
    if (ask.asking) {
      void runner
        .run(() =>
          runtime.approvals.run(
            'requestApproval',
            cashOutRequest(runtime, {
              kind,
              amount,
              reason,
              drawer: cash.ref,
              category: category ?? null,
            }),
          ),
        )
        .then((result) => {
          if (result === undefined) return;
          toast?.({ message: tm('money.cashOut.asked') });
          onDone();
        });
      return;
    }
    void runner
      .run(() =>
        runtime.run('moveCash', {
          kind,
          amount,
          reason,
          account:
            kind === 'transfer'
              ? (to?.ref ?? null)
              : depositAccount === null
                ? null
                : `account:${depositAccount.id}`,
          drawer: cash.ref,
          category: category ?? null,
          receipt: needsReceipt ? receipt : null,
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    accounts,
    /** The kind's category choices; empty for a move that names none. */
    categories,
    category,
    setCategory: (id: string | null) => setPicked((current) => ({ ...current, [kind]: id })),
    cash,
    drawer,
    /** The line naming the drawer ("Laci: Laci utama") where the store keeps several; else null. */
    fromDrawer,
    kinds,
    targets,
    to,
    kind,
    setKind,
    account,
    setAccount,
    digits,
    setDigits,
    reason,
    setReason,
    amount,
    ...check,
    missing,
    /** The receipt photo a store cost saves with; `takeReceipt` opens the camera. */
    needsReceipt,
    receipt,
    takeReceipt,
    /** Above the drawer's limit: saving asks a store owner (`blocked` when this person cannot). */
    ask,
    blocked,
    dirty: digits !== '' || reason.trim() !== '' || receipt !== null,
    submit,
  };
}

/** Settling a count that came out different, as the latest copy of that count has it. */
export function useSettleCount(count: CashCountRow, onDone: () => void) {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const cash = useCashDrawer();
  const drawer = useDrawer(cash.ref);
  const [reason, setReason] = useState('');
  const { live, open } = settleState(drawer.status === 'ready' ? drawer.data.counts : null, count);
  const submit = (): void => {
    if (reason.trim() === '' || !open) return;
    void runner
      .run(() => runtime.run('adjustCash', { amount: live.difference, countId: live.id, reason }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    drawer,
    reason,
    setReason,
    live,
    open,
    counter: runtime.nameOf(live.countedBy),
    submit,
  };
}
