// "Belum ada harga", the same on the phone and the PC: the repairs this store did lately on phones
// the price list does not price, for whoever changes the list, each ready to become a row with the
// price the store usually charged for it filled in.
import { formatMoney } from '@bolusi/i18n';

import { tn } from './i18n.js';
import { PRICE_GAP_DAYS, type PriceGapRow } from './price-gaps.queries.js';
import { amountCell } from './price-sheet.js';
import { priceGradeLabel, priceTitle, priceTypeLabel, type PriceType } from './price-terms.js';
import { useRepairQuery, useRepairRuntime } from './runtime.js';
import { REPAIR_PERMISSION } from './constants.js';

export type { PriceGapRow };

/**
 * The gaps, the most common first, for the repair types the list may price (a type typed in at
 * intake that the business does not list has no row to become); null while read, and for whoever
 * cannot change the list.
 */
export function usePriceGaps(
  types: readonly PriceType[] | null,
  /** Changes when the list was saved, so a gap it now prices leaves. */
  reload = 0,
): readonly PriceGapRow[] | null {
  const runtime = useRepairRuntime();
  const may = runtime.hasPermission(REPAIR_PERMISSION.managePrices);
  const query = useRepairQuery(
    async (rt) =>
      may
        ? (await rt.query('priceGaps', { since: Date.now() - PRICE_GAP_DAYS * 86_400_000 })).rows
        : [],
    `priceGaps:${String(may)}:${String(reload)}`,
  );
  if (!may || query.status !== 'ready' || types === null) return null;
  return query.data.filter((gap) => types.some((type) => type.id === gap.repairType));
}

/** "Ganti baterai (Original)" and "Samsung Galaxy A14": what the gap is a price for. */
export function gapTitle(
  gap: PriceGapRow,
  types: readonly PriceType[] | null,
  grades: readonly PriceType[] | null,
): string {
  return priceTitle(priceTypeLabel(types, gap.repairType), priceGradeLabel(grades, gap.grade));
}

export function gapPhone(gap: PriceGapRow): string {
  return `${gap.brand} ${gap.model}`.trim();
}

/** "3 servisan · biasanya Rp 160.000": how often it came in and what it was charged. */
export function gapDetail(gap: PriceGapRow): string {
  const count = tn('repair.prices.gaps.count', { count: gap.count });
  return gap.suggested === null
    ? count
    : `${count} · ${tn('repair.prices.gaps.usually', { amount: formatMoney(gap.suggested) })}`;
}

/** The sheet's cells for a new row from the gap: the owner checks the price and saves. */
export function gapCells(
  gap: PriceGapRow,
  types: readonly PriceType[],
  grades: readonly PriceType[],
): Readonly<Record<string, string>> {
  return {
    type: priceTypeLabel(types, gap.repairType),
    models: gapPhone(gap),
    grade: priceGradeLabel(grades, gap.grade) ?? '',
    amount: amountCell(gap.suggested),
  };
}
