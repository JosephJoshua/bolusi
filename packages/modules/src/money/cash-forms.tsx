// The cash drawer's own steps, the same on the phone and the PC: counting it, moving money in or
// out of it, and settling a count that came out different. Each app only draws the form.
import { ORPHAN_RETENTION_MS, PLATFORM_PERMISSION } from '@bolusi/core';
import {
  formatDayInText,
  formatDayTime,
  formatDayTimeInText,
  formatMoney,
  keepNumbersWhole,
} from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import { useEffect, useRef, useState } from 'react';

import { useActionRunner, usePaperPages, useToast } from '../screen-kit/index.js';

import {
  cashCountView,
  cashMoveCheck,
  countStart,
  countToSave,
  drawerSourceLabel,
  isOpeningMoney,
  NEW_CASH_COUNT,
  moveLabel,
  overtakenBy,
  pickedOrOnly,
  recountCash,
  resumeCount,
  seesExpected,
  settleState,
  shiftLine,
  SHIFT_LABEL,
  type CashCountForm,
  type CostPrefill,
} from './kas.js';

export type { CostPrefill };
import { categoryChoices, useMoneyCategories } from './category-settings.js';
import {
  CASH_ACCOUNT,
  CASH_MOVE_KINDS,
  FROM_BANK,
  paymentAccountRef,
  type CashEntryKind,
  type CountShift,
  type MoveDirection,
  MAX_AMOUNT,
  MONEY_PERMISSION,
  goesThroughAccount,
  hasCategory,
  movesOut,
} from './constants.js';
import { bankOf, banksOf, paysInto } from './paid-into.js';
import { takesForRepairs } from './categories.js';
import { cashOutAsk, cashOutRequest, hasDayLimit } from './cash-out.js';
import { drawerState, drawerTasks } from './drawer-shift.js';
import { drawerLabel, useCashDrawer, useStoreDrawers } from './drawers.js';
import { tm, type MoneyKey } from './i18n.js';
import { useCostMonths } from './cost-months-form.js';
import { useLateDay } from './late-day.js';
import { recordTimes } from './late.js';
import { keepsRecurringCosts } from './recurring-forms.js';
import { rupiah } from './payment-entry.js';
import type { CashCountRow, DrawerRow, PaymentAccountRow } from './queries.js';
import {
  receiptEmpty,
  receiptFill,
  receiptNote,
  takenBack,
  type ReceiptFill,
} from './receipt-scan.js';
import { useLateDevices } from './use-late-devices.js';
import { useSpendWarning } from './spend-warning.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyRuntime } from './runtime.js';

/** This device's drawer as the ledger has it: what should be in it, and its counts. */
export function useDrawer(drawer: string) {
  return useMoneyQuery(
    async (rt) =>
      (await rt.query('cashDrawer', { drawer })).rows[0] ?? {
        expected: 0,
        counts: [],
        untouched: false,
        movedAt: null,
      },
    `drawer:${drawer}`,
  );
}

/** A Kasir counts blind: what should be in the drawer is not shown to them. */
export function countsBlind(runtime: MoneyRuntime): boolean {
  return !seesExpected(
    (id) => runtime.hasPermission(id),
    (id) => runtime.limitOf(id),
  );
}

/**
 * Counting the drawer: an amount that is off is checked once, and then needs a note. A blind count
 * is saved the moment it is checked, so backing out never hides that figure from the owner: the
 * count saved next names it, and a check left open today opens again as checked.
 */
export function useCashCount(asked: CountShift | undefined, onDone: () => void, now: () => number) {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const cash = useCashDrawer();
  const storeDrawers = useStoreDrawers();
  const drawer = useDrawer(cash.ref);
  const [form, setForm] = useState<CashCountForm>(NEW_CASH_COUNT);
  const [note, setNote] = useState('');
  const late = useLateDevices();
  // Who counted the drawer after this form's check, until it is counted here again.
  const [overtaken, setOvertaken] = useState<{ readonly by: string | null } | null>(null);
  // This form's own closing count follows its check too, and is nobody else's.
  const closing = useRef(false);
  // A check left open earlier today is taken up once, as the drawer's counts arrive.
  const resumed = useRef<string | null>(null);
  const counts = drawer.status === 'ready' ? drawer.data.counts : null;
  // The count the drawer waits for when nobody named one, as it stood when the form opened: the
  // form's own saved check already opens or closes it.
  const [waited, setWaited] = useState<CountShift | null>(null);
  const waits =
    drawer.status === 'ready' ? drawerTasks(drawerState(drawer.data, now())).lead : null;
  if (waited === null && waits !== null) setWaited(waits);
  const shift = asked ?? waited ?? waits ?? 'close';
  useEffect(() => {
    if (counts === null || resumed.current === cash.ref) return;
    resumed.current = cash.ref;
    const open = resumeCount(counts, now(), {
      userId: runtime.userId,
      blind: countsBlind(runtime),
      shift,
    });
    if (open !== null) setForm((typed) => (typed === NEW_CASH_COUNT ? open : typed));
  }, [counts, cash.ref, now, runtime, shift]);
  // Counted by someone else since this form's check: the count saved next follows theirs, not the
  // check. The form starts from there with what was typed, the reason too.
  useEffect(() => {
    const newer = counts === null ? null : overtakenBy(form, counts);
    if (counts === null || newer === null || closing.current) return;
    const me = { userId: runtime.userId, blind: countsBlind(runtime), shift };
    setForm(resumeCount(counts, now(), me) ?? { ...NEW_CASH_COUNT, counted: form.counted });
    setOvertaken({ by: runtime.nameOf(newer.countedBy) });
  }, [counts, form, now, runtime, shift]);
  const view = cashCountView(
    form,
    drawer.status === 'ready' ? drawer.data.expected : null,
    countsBlind(runtime),
    countStart(drawer.status === 'ready' ? drawer.data : null),
  );
  const untouched = drawer.status === 'ready' && drawer.data.untouched;
  const { amount } = view;
  const noteMissing = view.noteRequired && note.trim() === '';
  const save = (count: {
    readonly counted: number;
    readonly note: string;
    readonly checkedCount: string | null;
    readonly firstCounted: number | null;
  }) =>
    runner.run(() =>
      runtime.run('countCash', {
        ...count,
        shift,
        drawer: cash.ref,
        // What this device showed the count against, so a change synced later that moves its
        // difference does not leave a check open that the counter never saw off.
        expectedSeen: drawer.status === 'ready' ? drawer.data.expected : null,
      }),
    );
  const submit = (): void => {
    if (amount === null) return;
    setOvertaken(null);
    if (view.next === 'check') {
      // The drawer's first count has no figure to keep from anyone: the counter sees what is about
      // to be written down as its opening money, and may still correct it.
      if (untouched) {
        setForm({ ...form, checked: true });
        return;
      }
      // The first check is saved as the drawer's count before its difference shows; a recount's
      // check only shows it, and is saved with its note next.
      if (form.check !== null) {
        setForm({ ...form, checked: true });
        return;
      }
      void save({ counted: amount, note: '', checkedCount: null, firstCounted: null }).then(
        (result) => {
          if (result === undefined) return;
          setForm({
            ...form,
            checked: true,
            check: { id: result.entryId, counted: amount, at: now() },
          });
        },
      );
      return;
    }
    if (noteMissing) return;
    const follows = countToSave(form, amount, note);
    if (follows === null) {
      onDone();
      return;
    }
    closing.current = true;
    void save({ counted: amount, note, ...follows }).then((result) => {
      if (result === undefined) closing.current = false;
      else onDone();
    });
  };
  const recount = (): void => setForm(form.check === null ? NEW_CASH_COUNT : recountCash(form));
  // A drawer left open overnight: this one count closes that day too.
  const state = drawer.status === 'ready' ? drawerState(drawer.data, now()) : null;
  const overnight = shift === 'open' && state?.kind === 'open' && state.stale;
  return {
    /** Another device's cash sales may not be here yet; null when they are. */
    late,
    runner,
    cash,
    drawer,
    /** What this count does to the drawer, and its title. */
    shift,
    title: tm(SHIFT_LABEL[shift]),
    /** What to know before counting, where the count is not the usual one. */
    shiftHint: overnight
      ? tm('money.shift.staleHint')
      : shift === 'handover'
        ? tm('money.shift.handoverHint')
        : null,
    /** Why it cannot be saved yet, said beside the button. */
    missing:
      amount === null
        ? tm('money.count.amountHint')
        : noteMissing
          ? tm(view.mayRecount ? 'money.count.recountOrReason' : 'money.count.reasonHint')
          : null,
    form,
    setForm,
    recount,
    note,
    setNote,
    view,
    amount,
    noteMissing,
    /** Which drawer is counted ("Laci utama"), where the store keeps more than one. */
    drawerLine:
      cash.current === null || storeDrawers.filter((row) => row.active).length < 2
        ? null
        : drawerLabel(cash.current),
    /** Said when someone else counted the drawer in between; null otherwise. */
    overtaken:
      overtaken === null
        ? null
        : overtaken.by === null
          ? tm('money.count.overtaken')
          : tm('money.count.overtakenBy', { name: overtaken.by }),
    // A saved check is on record: leaving loses only what was typed after it.
    dirty: (form.counted !== '' && !(form.checked && form.check !== null)) || note.trim() !== '',
    submit,
  };
}

/** Smaller amounts change no forecast worth a word. */
const SPEND_WORTH_ASKING = 100_000;

/**
 * Where money moved out of an account comes from and goes: an owner's, from any account that is not
 * a drawer, into a drawer they use or another bank account.
 */
function useBankMove(
  kind: CashEntryKind,
  accounts: readonly PaymentAccountRow[],
  cash: ReturnType<typeof useCashDrawer>,
) {
  const runtime = useMoneyRuntime();
  const [fromPicked, setFrom] = useState<string | null>(null);
  const [toPicked, setTo] = useState<string | null>(null);
  const [feeDigits, setFee] = useState('');
  const picks = kind === FROM_BANK;
  const mayMove = runtime.hasPermission(MONEY_PERMISSION.recordAccountMoney);
  const every = useMoneyQuery(
    async (rt) =>
      mayMove ? (await rt.query('paymentAccounts', { includeInactive: true })).rows : [],
    `accounts:every:${String(mayMove)}`,
  );
  const banks = banksOf(accounts);
  const optionOf = (row: PaymentAccountRow) => ({
    value: paymentAccountRef(row.id),
    label: row.active ? row.name : `${row.name} · ${tm('money.methods.inactive')}`,
  });
  const all = every.status === 'ready' ? every.data : accounts;
  // QRIS and card money is in the bank account it is paid into; only a method nobody said the
  // account of still holds its own. One switched off may hold money too, so it stays as a source,
  // last, and is never picked for the person.
  const holdsOwn = (row: PaymentAccountRow): boolean => !paysInto(row) || bankOf(row, all) === null;
  const open = [...banks, ...accounts.filter(paysInto)].filter(holdsOwn).map(optionOf);
  const closed = all.filter((row) => !row.active && holdsOwn(row)).map(optionOf);
  const sources = [...open, ...closed];
  const from = sources.some((row) => row.value === fromPicked)
    ? fromPicked
    : pickedOrOnly(open, null);
  const targets = [
    ...cash.drawers.map((row) => ({ value: row.ref, label: drawerLabel(row) })),
    ...banks.map((row) => ({ value: paymentAccountRef(row.id), label: row.name })),
  ].filter((row) => row.value !== from);
  return {
    offered: sources.length > 0 && mayMove,
    sources: picks ? sources : [],
    from,
    fromName: picks ? (sources.find((row) => row.value === from)?.label ?? null) : null,
    setFrom,
    targets: picks ? targets : [],
    to: pickedOrOnly(targets, toPicked),
    setTo,
    feeDigits: picks ? feeDigits : '',
    setFee,
  };
}

/** What the choice of a drawer or an account asks, by kind; a cost asks where it is paid from. */
const THROUGH_LABEL: Readonly<Partial<Record<CashEntryKind, MoneyKey>>> = {
  income: 'money.move.receivedIn',
  float: 'money.move.receivedIn',
  withdrawal: 'money.move.takenFrom',
};

/** The drawer itself, among the accounts a cost or other income may go through. */
export const DRAWER_CHOICE = 'drawer';

/**
 * Taking money out of the drawer or putting it in, to a bank account where it goes to one. A
 * cost above the store's limit is asked of a store owner instead: a toast says so, and the
 * request waits on the board, so `onDone` runs either way.
 */
export function useCashMove(
  onDone: () => void,
  prefill?: CostPrefill | null,
  /** False where the form itself turns into what was saved, so no toast repeats it. */
  tells = true,
  /** Offers only what goes this way; every kind when absent. */
  direction?: MoveDirection,
) {
  const runtime = useMoneyRuntime();
  const toasts = useToast();
  const toast = tells ? toasts : null;
  const runner = useActionRunner();
  const accounts = useMoneyQuery(
    async (rt) => (await rt.query('paymentAccounts', {})).rows,
    'accounts',
  );
  const cash = useCashDrawer();
  const drawer = useDrawer(cash.ref);
  // Opened on what a store records most: a cost left on "Setor ke pemilik" would read as the owner's.
  const [kind, setKind] = useState<CashEntryKind>(
    direction !== 'in'
      ? 'expense'
      : runtime.hasPermission(MONEY_PERMISSION.recordIncome)
        ? 'income'
        : 'float',
  );
  const [account, setAccount] = useState<string | null>(null);
  // Pindah kas, to another drawer this person uses: offered only where there is one.
  const targets = cash.drawers.filter((row) => row.ref !== cash.ref);
  // Other money in is the owners' and the Manajer's (`money.record_income`).
  const bank = useBankMove(kind, accounts.status === 'ready' ? accounts.data : [], cash);
  const kinds: readonly CashEntryKind[] = [
    ...CASH_MOVE_KINDS.filter(
      (option) =>
        (option !== 'transfer' || targets.length > 0) &&
        (option !== 'income' || runtime.hasPermission(MONEY_PERMISSION.recordIncome)),
    ),
    ...(bank.offered ? [FROM_BANK] : []),
  ].filter((option) => direction === undefined || movesOut(option) === (direction === 'out'));
  // A cost, other income or the owner's own money may go through a bank account instead of the
  // drawer, for those who may record one (`money.record_account_money`, owners). QRIS and card machines only take payments.
  const [through, setThrough] = useState<string | null>(null);
  const bankAccounts =
    runtime.hasPermission(MONEY_PERMISSION.recordAccountMoney) && accounts.status === 'ready'
      ? accounts.data.filter((row) => row.kind === 'transfer')
      : [];
  const throughAccounts = goesThroughAccount(kind) ? bankAccounts : [];
  const ownerBanks = bankAccounts.length > 0;
  const via = throughAccounts.some((row) => `account:${row.id}` === through) ? through : null;
  // Money through a bank account may be recorded late, on the day the bank shows; a drawer's cannot.
  const late = useLateDay();
  const mayBeLate =
    kind === FROM_BANK
      ? bank.to !== null && !cash.drawers.some((row) => row.ref === bank.to)
      : via !== null;
  const on = mayBeLate ? late.on : null;
  // Rent paid months ahead is a cost of each month: the accounts' keeper says which.
  const costMonths = useCostMonths(prefill?.months ?? null);
  const paidAt = recordTimes(late.field.now, on).createdAt;
  const lists = useMoneyCategories();
  // The category picked for each kind: undefined until one is, null for "Lainnya".
  const [picked, setPicked] = useState<Readonly<Partial<Record<CashEntryKind, string | null>>>>(
    // An outside technician's, or a monthly cost with no category, is filed under "Lainnya" (null), not left to pick.
    prefill?.categoryId
      ? { expense: prefill.categoryId }
      : prefill?.recurring || prefill?.outsideJob
        ? { expense: null }
        : {},
  );
  const to =
    kind === 'transfer'
      ? (targets.find((row) => row.ref === account) ?? (targets.length === 1 ? targets[0]! : null))
      : null;
  // What the form opened with: leaving asks only about what was changed since.
  const [opened] = useState({
    digits:
      prefill?.amountRp === undefined || prefill.amountRp === null
        ? ''
        : String(Math.min(prefill.amountRp, MAX_AMOUNT)),
    reason: prefill?.reason ?? '',
    receipt: prefill?.receipt ?? null,
  });
  const [digits, setDigits] = useState(opened.digits);
  const [reason, setReason] = useState(opened.reason);
  const amount = rupiah(digits);
  const categories = hasCategory(kind) ? categoryChoices(kind, lists) : [];
  // A filled-in category the business no longer has is left to pick.
  const pickedNow = hasCategory(kind) ? picked[kind] : null;
  const category =
    pickedNow === undefined || categories.some((choice) => choice.id === pickedNow)
      ? pickedNow
      : undefined;
  const months = kind === 'expense' ? costMonths.at(paidAt) : null;
  // Supplies bought for repair work name the technician who took the cash. A store with nobody
  // listed for repairs names whoever records it.
  const forRepairs = takesForRepairs(kind, category);
  const people = useMoneyQuery((rt) => rt.technicians(), 'technicians');
  const takers = people.status === 'ready' ? people.data : [];
  const [takerPicked, setTaker] = useState<string | null>(null);
  const takenBy = !forRepairs
    ? null
    : people.status === 'ready' && takers.length === 0
      ? runtime.userId
      : pickedOrOnly(
          takers.map((one) => ({ value: one.id })),
          takerPicked,
        );
  const check = cashMoveCheck({
    kind,
    account: kind === FROM_BANK ? bank.from : account,
    amount,
    reason,
    accounts: accounts.status === 'ready' ? accounts.data : [],
    // Money through an account is not the drawer's, so the drawer's cash does not limit it.
    drawer: via === null && drawer.status === 'ready' ? drawer.data.expected : null,
    blind: countsBlind(runtime),
    to: kind === FROM_BANK ? bank.to : (to?.ref ?? null),
    category,
    needsTaker: forRepairs && takenBy === null,
  });
  // What this person already spent today, out of any drawer or bank account: the limit is for the day.
  const source = via ?? cash.current?.ref ?? CASH_ACCOUNT;
  const limited = hasDayLimit({ kind, throughBank: via !== null });
  const costs = useMoneyQuery(
    async (rt) =>
      limited
        ? ((await rt.query('cashedOutToday', { drawer: source, at: Date.now() })).rows[0] ?? null)
        : null,
    `cashedOutToday:${limited}:${source}`,
  );
  const ask = cashOutAsk(
    runtime,
    { kind, amount, throughBank: via !== null },
    costs.status === 'ready' ? costs.data : null,
  );
  const blocked = ask.asking && !ask.mayAsk;
  // A Biaya rutin or an outside technician's price is already in the forecast: paying it is no news.
  const spends =
    (kind === 'withdrawal' ||
      (kind === 'expense' && !prefill?.recurring && !prefill?.outsideJob)) &&
    amount !== null &&
    amount >= SPEND_WORTH_ASKING &&
    // More than the drawer holds cannot be taken: that is said instead.
    check.missing !== 'money.move.aboveDrawer';
  const spendWarning = useSpendWarning(
    runtime.checkSpend,
    spends ? { kind: kind === 'withdrawal' ? 'owner' : 'costs', amount } : null,
  );
  // A store cost carries its receipt photo; one asked of the owner is photographed once approved.
  const [receipt, setReceipt] = useState<MediaRef | null>(opened.receipt);
  const needsReceipt = kind === 'expense' && !ask.asking;
  const { depositAccount } = check;
  // Where the cost could go through a bank account instead, the drawer's shortfall says so.
  const short =
    check.missing === 'money.move.aboveDrawer' && throughAccounts.length > 0
      ? 'money.move.aboveDrawerAccount'
      : check.missing;
  const missing: MoneyKey | null =
    short ?? (needsReceipt && receipt === null ? 'money.move.hintReceipt' : null);
  // Where this person may have paper read by AI, the receipt fills what is still empty: the amount,
  // what was bought, and a category (receipt-scan.ts).
  const readReceipt = runtime.readReceipt;
  const scans = readReceipt !== undefined && runtime.hasPermission(PLATFORM_PERMISSION.aiScan);
  const offered = categories.flatMap((choice) =>
    choice.id === null ? [] : [{ id: choice.id, name: choice.name }],
  );
  const paper = usePaperPages(
    scans ? (mediaId: string) => readReceipt(mediaId, offered) : undefined,
    receiptEmpty,
  );
  const page = paper.pages.find((one) => one.mediaId === receipt?.mediaId) ?? null;
  const result = page?.stage === 'read' ? page.result : null;
  // Each reading fills the form once, when it lands; what the person types after stays theirs.
  const [filled, setFilled] = useState<string | null>(null);
  const filledFrom = useRef<string | null>(null);
  const filledWith = useRef<ReceiptFill>({});
  useEffect(() => {
    if (result === null || page === null || filledFrom.current === page.mediaId) return;
    filledFrom.current = page.mediaId;
    const fill = receiptFill(result, {
      digits,
      reason,
      category: picked[kind],
      categoryIds: offered.map((one) => one.id),
    });
    if (fill.digits !== undefined) setDigits(fill.digits);
    if (fill.reason !== undefined) setReason(fill.reason);
    if (fill.category !== undefined) {
      const id = fill.category;
      setPicked((current) => ({ ...current, [kind]: id }));
    }
    filledWith.current = fill;
    setFilled(Object.keys(fill).length > 0 ? page.mediaId : null);
  });
  const note = receiptNote(
    page?.stage ?? null,
    result,
    amount,
    filled !== null && filled === page?.mediaId,
    // A receipt from the day picked is no surprise.
    on === null ? Date.now() : late.field.value,
    { money: formatMoney, date: (day) => formatDayInText(Date.parse(`${day}T00:00:00Z`)) },
  );
  const takeReceipt = (): void => {
    void runner
      .run(() => runtime.capturePhoto({ title: tm('money.move.receipt') }))
      .then((captured) => {
        if (captured === undefined || captured === null) return;
        if (receipt !== null) paper.remove(receipt.mediaId);
        // What the photo before it filled goes with it, unless the person changed it.
        const fill = filledWith.current;
        filledWith.current = {};
        setDigits((now) => takenBack(now, fill.digits) ?? '');
        setReason((now) => takenBack(now, fill.reason) ?? '');
        setPicked(({ [kind]: now, ...others }) => {
          const kept = takenBack(now, fill.category);
          return kept === undefined ? others : { ...others, [kind]: kept };
        });
        setReceipt(captured.mediaRef);
        if (scans) paper.add(captured.mediaRef.mediaId, { kind: 'signed', ...captured.mediaRef });
      });
  };
  // Where several drawers are kept, the form says which one the money moves in or out of: it was
  // picked on the board behind it.
  const fromDrawer =
    kind !== FROM_BANK && via === null && cash.several && cash.current !== null
      ? drawerLabel(cash.current)
      : null;
  const target =
    kind === 'transfer'
      ? (to?.ref ?? null)
      : depositAccount === null
        ? null
        : `account:${depositAccount.id}`;
  // A cost Tanya AI drafted is saved with the AI mark, whatever the person changed before saving.
  const aiFrom =
    prefill?.aiTurnId === undefined || prefill.aiTurnId === null
      ? undefined
      : { aiTurnId: prefill.aiTurnId };
  const submit = (): void => {
    if (missing !== null || amount === null || blocked) return;
    // The photo it came with is cleared from this device a day after it was taken: it is taken again.
    if (
      receipt !== null &&
      receipt.mediaId === prefill?.receipt?.mediaId &&
      Date.now() - receipt.capturedAt >= ORPHAN_RETENTION_MS
    ) {
      setReceipt(null);
      return;
    }
    const saved = (): void => {
      // No drawer on the page changes with money through an account, so the account is named.
      const message =
        via === null
          ? tm('money.move.saved', {
              kind: tm(moveLabel(kind, false)),
              amount: formatMoney(amount),
            })
          : tm(movesOut(kind) ? 'money.move.savedOutOf' : 'money.move.savedInto', {
              kind: tm(moveLabel(kind, true)),
              amount: formatMoney(amount),
              account: throughAccounts.find((row) => `account:${row.id}` === via)?.name ?? '',
            });
      // Riwayat opens on today, so a record of an earlier day says which.
      toast?.({
        message:
          on === null
            ? message
            : tm('money.late.saved', {
                kind: tm(moveLabel(kind, via !== null)),
                amount: formatMoney(amount),
                date: formatDayInText(late.field.value),
              }),
      });
      onDone();
    };
    if (kind === FROM_BANK) {
      const { from, to: into } = bank;
      if (from === null || into === null) return;
      void runner
        .run(() =>
          runtime.run('moveBankMoney', {
            from,
            to: into,
            amount,
            fee: rupiah(bank.feeDigits) ?? 0,
            note: reason,
            on,
          }),
        )
        .then((result) => {
          if (result !== undefined) saved();
        });
      return;
    }
    if (ask.asking) {
      void runner
        .run(() =>
          runtime.approvals.run(
            'requestApproval',
            cashOutRequest(runtime, {
              kind,
              amount,
              reason,
              drawer: via ?? cash.ref,
              account: target,
              category: category ?? null,
              recurring: kind === 'expense' ? (prefill?.recurring ?? null) : null,
              outsideJob: kind === 'expense' ? (prefill?.outsideJob ?? null) : null,
              takenBy,
              months,
              entryId: prefill?.entryId,
            }),
            aiFrom,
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
        runtime.run(
          'moveCash',
          {
            kind,
            amount,
            reason,
            account: target,
            drawer: via ?? cash.ref,
            category: category ?? null,
            receipt: needsReceipt ? receipt : null,
            // A month of a monthly cost opened from Perlu dicek is done with the cost that pays it.
            recurring: kind === 'expense' ? (prefill?.recurring ?? null) : null,
            outsideJob: kind === 'expense' ? (prefill?.outsideJob ?? null) : null,
            takenBy,
            months,
            entryId: prefill?.entryId,
            on,
          },
          aiFrom,
        ),
      )
      .then((result) => {
        if (result !== undefined) saved();
      });
  };
  return {
    runner,
    accounts,
    /** The kind's category choices; empty for a move that names none. */
    categories,
    category,
    setCategory: (id: string | null) => setPicked((current) => ({ ...current, [kind]: id })),
    /** Who took the cash for repair supplies; empty for anything else. */
    takers: forRepairs ? takers : [],
    takenBy,
    setTaker,
    cash,
    drawer,
    /** The line naming the drawer ("Laci utama") where the store keeps several; else null. */
    fromDrawer,
    /**
     * Where the money leaves or arrives: this drawer (`DRAWER_CHOICE`) or an account. Empty when there is no choice to make.
     */
    throughChoices:
      throughAccounts.length === 0
        ? []
        : [
            {
              value: DRAWER_CHOICE,
              label: drawerSourceLabel(cash.current, cash.several),
            },
            ...throughAccounts.map((row) => ({ value: `account:${row.id}`, label: row.name })),
          ],
    /** The question the choice answers: money in, a cost, or money the owner takes. */
    throughLabel: tm(THROUGH_LABEL[kind] ?? 'money.move.paidFrom'),
    through: via ?? DRAWER_CHOICE,
    /** Said under the choice once an account is picked: the drawer's cash does not change. */
    throughNote: via === null ? null : tm('money.move.drawerUntouched'),
    /** The day it moved, where it may be recorded late; null for a drawer's cash. */
    day: mayBeLate ? late.field : null,
    /** The months a cost pays for; null where there is nothing to pick or read. */
    months:
      kind === 'expense' && !prefill?.outsideJob
        ? costMonths.choice(paidAt, amount, keepsRecurringCosts(runtime))
        : null,
    setThrough: (value: string) => setThrough(value === DRAWER_CHOICE ? null : value),
    /** The kinds by name. Where the owner may also put money in a bank, "Tambah kembalian" says so. */
    kindChoices: kinds.map((value) => ({
      value,
      label: tm(moveLabel(value, value === 'float' && ownerBanks)),
    })),
    /** "Pindah dari rekening": where from, where to, and what the bank took. */
    bank,
    /** The charge comes on top of the amount: said before saving, so it is not typed into both. */
    leaves:
      bank.fromName !== null && amount !== null && (rupiah(bank.feeDigits) ?? 0) > 0
        ? tm('money.move.leaves', {
            account: bank.fromName,
            amount: formatMoney(amount + (rupiah(bank.feeDigits) ?? 0)),
          })
        : null,
    /** A move out of an account needs no reason: where it went says it. */
    reasonLabel: tm(kind === FROM_BANK ? 'money.move.note' : 'money.move.reason'),
    targets,
    to,
    kind,
    /** A new kind starts from the drawer again, so an account picked for a cost never carries over. */
    setKind: (next: CashEntryKind) => {
      setKind(next);
      setThrough(null);
    },
    account,
    setAccount,
    digits,
    setDigits,
    reason,
    setReason,
    amount,
    /** What this would do to the money expected, when it would run short (owners). */
    spendWarning,
    ...check,
    missing,
    /** The receipt photo a store cost saves with; `takeReceipt` opens the camera. */
    needsReceipt,
    receipt,
    takeReceipt,
    /** The receipt fills the form when photographed (AI reading), so it is asked for first. */
    receiptScans: scans,
    /** What to photograph, and that the receipt fills the form where the AI reads it. */
    receiptHint: tm(
      prefill?.outsideJob
        ? 'money.move.receiptHintOutside'
        : scans
          ? 'money.move.receiptHintScan'
          : 'money.move.receiptHint',
    ),
    /** What the reading of the receipt says, under the photo; null when there is nothing to say. */
    receiptNote:
      note === null || note.at === 'amount'
        ? null
        : { text: tm(note.key, note.values), warning: note.warning },
    /** What the receipt says of the amount typed, under it; null when they agree. */
    amountNote: note?.at === 'amount' ? tm(note.key, note.values) : null,
    /** Above the store's limit: saving asks a store owner (`blocked` when this person cannot). */
    ask,
    blocked,
    dirty:
      digits !== opened.digits ||
      reason.trim() !== opened.reason.trim() ||
      receipt?.mediaId !== opened.receipt?.mediaId ||
      bank.feeDigits !== '' ||
      costMonths.dirty ||
      on !== null,
    submit,
  };
}

/**
 * Settling a count that came out different, as the latest copy of that count has it: of this
 * device's drawer, or of `other` when it is another drawer's, which the dialog then names.
 */
export function useSettleCount(count: CashCountRow, onDone: () => void, other?: DrawerRow) {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const cash = useCashDrawer();
  const drawer = useDrawer(other?.ref ?? cash.ref);
  const [reason, setReason] = useState('');
  const { live, open } = settleState(drawer.status === 'ready' ? drawer.data.counts : null, count);
  const counter = runtime.nameOf(live.countedBy);
  // All of it was in the drawer before Bolusi: confirmed as that, with nothing to explain.
  const opening = isOpeningMoney(live);
  const unexplained = !opening && reason.trim() === '';
  const submit = (): void => {
    if (unexplained || !open) return;
    void runner
      .run(() =>
        runtime.run('adjustCash', {
          amount: live.difference,
          countId: live.id,
          reason: opening ? null : reason,
        }),
      )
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
    opening,
    title: tm(opening ? 'money.kas.openingTitle' : 'money.settle.title'),
    save: tm(opening ? 'money.settle.saveOpening' : 'money.settle.save'),
    /** Why a count settled before is back; null for one never settled. */
    changed: open && live.settled !== 0 ? tm('money.settle.changed') : null,
    counter,
    /** Whether the difference was there when the shift opened; null for an older count. */
    shiftLine:
      drawer.status !== 'ready' || opening
        ? null
        : shiftLine(drawer.data.counts, live, runtime.nameOf),
    /** Another drawer than this device's, named on a line of its own; null for its own. */
    drawerName: other === undefined ? null : drawerLabel(other),
    /** Who counted and when, the name and the date each kept whole. */
    countedBy:
      counter === null
        ? keepNumbersWhole(formatDayTime(live.countedAt))
        : tm('money.settle.countedBy', {
            name: counter.replace(/ /g, '\u00A0'),
            time: keepNumbersWhole(formatDayTimeInText(live.countedAt)),
          }),
    /** What still stops settling, said by the disabled button on the phone and the PC. */
    hint: !open ? tm('money.settle.closed') : unexplained ? tm('money.settle.hint') : null,
    submit,
  };
}
