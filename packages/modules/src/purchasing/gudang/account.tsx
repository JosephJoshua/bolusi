// What a store owes its Gudangs, the same on the phone and the PC: which Gudangs there are, how each
// account reads, and the lines its page shows. The screens only lay it out.
import { formatDay, formatDayInText, formatMoney } from '@bolusi/i18n';
import { useEffect, useState } from 'react';

import { opensBills } from '../constants.js';
import { tp } from '../i18n.js';
import { sourceLabel } from '../payments/pay-form.js';
import { usePurchasingQuery, usePurchasingRuntime, type GudangChoice } from '../runtime.js';
import type { GudangAccountRow, GudangArrivalRow, GudangPaymentRow } from './queries.js';

/** The business's Gudangs, as the device last heard; empty until read or where there are none. */
export function useGudangs(): readonly GudangChoice[] {
  const runtime = usePurchasingRuntime();
  const [gudangs, setGudangs] = useState<readonly GudangChoice[]>([]);
  useEffect(() => {
    let live = true;
    void runtime
      .gudangs()
      .then((rows) => {
        if (live) setGudangs(rows);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [runtime]);
  return gudangs;
}

export interface GudangStanding {
  readonly gudang: GudangChoice;
  readonly account: GudangAccountRow;
}

/**
 * Each Gudang's account, for whoever reads the bills; empty where the business has no Gudang (or
 * this store is its only one). A Gudang nothing ever came from and nothing was paid is left out.
 */
export function useGudangAccounts(): readonly GudangStanding[] {
  const runtime = usePurchasingRuntime();
  const gudangs = useGudangs();
  const reads = opensBills(runtime) && gudangs.length > 0;
  const ids = gudangs.map((gudang) => gudang.id);
  const query = usePurchasingQuery(
    async (rt) => (reads ? (await rt.query('gudangAccounts', { gudangIds: ids })).rows : []),
    `gudangAccounts:${ids.join(',')}:${String(reads)}`,
  );
  if (query.status !== 'ready') return [];
  return query.data
    .map((account) => ({
      gudang: gudangs.find((gudang) => gudang.id === account.gudangId)!,
      account,
    }))
    .filter(
      ({ gudang, account }) =>
        gudang !== undefined &&
        (account.received !== 0 ||
          account.returned !== 0 ||
          account.paid !== 0 ||
          account.unpriced !== 0),
    );
}

/** One Gudang's account with its arrivals and payments, kept live. */
export function useGudangAccount(gudangId: string, nonce = 0) {
  return usePurchasingQuery(
    async (rt) => (await rt.query('gudangAccount', { gudangId })).rows[0],
    `gudangAccount:${gudangId}:${String(nonce)}`,
  );
}

/** How an account stands, in a few words: "Belum dibayar Rp 252.000", "Lebih bayar …", "Lunas". */
export function gudangStandingText(account: Pick<GudangAccountRow, 'owed'>): string {
  if (account.owed > 0) return tp('purchasing.gudang.owed', { amount: formatMoney(account.owed) });
  if (account.owed < 0) {
    return tp('purchasing.gudang.ahead', { amount: formatMoney(-account.owed) });
  }
  return tp('purchasing.gudang.settled');
}

/** The same standing where it leads the account's page: a small label over the figure alone. */
export function gudangStandingLead(account: Pick<GudangAccountRow, 'owed'>): {
  readonly label: string | null;
  readonly figure: string;
} {
  if (account.owed === 0) return { label: null, figure: tp('purchasing.gudang.settled') };
  return {
    label: tp(account.owed > 0 ? 'purchasing.gudang.owedLabel' : 'purchasing.gudang.aheadLabel'),
    figure: formatMoney(Math.abs(account.owed)),
  };
}

/** When a Kiriman on the account moved: "Diterima 28/11/2026", or "Dikirim balik 28/11/2026". */
export function gudangKirimanWhen(arrival: GudangArrivalRow): string {
  return arrival.sentBack === true
    ? tp('purchasing.gudang.sentBackLine', { date: formatDayInText(arrival.at) })
    : tp('purchasing.gudang.arrivedLine', { date: formatDayInText(arrival.at) });
}

/** "28/11/2026 · BCA Toko": when a payment was made and from where. */
export function gudangPaymentWhen(payment: GudangPaymentRow): string {
  const source = sourceLabel(
    { kind: payment.sourceKind, name: payment.accountName },
    payment.severalDrawers,
  );
  return tp('purchasing.pay.line', { date: formatDay(payment.createdAt), source });
}

/** "28/11/2026 · BCA Toko · TRF 0912": the payment in one line, as a confirm names it. */
export function gudangPaymentLine(payment: GudangPaymentRow): string {
  return [gudangPaymentWhen(payment), payment.reference]
    .filter((part) => part !== null)
    .join(' · ');
}

/** What cancelling a Gudang payment does, naming where its money goes back to. */
export function gudangVoidHint(payment: GudangPaymentRow): string {
  if (payment.sourceKind === 'owner') return tp('purchasing.gudang.voidHintOwner');
  return tp('purchasing.gudang.voidHint', {
    source: sourceLabel(
      { kind: payment.sourceKind, name: payment.accountName },
      payment.severalDrawers,
    ),
  });
}
