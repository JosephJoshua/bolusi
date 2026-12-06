// The evening summary as Tanya AI shows it (docs/ai.md, "Evening summary"): what needs a look first,
// then each store's day, every figure beside its usual day. Counted on the server; words here.
import type { SummaryRes } from '@bolusi/schemas';
import { formatMoney, formatNumber, t } from '@bolusi/i18n';

import { aiDayName } from '../ai-limits/model.js';

/** One figure of a store's day. */
export interface SummaryRow {
  readonly key: string;
  /** "Servisan masuk". */
  readonly label: string;
  /** "12", "Rp 3.450.000". */
  readonly value: string;
  /** "biasanya sekitar 11", "biasanya paling banyak Rp 300.000"; null for a new store. */
  readonly usual: string | null;
  /** Above or below the usual day, the way the figure is watched; null otherwise. */
  readonly stands: 'high' | 'low' | null;
}

/** Something worth a look: a figure that stood out, or work a fixed check found waiting. */
export interface SummaryLook {
  readonly key: string;
  readonly store: string;
  /** " · Toko Sentani" after the point; the dot never ends a line without the store. */
  readonly where: string;
  /** "Pengembalian dana Rp 750.000", "Hanya 2 servisan masuk", "1 sparepart hampir habis". */
  readonly text: string;
  /** "biasanya paling banyak Rp 300.000"; null for a check. */
  readonly usual: string | null;
}

export interface SummaryView {
  readonly looks: readonly SummaryLook[];
  readonly stores: readonly {
    readonly key: string;
    readonly name: string;
    readonly rows: readonly SummaryRow[];
  }[];
}

const shown = (unit: 'count' | 'rupiah', value: number): string =>
  unit === 'rupiah' ? formatMoney(value) : formatNumber(value);

const whereOf = (store: string): string => `\u00a0·\u00a0${store}`;

export function summaryView(summary: SummaryRes): SummaryView {
  const looks: SummaryLook[] = [];
  const stores = summary.stores.map((store) => {
    const rows = store.figures.map((figure): SummaryRow => {
      const label = t(`auth.assistant.measure.${figure.measure}`);
      const value = shown(figure.unit, figure.value);
      // A figure watched for being high is said against its top; any other against its middle.
      const usual =
        figure.usual === null
          ? null
          : figure.stands === 'high'
            ? t('auth.assistant.summary.usualUpTo', {
                amount: shown(figure.unit, figure.usual.high),
              })
            : figure.usual.median === 0
              ? t('auth.assistant.summary.usualNone')
              : t('auth.assistant.summary.usual', {
                  amount: shown(figure.unit, figure.usual.median),
                });
      if (figure.stands !== null) {
        looks.push({
          key: `${store.id}:${figure.measure}`,
          store: store.name,
          where: whereOf(store.name),
          text: t(`auth.assistant.summary.look.${figure.measure}`, { value }),
          usual,
        });
      }
      return { key: figure.measure, label, value, usual, stands: figure.stands };
    });
    for (const check of store.checks) {
      if (check.value === 0) continue;
      looks.push({
        key: `${store.id}:${check.measure}`,
        store: store.name,
        where: whereOf(store.name),
        text: t(`auth.assistant.summary.look.${check.measure}`, {
          value: formatNumber(check.value),
        }),
        usual: null,
      });
    }
    return { key: store.id, name: store.name, rows };
  });
  return { looks, stores };
}

/** Beranda's card title for a store day, the year left out (it is always a recent day): "Ringkasan 30 November". */
export function summaryCardTitle(day: string): string {
  return t('auth.assistant.summary.cardTitle', { day: aiDayName(day).replace(/\u00a0\d{4}$/, '') });
}
