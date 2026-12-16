// The lines under the cart's bon switch, the same on the phone and the PC.
import { formatMoney, joinFactsWhole } from '@bolusi/i18n';

import { tsales } from './i18n.js';

/**
 * "Batas bon Rp 2.000.000", and once something is owed "· Belum lunas Rp 500.000 · Sisa Rp 1.500.000".
 */
export function bonTermsLine(bon: {
  readonly limit: number;
  readonly owed: number;
  readonly room: number | null;
}): string {
  // Each fact kept whole, so a narrow line wraps between them, never inside "Sisa Rp 1.650.000".
  return joinFactsWhole([
    tsales('sales.bon.limit', { amount: formatMoney(bon.limit) }),
    ...(bon.owed > 0
      ? [
          tsales('sales.bon.owed', { amount: formatMoney(bon.owed) }),
          tsales('sales.bon.room', { amount: formatMoney(bon.room ?? 0) }),
        ]
      : []),
  ]);
}
