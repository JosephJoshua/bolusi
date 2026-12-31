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
import {
  bankGroups,
  bankOf,
  banksFor,
  banksOf,
  openBanks,
  paysInto,
  type BankGroup,
} from './paid-into.js';
import { methodNamed, type PaymentAccountRow } from './queries.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyStore } from './runtime.js';

export const KIND_KEY: Readonly<Record<PaymentAccountKind, MoneyKey>> = {
  qris: 'money.kind.qris',
  edc: 'money.kind.edc',
  transfer: 'money.kind.transfer',
};

/** What a method paid into a bank account can be. */
export const PAYING_KINDS = ['qris', 'edc'] as const satisfies readonly PaymentAccountKind[];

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

/** The account behind a transfer, or what a method costs. */
export function methodFeeText(
  account: PaymentAccountRow,
  fees: ReadonlyMap<string, Fee> | null,
): string | null {
  return account.bank !== undefined ? bankAccountText(account.bank) : feeSummary(account, fees);
}

/**
 * The list, by bank account: first the methods whose account nobody has said yet, or where the
 * store has no account at all the place to add one; those switched off last.
 */
export function groupsOf(
  rows: readonly PaymentAccountRow[],
): readonly BankGroup<PaymentAccountRow>[] {
  const groups = bankGroups(methodsInOrder(rows));
  return openBanks(rows).length > 0 || groups.some(({ bank }) => bank === null)
    ? groups
    : [{ bank: null, methods: [] }, ...groups];
}

/** What stands over a group: the account, or what is asked of the methods with none. */
export function bankHeading(
  bank: PaymentAccountRow | null,
  stores: readonly MoneyStore[],
  hasBanks: boolean,
): { readonly title: string; readonly note: string | null } {
  if (bank !== null) return { title: bank.name, note: bankSummary(bank, stores) };
  return hasBanks
    ? { title: tm('money.methods.unknownTitle'), note: tm('money.methods.unknownHint') }
    : { title: tm('money.methods.noBankTitle'), note: tm('money.methods.noBankHint') };
}

/** What stands under a bank account's name: its number, its stores, whether it is in use. */
function bankSummary(bank: PaymentAccountRow, stores: readonly MoneyStore[]): string | null {
  const parts = [
    bank.bank === undefined ? '' : bankAccountText(bank.bank),
    bank.central ? methodStores(bank, stores) : '',
    bank.active ? '' : tm('money.methods.inactive'),
  ].filter((part) => part !== '');
  return parts.length === 0 ? null : parts.join(' · ');
}

/** "QRIS · Sorong, Manokwari · Biaya bank 0,7%". */
export function methodSummary(
  account: PaymentAccountRow,
  stores: readonly MoneyStore[],
  fees: ReadonlyMap<string, Fee> | null,
): string {
  return [
    tm(KIND_KEY[account.kind]),
    account.central ? methodStores(account, stores) : '',
    account.active ? '' : tm('money.methods.inactive'),
    methodFeeText(account, fees) ?? '',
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

/** "Uang masuk ke rekening": which bank account a QRIS or card machine is paid into. */
export interface PaidIntoField {
  /** The accounts it can be paid into, then "Belum tahu". */
  readonly options: readonly { readonly value: string; readonly label: string }[];
  /** `UNKNOWN_BANK` while nobody knows; null until the counter says either. */
  readonly value: string | null;
  readonly set: (value: string) => void;
  /** What moves with it, once another account than the one it paid into is picked; else null. */
  readonly moves: string | null;
}

export const UNKNOWN_BANK = 'unknown';

export interface PaymentMethodForm {
  readonly runner: ActionRunner;
  /** "Tambah rekening" for a bank account, "Tambah metode" for the rest. */
  readonly title: string;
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
  /** The bank account it is paid into; null for a bank account, and where there is none to name. */
  readonly paidInto: PaidIntoField | null;
  /** Whether customers transfer to it themselves; null for a QRIS or card machine. */
  readonly transfers: { readonly on: boolean; readonly set: (on: boolean) => void } | null;
  /** Why it cannot be switched off yet: QRIS or card machines still pay into it. */
  readonly keepsActive: string | null;
  /** The account a customer transfers to (bank-account.ts); not shown while they do not. */
  readonly bank: BankForm;
  /** What the bank keeps of its payments (fee-form.tsx). */
  readonly fee: FeeForm;
  /** Saves it; `onDone` gets the notice to show. Nothing changed on an edit just closes it. */
  readonly save: (onDone: (notice: string) => void, onUnchanged: () => void) => void;
}

/**
 * The add or edit form for one method; `account` absent to add one, starting at `firstKind`, and
 * for a QRIS or card machine paid into `into`.
 */
export function usePaymentMethodForm(
  account: PaymentAccountRow | undefined,
  firstKind: PaymentAccountKind = 'qris',
  into?: string,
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

  // Every method that may stand beside it: its own, the head office's, those switched off.
  const all = useMoneyQuery(
    (rt) => rt.query('paymentAccounts', { includeInactive: true, everyStore: central }),
    `methodLinks:${String(central)}`,
  );
  const rows = all.status === 'ready' ? all.data.rows : [];
  const [intoPicked, setInto] = useState<string | null>(into ?? null);
  const [transfersPicked, setTransfers] = useState<boolean | null>(null);
  const banks = paysInto({ kind }) ? banksFor(rows, { central, storeIds }) : [];
  // The one it names, or the only one there is, stands until another is picked.
  const intoSaved = account === undefined ? null : (bankOf(account, rows)?.id ?? null);
  const intoStart =
    intoSaved ?? (account !== undefined ? UNKNOWN_BANK : banks.length === 1 ? banks[0]!.id : null);
  const intoNow = intoPicked ?? intoStart;
  const namable = [...banks, ...banksOf(rows).filter(({ id }) => id === intoNow)].filter(
    (row, index, list) => list.findIndex(({ id }) => id === row.id) === index,
  );
  const intoValid =
    intoNow === UNKNOWN_BANK || banks.some(({ id }) => id === intoNow) || intoNow === intoSaved;
  const paidInto: PaidIntoField | null =
    !paysInto({ kind }) || namable.length === 0
      ? null
      : {
          options: [
            ...namable.map((row) => ({ value: row.id, label: row.name })),
            { value: UNKNOWN_BANK, label: tm('money.methods.paidIntoUnknown') },
          ],
          value: intoValid ? intoNow : null,
          set: setInto,
          moves:
            intoSaved !== null && intoNow !== intoSaved && intoNow !== UNKNOWN_BANK
              ? tm('money.methods.paidIntoMoves')
              : null,
        };
  const takes = transfersPicked ?? account?.takesTransfers !== false;
  const paidHere =
    account === undefined || account.kind !== 'transfer'
      ? []
      : rows.filter((row) => row.active && paysInto(row) && row.paidInto === account.id);
  const keepsActive =
    !active && paidHere.length > 0
      ? tm('money.methods.stillPaidInto', { names: paidHere.map((row) => row.name).join(', ') })
      : null;
  // Its number stays as saved while customers do not transfer to it.
  const bankValue = takes && bank.valid ? bank.value : (account?.bank ?? null);
  const linksDirty =
    (paidInto !== null && intoPicked !== null && intoPicked !== intoStart) ||
    (kind === 'transfer' && takes !== (account?.takesTransfers !== false));

  const changed =
    account === undefined
      ? name.trim() !== '' || bank.dirty || linksDirty
      : name.trim() !== account.name ||
        active !== account.active ||
        bank.dirty ||
        linksDirty ||
        storeIds.join() !== [...account.storeIds].sort().join();
  const dirty = changed || fee.dirty;
  const nameMissing = name.trim() === '';
  const noStore = picksStores && !everyStore && picked.length === 0;

  // The counter picks a method by its name alone, so two on offer in one store need two names.
  const nameTaken =
    changed &&
    active &&
    all.status === 'ready' &&
    methodNamed(
      rows.filter((row) => row.active),
      { id: account?.id ?? savedId, name, central, storeIds },
    ) !== undefined;

  const save = (onDone: (notice: string) => void, onUnchanged: () => void): void => {
    setTried(true);
    if (
      nameMissing ||
      nameTaken ||
      noStore ||
      (takes && !bank.valid) ||
      !fee.valid ||
      keepsActive !== null
    )
      return;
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
      ...(bank.shown ? { bank: bankValue, takesTransfers: takes } : {}),
      // Said or not: what stays open is kept as not known, which the list then asks about.
      ...(paidInto === null
        ? {}
        : { paidInto: paidInto.value === UNKNOWN_BANK ? null : paidInto.value }),
    };
    void runner
      .run(async () => {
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
        ? kind === 'transfer'
          ? 'money.methods.editAccountTitle'
          : 'money.methods.editTitle'
        : kind === 'transfer'
          ? 'money.methods.addAccountTitle'
          : 'money.methods.addTitle',
    ),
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
    paidInto,
    transfers: kind === 'transfer' ? { on: takes, set: setTransfers } : null,
    keepsActive,
    bank: { ...bank, shown: bank.shown && takes },
    fee,
    save,
  };
}
