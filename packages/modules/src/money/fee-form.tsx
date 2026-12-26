// "Biaya bank" on a QRIS or card machine's form ("Metode pembayaran"), shared by the phone and the
// PC: a QRIS takes one of the official fees by the size of the business, or one typed; a card
// machine's is typed. The day it counts from is always shown and may be corrected on its own. Only for
// whoever keeps the fees: the server counts them every night (bank-fees.ts).
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { dayOf, dayStart } from '../screen-kit/days.js';
import { useTick } from '../screen-kit/tick.js';
import { hundredthsFromText, hundredthsText } from '../shared/percent.js';

import {
  FEE_KINDS,
  MAX_FEE_PERCENT,
  QRIS_FEES,
  feeOn,
  feeStartDays,
  sameFee,
  type Fee,
  type MethodFee,
} from './bank-fees.js';
import { MONEY_PERMISSION, type PaymentAccountKind } from './constants.js';
import { tm } from './i18n.js';
import { useMoneyQuery, useMoneyRuntime } from './runtime.js';

export const FEE_CHOICES = ['none', 'micro', 'regular', 'own'] as const;
export type FeeChoice = (typeof FEE_CHOICES)[number];

export function feeChoiceLabel(choice: FeeChoice): string {
  if (choice === 'none') return tm('money.fee.none');
  if (choice === 'own') return tm('money.fee.own');
  const percent = hundredthsText(QRIS_FEES[choice].percent);
  return tm(choice === 'micro' ? 'money.fee.micro' : 'money.fee.regular', { percent });
}

function choiceOf(kind: PaymentAccountKind, fee: Fee): FeeChoice {
  if (fee.percent === 0) return 'none';
  if (kind !== 'qris') return 'own';
  if (sameFee(fee, QRIS_FEES.micro)) return 'micro';
  return sameFee(fee, QRIS_FEES.regular) ? 'regular' : 'own';
}

/** The fees that count now, by method; empty for whoever does not keep them. */
export function useMethodFees(nonce = 0): ReadonlyMap<string, MethodFee> | null {
  const runtime = useMoneyRuntime();
  const keeps = runtime.hasPermission(MONEY_PERMISSION.recordAccountMoney);
  const fees = useMoneyQuery<readonly MethodFee[]>(
    async (rt) => (keeps ? (await rt.query('methodFees', {})).rows : []),
    `methodFees:${String(keeps)}:${String(nonce)}`,
  );
  if (!keeps || fees.status !== 'ready') return null;
  return new Map(fees.data.map((fee) => [fee.accountId, fee]));
}

/** A method's fee in the list: "Biaya bank 0,7%", or that none is set yet. Null where none applies. */
export function feeSummary(
  account: { readonly id: string; readonly kind: PaymentAccountKind; readonly active: boolean },
  fees: ReadonlyMap<string, Fee> | null,
): string | null {
  if (fees === null || !account.active || !FEE_KINDS.includes(account.kind)) return null;
  const fee = fees.get(account.id);
  if (fee === undefined) return tm('money.fee.unset');
  return fee.percent === 0
    ? tm('money.fee.summaryNone')
    : tm('money.fee.summary', { percent: hundredthsText(fee.percent) });
}

export interface FeeForm {
  /** Whether the form asks for it: a QRIS or card machine, for whoever keeps its fees. */
  readonly shown: boolean;
  /** Only a QRIS has official fees to pick from. */
  readonly choices: readonly FeeChoice[];
  /** Null until one is set or picked. */
  readonly choice: FeeChoice | null;
  readonly setChoice: (choice: FeeChoice) => void;
  /** Whether the percentage is typed: "Isi sendiri". */
  readonly typed: boolean;
  readonly percent: string;
  readonly setPercent: (text: string) => void;
  readonly percentError: string | undefined;
  /** The free-up-to amount as digits; asked of a QRIS only. */
  readonly freeUpTo: string;
  readonly setFreeUpTo: (digits: string) => void;
  readonly asksFreeUpTo: boolean;
  /** What the fee takes, with an example in rupiah; null until there is one. */
  readonly explained: string | null;
  readonly dirty: boolean;
  /** The day it counts from: a saved fee's own, today for a new one. Null until a fee is picked. */
  readonly from: null | {
    readonly value: number;
    readonly set: (at: number) => void;
    readonly now: number;
    readonly min: number;
  };
  readonly valid: boolean;
  /** Saves it for the method; nothing when it did not change. */
  readonly save: (accountId: string) => Promise<void>;
}

/** An amount a fee is easy to see on: a clean one, above what is free. */
function exampleOf(fee: Fee): number {
  return Math.max(1_000_000, fee.freeUpTo * 2);
}

export function useFeeForm(
  accountId: string | undefined,
  kind: PaymentAccountKind,
  central: boolean,
  tried: boolean,
): FeeForm {
  const runtime = useMoneyRuntime();
  const fees = useMethodFees();
  const saved = accountId === undefined ? undefined : fees?.get(accountId);
  const [picked, setPicked] = useState<FeeChoice | null>(null);
  const [percentTyped, setPercent] = useState<string | null>(null);
  const [freeTyped, setFreeUpTo] = useState<string | null>(null);
  useTick(60_000);
  const now = Date.now();
  const today = dayOf(now);
  const [fromPicked, setFrom] = useState<string | null>(null);

  const shown =
    fees !== null &&
    FEE_KINDS.includes(kind) &&
    (!central || runtime.hasPermission(MONEY_PERMISSION.manageCentralAccounts));
  const choices: readonly FeeChoice[] = kind === 'qris' ? FEE_CHOICES : ['none', 'own'];
  const choice = picked ?? (saved === undefined ? null : choiceOf(kind, saved));
  const typed = choice === 'own';
  const percent = percentTyped ?? (saved?.percent ? hundredthsText(saved.percent) : '');
  const freeUpTo = freeTyped ?? (saved?.freeUpTo ? String(saved.freeUpTo) : '');
  const asksFreeUpTo = typed && kind === 'qris';

  const typedPercent = hundredthsFromText(percent, MAX_FEE_PERCENT);
  const fee: Fee | null =
    choice === null
      ? null
      : choice === 'none'
        ? { percent: 0, freeUpTo: 0 }
        : choice !== 'own'
          ? QRIS_FEES[choice]
          : typedPercent === null || typedPercent === 0
            ? null
            : { percent: typedPercent, freeUpTo: asksFreeUpTo ? Number(freeUpTo || '0') : 0 };
  const kept = saved !== undefined && fee !== null && sameFee(fee, saved);
  const from = fromPicked ?? (kept ? saved.fromDay : today);
  const dirty = shown && choice !== null && !(kept && from === saved.fromDay);
  const valid = !shown || !dirty || fee !== null;

  let explained: string | null = null;
  if (fee !== null && fee.percent > 0) {
    const amount = exampleOf(fee);
    const says = {
      percent: hundredthsText(fee.percent),
      amount: formatMoney(amount),
      fee: formatMoney(feeOn(fee, amount)),
      free: formatMoney(fee.freeUpTo),
    };
    explained =
      fee.freeUpTo === 0 ? tm('money.fee.explained', says) : tm('money.fee.explainedAbove', says);
  }

  return {
    shown,
    choices,
    choice,
    setChoice: setPicked,
    typed,
    percent,
    setPercent: (text) => setPercent(text.replace(/[^\d.,]/g, '').slice(0, 5)),
    percentError: tried && typed && !valid ? tm('money.fee.percentInvalid') : undefined,
    freeUpTo,
    setFreeUpTo,
    asksFreeUpTo,
    explained,
    dirty,
    from:
      choice === null
        ? null
        : {
            value: dayStart(from),
            set: (at) => setFrom(dayOf(at)),
            now,
            min: dayStart(feeStartDays(today).first),
          },
    valid,
    save: async (id) => {
      if (!dirty || fee === null) return;
      await runtime.run(central ? 'setCentralMethodFee' : 'setMethodFee', {
        accountId: id,
        percent: fee.percent,
        freeUpTo: fee.freeUpTo,
        from,
      });
    },
  };
}
