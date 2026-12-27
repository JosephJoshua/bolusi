// "Tukar barang" on a sale in Riwayat, the same on the phone and the PC: the pieces brought back are
// picked as for a return, then Jual rings up the goods taken instead with their value as payment
// (sale.tsx `exchange`). Whoever sells does it: no money leaves the drawer. The server judges the
// whole as one step (rules.ts, `saleExchangedRule`).
import { formatMoney, keepCodeWhole } from '@bolusi/i18n';
import { useMemo } from 'react';

import { ti } from '../inventory/i18n.js';
import type { ExchangeDraft } from './cart-draft.js';
import { SALES_PERMISSION } from './constants.js';
import { tsales } from './i18n.js';
import { saleAllows, saleStage } from './machine.js';
import type { CartExchange } from './sale.js';
import type { SaleCustomerRow, SaleRef, SaleRow } from './queries.js';
import {
  keptPieces,
  returnAmount,
  returnSplit,
  swapSaving,
  type KeptPieces,
  type TakenLine,
} from './returns.js';
import { useSalesQuery, useSalesRuntime } from './runtime.js';
import { useMoneyBack } from './sale-cancel.js';
import { usePiecesBack, type PiecesForm } from './sale-return.js';

/** The pieces picked, on their way to Jual: the cart starts for the same buyer. */
export interface ExchangeStart {
  readonly exchange: ExchangeDraft;
  /** Buys at the same prices as before; null for a buyer without a name. */
  readonly customer: SaleCustomerRow | null;
}

export interface SaleExchange extends PiecesForm {
  /** This person may swap goods of this sale, and some are left to swap. */
  readonly available: boolean;
  /** The sale whose pieces paid for this one; null when none did. */
  readonly from: SaleRef | null;
  /** The pieces picked and why, for the cart that replaces them; null until ready. */
  readonly start: ExchangeStart | null;
}

export function useSaleExchange(saleId: string, now: number): SaleExchange {
  const runtime = useSalesRuntime();
  const { sale, back, form } = usePiecesBack(saleId, now, {
    worth: tsales('sales.exchange.goods'),
    left: tsales('sales.exchange.worth'),
    broken: 'sales.exchange.paketBroken',
  });
  const { fields, chosen } = form(null);
  // Jasa cannot be handed back, so it is never swapped.
  const lines = fields.lines.filter((line) => !line.service);
  const names = new Map(lines.map((line) => [line.itemId, line.name]));
  const { reduces, refunds } = returnSplit(fields.amount, back.owed);
  return {
    ...fields,
    lines,
    from: sale?.exchangedFrom ?? null,
    available:
      sale !== null &&
      runtime.hasPermission(SALES_PERMISSION.sell) &&
      (!fields.late || runtime.hasPermission(SALES_PERMISSION.returnLate)) &&
      saleAllows(
        saleStage({ settled: sale.settled, cancelled: sale.cancelled !== null }),
        'return',
      ) &&
      lines.some((line) => line.left > 0),
    start:
      sale === null || !fields.ready
        ? null
        : {
            customer:
              sale.customerId === null
                ? null
                : {
                    id: sale.customerId,
                    name: sale.customerName ?? '',
                    phone: sale.customerPhone,
                    categoryId: sale.categoryId,
                  },
            exchange: {
              saleId: sale.id,
              saleNumber: sale.saleNumber,
              reason: fields.reason.trim(),
              lines: chosen.map((line) => ({ ...line, name: names.get(line.itemId) ?? '' })),
              credit: refunds,
              offBon: reduces,
              rounding: Math.max(0, sale.rounding),
            },
          },
  };
}

/** What a cart's pieces brought back are worth on their sale as it stands, `owed` still on it. */
export function exchangeWorth(
  lines: readonly Pick<ExchangeDraft['lines'][number], 'itemId' | 'qty'>[],
  sale: Pick<SaleRow, 'total' | 'left' | 'lines' | 'pakets' | 'swaps' | 'returnedAmount'>,
  step: number,
  owed: number,
  /** The goods picked instead of them so far. */
  taken: readonly TakenLine[] = [],
): Pick<ExchangeDraft, 'credit' | 'offBon' | 'paketKept' | 'kept' | 'saving'> {
  const before = new Map(sale.lines.map((line) => [line.itemId, line.returned]));
  const productOf = new Map([...sale.lines, ...taken].map((one) => [one.itemId, one.productId]));
  const kept = keptPieces(sale, before, lines, taken, (itemId) => productOf.get(itemId) ?? null);
  const amount = returnAmount(sale, before, lines, step, sale.returnedAmount, kept);
  const { refunds, reduces } = returnSplit(amount, owed);
  const broken = returnAmount(sale, before, lines, step, sale.returnedAmount);
  const saving = swapSaving(sale, before, lines, sale.returnedAmount, kept);
  return {
    credit: refunds,
    offBon: reduces,
    ...(amount > broken || saving !== null ? { paketKept: true } : {}),
    ...(kept.length === 0 ? {} : { kept }),
    ...(saving === null ? {} : { saving }),
  };
}

/**
 * A cart's exchange at what its pieces are worth now: the sale they came from may have been paid,
 * lowered or taken back in part since the cart was started or set aside, and pieces replaced by the
 * same product keep their paket.
 */
export function useExchangeNow(
  draft: ExchangeDraft | null,
  taken: readonly TakenLine[],
): ExchangeDraft | null {
  const saleId = draft?.saleId ?? '';
  const read = useSalesQuery(async (rt) => {
    if (saleId === '') return null;
    const [sale, rounding] = await Promise.all([
      rt.query('sale', { saleId }),
      rt.query('cashRounding', {}),
    ]);
    const row = sale.rows[0];
    return row === undefined ? null : { sale: row, step: rounding.rows[0]?.step ?? 0 };
  }, `saleExchangeNow:${saleId}`);
  const back = useMoneyBack(saleId, 'exchange');
  const now = read.status === 'ready' ? read.data : null;
  const worth =
    draft === null || now === null || !back.known
      ? draft
      : exchangeWorth(draft.lines, now.sale, now.step, back.owed, taken);
  const credit = worth?.credit ?? 0;
  const offBon = worth?.offBon ?? 0;
  const paketKept = worth?.paketKept === true;
  const keptKey = JSON.stringify(worth?.kept ?? []);
  const carriedName = worth?.saving?.name;
  const carried = worth?.saving?.saving ?? 0;
  return useMemo(
    () =>
      draft === null ||
      (draft.credit === credit &&
        draft.offBon === offBon &&
        (draft.paketKept ?? false) === paketKept &&
        JSON.stringify(draft.kept ?? []) === keptKey &&
        draft.saving?.name === carriedName &&
        (draft.saving?.saving ?? 0) === carried)
        ? draft
        : {
            ...draft,
            credit,
            offBon,
            paketKept,
            kept: keptKey === '[]' ? undefined : (JSON.parse(keptKey) as KeptPieces[]),
            saving: carriedName === undefined ? undefined : { name: carriedName, saving: carried },
          },
    [draft, credit, offBon, paketKept, keptKey, carriedName, carried],
  );
}

/** What still has to be filled in before the goods that replace them are picked. */
export function exchangeHint(form: Pick<PiecesForm, 'lines' | 'reason'>): string {
  const picked = form.lines.some((line) => line.qty > 0);
  const reasoned = form.reason.trim() !== '';
  if (picked && !reasoned) return tsales('sales.exchange.reasonOnlyHint');
  if (picked && form.lines.some((line) => line.qty > 0 && line.damaged && line.cause === null)) {
    return ti('inventory.rusak.causeHint');
  }
  return tsales(!picked && reasoned ? 'sales.exchange.pickHint' : 'sales.exchange.reasonHint');
}

/**
 * The cart's banner while it replaces goods: whose sale and what they are worth, or why it cannot be
 * saved yet.
 */
export function exchangeLine(exchange: CartExchange): {
  readonly message: string;
  readonly tone: 'info' | 'warning';
} {
  const { draft } = exchange;
  if (exchange.blocked) {
    return {
      message: tsales('sales.exchange.cheaper', { amount: formatMoney(exchange.rest) }),
      tone: 'warning',
    };
  }
  const onBon = draft.credit === 0 && draft.offBon > 0;
  const line = tsales(onBon ? 'sales.exchange.cartBon' : 'sales.exchange.cart', {
    number: keepCodeWhole(draft.saleNumber),
    amount: formatMoney(onBon ? draft.offBon : draft.credit),
  });
  return {
    message: draft.paketKept === true ? `${line} ${tsales('sales.exchange.paketKept')}` : line,
    tone: 'info',
  };
}
