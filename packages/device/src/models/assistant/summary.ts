// The evening summary as Tanya AI shows it (docs/ai.md, "Evening summary"): what needs a look first,
// then each store's day, every figure beside its usual day. Counted on the server; words here.
import type { AiFindingVerdict, AiSummaryCheck, SummaryFigure, SummaryRes } from '@bolusi/schemas';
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
  /** "Pengembalian dana Rp 750.000", "Hanya 2 servisan masuk", "1 barang perlu dipesan". */
  readonly text: string;
  /**
   * The quieter line under it: the store, then the usual day when there is one ("Toko Sentani ·
   * biasanya paling banyak Rp 300.000").
   */
  readonly detail: string;
}

/** What the nightly AI look found, in the model's words, and what the person said of it. */
export interface SummaryFindingView {
  /** The finding's id, to give a verdict on. */
  readonly key: string;
  readonly text: string;
  /** The store it is about; null when it compares stores. */
  readonly store: string | null;
  readonly verdict: AiFindingVerdict | null;
}

export interface SummaryView {
  readonly looks: readonly SummaryLook[];
  readonly findings: readonly SummaryFindingView[];
  readonly stores: readonly {
    readonly key: string;
    readonly name: string;
    readonly rows: readonly SummaryRow[];
  }[];
}

export const shown = (unit: 'count' | 'rupiah', value: number): string =>
  unit === 'rupiah' ? formatMoney(value) : formatNumber(value);

/** "2 servisan terlambat", "Utang supplier lewat jatuh tempo Rp 1.200.000". */
const checkText = (measure: AiSummaryCheck, value: number): string =>
  t(`auth.assistant.summary.look.${measure}`, { value: checkValue(measure, value) });

export const checkValue = (measure: AiSummaryCheck, value: number): string =>
  shown(measure === 'purchasing.overdue' ? 'rupiah' : 'count', value);

/** "biasanya sekitar 11"; one watched for being high is said against its top. Null for a new store. */
export function usualText({ usual, stands, unit }: SummaryFigure): string | null {
  if (usual === null) return null;
  if (stands === 'high') {
    return t('auth.assistant.summary.usualUpTo', { amount: shown(unit, usual.high) });
  }
  return usual.median === 0
    ? t('auth.assistant.summary.usualNone')
    : t('auth.assistant.summary.usual', { amount: shown(unit, usual.median) });
}

const detailOf = (store: string, usual: string | null): string =>
  usual === null ? store : `${store} · ${usual}`;

export function summaryView(summary: SummaryRes): SummaryView {
  const looks: SummaryLook[] = [];
  const stores = summary.stores.map((store) => {
    const rows = store.figures.map((figure): SummaryRow => {
      const label = t(`auth.assistant.measure.${figure.measure}`);
      const value = shown(figure.unit, figure.value);
      const usual = usualText(figure);
      if (figure.stands !== null) {
        looks.push({
          key: `${store.id}:${figure.measure}`,
          store: store.name,
          text: t(`auth.assistant.summary.look.${figure.measure}`, { value }),
          detail: detailOf(store.name, usual),
        });
      }
      return { key: figure.measure, label, value, usual, stands: figure.stands };
    });
    for (const check of store.checks) {
      if (check.value === 0) continue;
      looks.push({
        key: `${store.id}:${check.measure}`,
        store: store.name,
        text: checkText(check.measure, check.value),
        detail: store.name,
      });
    }
    return { key: store.id, name: store.name, rows };
  });
  const names = new Map(summary.stores.map((store) => [store.id, store.name]));
  const findings = (summary.findings ?? []).map((finding): SummaryFindingView => ({
    key: finding.id,
    text: finding.text,
    store: finding.storeId === null ? null : (names.get(finding.storeId) ?? null),
    verdict: finding.verdict,
  }));
  return { looks, findings, stores };
}

/** Beranda's card title for a store day, the year left out (it is always a recent day): "Ringkasan 30 November". */
export function summaryCardTitle(day: string): string {
  return t('auth.assistant.summary.cardTitle', { day: aiDayName(day).replace(/\u00a0\d{4}$/, '') });
}
