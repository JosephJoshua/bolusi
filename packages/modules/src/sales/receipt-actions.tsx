// A saved sale's receipt, the same on the phone and the PC: read the sale as it was recorded and
// its payments, then print it on this device's receipt printer or send it to the customer. Only
// opening WhatsApp (or copying the text) is the screen's own.
import { useEffect, useState } from 'react';

import { useMoneyQuery } from '../money/runtime.js';
import { accountLabel } from '../money/kas.js';
import { useDoneNote, type ReceiptPrinter } from '../screen-kit/index.js';
import { whatsAppNumber } from '../shared/whatsapp.js';
import { SALES_DOCUMENT_KIND } from './constants.js';
import { tsales } from './i18n.js';
import type { SaleRow } from './queries.js';
import { receiptDocument, receiptMessage, type ReceiptSale } from './receipt.js';
import { useSalesQuery } from './runtime.js';

export interface SaleReceipt {
  /** Null until the sale and its payments are read. */
  readonly sale: ReceiptSale | null;
  /** Who bought, for their page; null for an anonymous sale or until it is read. */
  readonly customerId: string | null;
  /** This device prints receipts. */
  readonly canPrint: boolean;
  readonly printing: boolean;
  /** Printed at least once from here: the action reads "Cetak ulang". */
  readonly printed: boolean;
  /** Why the last print did not go out, said for the reader. */
  readonly problem: string | null;
  readonly print: () => void;
  /** What was done ("Struk dicetak."), where no toast can say it; the screen draws it then. */
  readonly note: string | null;
  /** Says a step is done: a toast, or `note`. */
  readonly say: (message: string | null) => void;
  /** The message for the customer, and their WhatsApp number when the sale names one. */
  readonly message: { readonly text: string; readonly number: string | null } | null;
}

export function useSaleReceipt(saleId: string | null, printer: ReceiptPrinter | null): SaleReceipt {
  const row = useSalesQuery(
    async (rt): Promise<SaleRow | null> =>
      saleId === null ? null : ((await rt.query('sale', { saleId })).rows[0] ?? null),
    `sale:${saleId ?? ''}`,
  );
  const money = useMoneyQuery(
    async (rt) => {
      if (saleId === null) return null;
      const [document, accounts, drawers] = await Promise.all([
        rt.query('documentMoney', { kind: SALES_DOCUMENT_KIND, id: saleId }),
        rt.query('paymentAccounts', { includeInactive: true }),
        rt.query('drawers', { includeInactive: true }),
      ]);
      return {
        entries: document.rows[0]?.entries ?? [],
        accounts: accounts.rows,
        drawers: drawers.rows,
      };
    },
    `saleMoney:${saleId ?? ''}`,
  );
  const [storeName, setStoreName] = useState('');
  useEffect(() => {
    let live = true;
    void printer?.storeName().then((name) => {
      if (live) setStoreName(name);
    });
    return () => {
      live = false;
    };
  }, [printer]);
  const [printing, setPrinting] = useState(false);
  const [printed, setPrinted] = useState(false);
  const { note, say } = useDoneNote();
  const [problem, setProblem] = useState<string | null>(null);

  const read = row.status === 'ready' ? row.data : null;
  const paid = money.status === 'ready' ? money.data : null;
  const sale: ReceiptSale | null =
    read === null || paid === null
      ? null
      : {
          saleNumber: read.saleNumber,
          soldAt: read.soldAt,
          sellerName: read.sellerName,
          customerName: read.customerName,
          lines: read.lines,
          total: read.total,
          discount: read.discount,
          discountReason: read.discountReason,
          bon: read.bon,
          payments: paid.entries
            .filter((entry) => entry.kind === 'payment_received' && entry.voidedAt === null)
            .map((entry) => ({
              method: accountLabel(entry.account ?? '', paid.accounts, paid.drawers),
              amount: entry.amount,
              tendered: entry.tendered,
            })),
        };

  const print = (): void => {
    if (sale === null || printer === null || printing) return;
    setPrinting(true);
    setProblem(null);
    printer
      .print((header) => receiptDocument(sale, header))
      .then(
        (result) => {
          if (result.kind === 'problem') setProblem(result.message);
          else if (result.kind !== 'cancelled') {
            setPrinted(true);
            say(tsales('sales.receipt.printed'));
          }
        },
        () => setProblem(tsales('sales.receipt.failed')),
      )
      .finally(() => setPrinting(false));
  };

  return {
    sale,
    customerId: read?.customerId ?? null,
    canPrint: printer !== null,
    printing,
    printed,
    problem,
    print,
    note,
    say: (message) => say(message),
    message:
      sale === null
        ? null
        : {
            text: receiptMessage(sale, storeName),
            number: whatsAppNumber(read?.customerPhone ?? null),
          },
  };
}
