// Metode pembayaran, shared by the phone and the PC: how a method reads in the list, and the add or
// edit form's state and save, so both clients ask for and send the same thing.
import { useState } from 'react';

import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import { bankAccountText } from './bank-account.js';
import { useBankForm, type BankForm } from './bank-account-form.js';
import type { Fee } from './bank-fees.js';
import { MONEY_PERMISSION, type PaymentAccountKind } from './constants.js';
import { feeSummary, useFeeForm, type FeeForm } from './fee-form.js';
import { tm, type MoneyKey } from './i18n.js';
import { useQrisConnection, type QrisConnectionControl } from './qris-hooks.js';
import { methodNamed, type PaymentAccountRow } from './queries.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyStore } from './runtime.js';

export const KIND_KEY: Readonly<Record<PaymentAccountKind, MoneyKey>> = {
  qris: 'money.kind.qris',
  edc: 'money.kind.edc',
  transfer: 'money.kind.transfer',
};

/** An example of a name, for the kind picked. */
const EXAMPLE_KEY: Readonly<Record<PaymentAccountKind, MoneyKey>> = {
  qris: 'money.methods.namePlaceholder',
  edc: 'money.methods.exampleEdc',
  transfer: 'money.methods.exampleTransfer',
};

/** Which stores a head-office method is for: "Semua toko", or the stores it names. */
export function methodStores(account: PaymentAccountRow, stores: readonly MoneyStore[]): string {
  if (account.storeIds.length === 0) return tm('money.methods.central');
  const names = account.storeIds.map((id) => stores.find((store) => store.id === id)?.name);
  // A store this device has not heard of yet: the count, rather than a list missing one.
  return names.every((name) => name !== undefined)
    ? names.join(', ')
    : tm('money.methods.storeCount', { count: account.storeIds.length });
}

/** The account behind a transfer, what a method costs, or that its QR is Xendit's (its own fee). */
export function methodFeeText(
  account: PaymentAccountRow,
  fees: ReadonlyMap<string, Fee> | null,
  xendit: ReadonlySet<string>,
): string | null {
  if (account.bank !== undefined) return bankAccountText(account.bank);
  return xendit.has(account.id) ? tm('money.methods.xendit') : feeSummary(account, fees);
}

/** "QRIS · Sorong, Manokwari · Biaya bank 0,7%". */
export function methodSummary(
  account: PaymentAccountRow,
  stores: readonly MoneyStore[],
  fees: ReadonlyMap<string, Fee> | null,
  xendit: ReadonlySet<string>,
): string {
  return [
    tm(KIND_KEY[account.kind]),
    account.central ? methodStores(account, stores) : '',
    account.active ? '' : tm('money.methods.inactive'),
    methodFeeText(account, fees, xendit) ?? '',
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/** Switched-off ones last: they are kept for the payments made through them. */
export function methodsInOrder(rows: readonly PaymentAccountRow[]): PaymentAccountRow[] {
  return [...rows.filter((row) => row.active), ...rows.filter((row) => !row.active)];
}

/** Whether this person may change a method: the store's own, or the head office's. */
export function useMethodAccess(): {
  readonly store: boolean;
  readonly central: boolean;
  readonly mayEdit: (account: PaymentAccountRow) => boolean;
} {
  const runtime = useMoneyRuntime();
  const store = runtime.hasPermission(MONEY_PERMISSION.manageAccounts);
  const central = runtime.hasPermission(MONEY_PERMISSION.manageCentralAccounts);
  return { store, central, mayEdit: (account) => (account.central ? central : store) };
}

/** The business's stores, as this device last heard; empty while they load. */
export function useMoneyStores(): readonly MoneyStore[] {
  const stores = useMoneyQuery((rt) => rt.stores(), 'stores');
  return stores.status === 'ready' ? stores.data : [];
}

export interface PaymentMethodForm {
  readonly runner: ActionRunner;
  /** "Tambah rekening" for a bank account, "Tambah metode" for the rest. */
  readonly title: string;
  /** What saving does: a secret key typed is connected by the same press. */
  readonly saveLabel: string;
  readonly example: string;
  readonly kind: PaymentAccountKind;
  readonly setKind: (kind: PaymentAccountKind) => void;
  readonly name: string;
  readonly setName: (name: string) => void;
  readonly active: boolean;
  readonly setActive: (active: boolean) => void;
  /** A head-office method rather than this store's. */
  readonly central: boolean;
  readonly setCentral: (central: boolean) => void;
  /** Whether the person may choose between the two: a new method, with both rights. */
  readonly choosesCentral: boolean;
  /** For every store, or only `picked`. */
  readonly everyStore: boolean;
  readonly setEveryStore: (everyStore: boolean) => void;
  readonly picked: readonly string[];
  readonly togglePicked: (storeId: string) => void;
  readonly stores: readonly MoneyStore[];
  /** Whether the stores are offered: a head-office method, in a business of more than one. */
  readonly picksStores: boolean;
  readonly dirty: boolean;
  /** A save was tried, so what is missing shows. */
  readonly tried: boolean;
  /** Why the name cannot be saved, once that shows. */
  readonly nameError: string | undefined;
  readonly noStore: boolean;
  /** The account a customer transfers to (bank-account.ts). */
  readonly bank: BankForm;
  /** What the bank keeps of its payments (fee-form.tsx). */
  readonly fee: FeeForm;
  /** Xendit for a saved QRIS method; null where it cannot be connected. */
  readonly xendit: QrisConnectionControl | null;
  /** Save was tried with part of a secret key typed. */
  readonly keyIncomplete: boolean;
  /** Saves it; `onDone` gets the notice to show. Nothing changed on an edit just closes it. */
  readonly save: (onDone: (notice: string) => void, onUnchanged: () => void) => void;
}

/** The add or edit form for one method; `account` absent to add one, starting at `firstKind`. */
export function usePaymentMethodForm(
  account: PaymentAccountRow | undefined,
  firstKind: PaymentAccountKind = 'qris',
): PaymentMethodForm {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const access = useMethodAccess();
  const [kind, setKind] = useState<PaymentAccountKind>(account?.kind ?? firstKind);
  const [name, setName] = useState(account?.name ?? '');
  const [active, setActive] = useState(account?.active ?? true);
  // Someone who manages only the franchise's methods adds franchise ones.
  const [central, setCentral] = useState(account?.central ?? !access.store);
  // A central method is every store's unless it names some: none named means all of them.
  const [picked, setPicked] = useState<readonly string[]>(account?.storeIds ?? []);
  const [everyStore, setEveryStore] = useState((account?.storeIds.length ?? 0) === 0);
  const [tried, setTried] = useState(false);
  const every = useMoneyStores();
  // A store that has closed stays only on a method already made for it.
  const stores = every.filter(
    (store) => store.closed !== true || account?.storeIds.includes(store.id) === true,
  );
  // One store has nothing to pick between.
  const picksStores = central && access.central && stores.length > 1;
  const storeIds = everyStore ? [] : [...picked].sort();

  const fee = useFeeForm(account?.id, kind, central, tried);
  const bank = useBankForm(account, kind, tried);
  // Saved already when only its fee failed: a second try sets the fee of that same method.
  const [savedId, setSavedId] = useState<string | undefined>(undefined);

  const changed =
    account === undefined
      ? name.trim() !== '' || bank.dirty
      : name.trim() !== account.name ||
        active !== account.active ||
        bank.dirty ||
        storeIds.join() !== [...account.storeIds].sort().join();
  // Xendit, once the method exists: the server must know it before it can be connected.
  const qris = account?.kind === 'qris' ? runtime.qris : undefined;
  const xendit = useQrisConnection(qris, account?.id ?? '');
  const keyTyped = xendit.connection === null && xendit.secretKey.trim() !== '';
  const dirty = changed || fee.dirty || keyTyped;
  const nameMissing = name.trim() === '';
  const noStore = picksStores && !everyStore && picked.length === 0;

  const others = useMoneyQuery(
    (rt) => rt.query('paymentAccounts', { everyStore: central }),
    `methodNames:${String(central)}`,
  );
  // The counter picks a method by its name alone, so two on offer in one store need two names.
  const nameTaken =
    changed &&
    active &&
    others.status === 'ready' &&
    methodNamed(others.data.rows, { id: account?.id ?? savedId, name, central, storeIds }) !==
      undefined;

  const save = (onDone: (notice: string) => void, onUnchanged: () => void): void => {
    setTried(true);
    if (nameMissing || nameTaken || noStore || !bank.valid || !fee.valid) return;
    if (keyTyped && !xendit.keyTyped) return;
    if (account !== undefined && !dirty) {
      onUnchanged();
      return;
    }
    const accountId = account?.id ?? savedId;
    const fields = {
      ...(accountId === undefined ? {} : { accountId }),
      kind,
      name: name.trim(),
      active,
      ...(bank.shown ? { bank: bank.value } : {}),
    };
    void runner
      .run(async () => {
        // First, so a refused key keeps the form open with the key still in it.
        if (keyTyped && !(await xendit.connect())) return false;
        let id = accountId;
        if (account === undefined || changed) {
          const done = central
            ? await runtime.run('saveCentralAccount', { ...fields, storeIds })
            : await runtime.run('saveAccount', fields);
          id = done.accountId;
          setSavedId(id);
        }
        if (id !== undefined) await fee.save(id);
        return true;
      })
      .then((result) => {
        if (result === true) onDone(tm('money.methods.saved', { name: name.trim() }));
      });
  };

  return {
    runner,
    title: tm(
      account !== undefined
        ? 'money.methods.editTitle'
        : kind === 'transfer'
          ? 'money.methods.addAccountTitle'
          : 'money.methods.addTitle',
    ),
    saveLabel: tm(keyTyped ? 'money.methods.connectAndSave' : 'money.methods.save'),
    example: tm(EXAMPLE_KEY[kind]),
    kind,
    setKind,
    name,
    setName,
    active,
    setActive,
    central,
    setCentral,
    choosesCentral: account === undefined && access.store && access.central,
    everyStore,
    setEveryStore,
    picked,
    togglePicked: (storeId) =>
      setPicked((current) =>
        current.includes(storeId) ? current.filter((id) => id !== storeId) : [...current, storeId],
      ),
    stores,
    picksStores,
    dirty,
    tried,
    nameError:
      tried && nameMissing
        ? tm('money.methods.nameRequired')
        : nameTaken
          ? tm('money.methods.nameTaken')
          : undefined,
    noStore,
    bank,
    fee,
    xendit: qris === undefined ? null : xendit,
    keyIncomplete: tried && keyTyped && !xendit.keyTyped,
    save,
  };
}
