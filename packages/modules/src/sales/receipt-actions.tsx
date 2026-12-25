// A saved sale's receipt, the same on the phone and the PC: read the sale as it was recorded and
// its payments, then print it on this device's receipt printer or send it to the customer. Only
// opening WhatsApp (or copying the text) is the screen's own.
import { useEffect, useState } from 'react';

import { SYSTEM_ACCOUNT } from '../money/constants.js';
import { useMoneyQuery } from '../money/runtime.js';
import { accountLabel } from '../money/kas.js';
import {
  useDoneNote,
  type DocumentPrinter,
  type ReceiptPrinter,
  type ReceiptStore,
} from '../screen-kit/index.js';
import { whatsAppNumber } from '../shared/whatsapp.js';
import { SALES_DOCUMENT_KIND } from './constants.js';
import { tsales } from './i18n.js';
import { invoiceDocument, type InvoiceSale } from './invoice.js';
import type { SaleRow } from './queries.js';
import {
  receiptDocument,
  receiptMessage,
  saleOwing,
  splitSalePayments,
  type ReceiptSale,
} from './receipt.js';
import { useSalesQuery } from './runtime.js';

/** A bon payment taken after the sale, from the customer's page or Kas. */
export interface BonPayment {
  readonly at: number;
  readonly method: string;
  readonly amount: number;
}

/** Which of this device's printers a print needs: the receipt roll, or the one for full pages. */
export type PrinterKind = 'receipt' | 'document';

export interface SaleReceipt {
  /** Null until the sale and its payments are read. Its payments are the ones made at the sale. */
  readonly sale: ReceiptSale | null;
  /** What was paid off its bon since, oldest first. */
  readonly bonPaid: readonly BonPayment[];
  /** Cash or money given back on it since (a return, a cancel), oldest first. */
  readonly refunds: readonly (BonPayment & {
    /** Not money out: the worth of goods brought back, paying what replaced them. */
    readonly moved: boolean;
  })[];
  /**
   * What is still owed on it now, whether it was left on bon or a payment of it was cancelled
   * since.
   */
  readonly bonLeft: number;
  /** The row for `bonLeft` under its payments; null when its "Bon" row already says the same. */
  readonly leftLabel: string | null;
  /** When what is still owed falls due ("Jatuh tempo"); null when nothing is owed or unread. */
  readonly bonDueAt: number | null;
  /** Who bought, for their page; null for an anonymous sale or until it is read. */
  readonly customerId: string | null;
  /** This device prints receipts. */
  readonly canPrint: boolean;
  readonly printing: boolean;
  /** Printed at least once from here: the action reads "Cetak ulang". */
  readonly printed: boolean;
  /** Why the last print did not go out, said for the reader. */
  readonly problem: string | null;
  /** The printer that print needed. */
  readonly problemPrinter: PrinterKind;
  readonly print: () => void;
  /** What was done ("Struk dicetak."), where no toast can say it; the screen draws it then. */
  readonly note: string | null;
  /** Says a step is done: a toast, or `note`. */
  readonly say: (message: string | null) => void;
  /** The message for the customer, and their WhatsApp number when the sale names one. */
  readonly message: { readonly text: string; readonly number: string | null } | null;
  /**
   * "Cetak faktur" on the store's document printer, for a sale to a named buyer that still
   * stands; null where there is no such printer or no such sale.
   */
  readonly invoice: {
    /** Null until the sale, its payments and the buyer's bon days are read. */
    readonly sale: InvoiceSale | null;
    readonly printing: boolean;
    readonly print: () => void;
  } | null;
}

export function useSaleReceipt(
  saleId: string | null,
  printer: ReceiptPrinter | null,
  documents: DocumentPrinter | null = null,
): SaleReceipt {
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
        balance: document.rows[0]?.balance ?? 0,
        accounts: accounts.rows,
        drawers: drawers.rows,
      };
    },
    `saleMoney:${saleId ?? ''}`,
  );
  // The buyer's bon days, for when what is still owed falls due.
  const customerId = row.status === 'ready' ? (row.data?.customerId ?? null) : null;
  const terms = useSalesQuery(
    async (rt) =>
      customerId === null
        ? null
        : ((await rt.query('customerTerms', { customerIds: [customerId] })).rows[0] ?? null),
    `saleTerms:${customerId ?? ''}`,
  );
  const [store, setStore] = useState<ReceiptStore>({ name: '', receiptNote: null });
  useEffect(() => {
    let live = true;
    void printer?.store().then((read) => {
      if (live) setStore(read);
    });
    return () => {
      live = false;
    };
  }, [printer]);
  const [printing, setPrinting] = useState(false);
  const [printed, setPrinted] = useState(false);
  const [invoicing, setInvoicing] = useState(false);
  const { note, say } = useDoneNote();
  const [problem, setProblem] = useState<string | null>(null);
  const [problemPrinter, setProblemPrinter] = useState<PrinterKind>('receipt');

  const read = row.status === 'ready' ? row.data : null;
  const paid = money.status === 'ready' ? money.data : null;
  const { atSale, later } = splitSalePayments(paid?.entries ?? [], read?.settledAt ?? null);
  const methodOf = (account: string | null): string =>
    paid === null ? '' : accountLabel(account ?? '', paid.accounts, paid.drawers);
  const fromDeposit = atSale.some((entry) => entry.account === SYSTEM_ACCOUNT.customerDeposits);
  const payments = atSale.map((entry) => ({
    method: methodOf(entry.account),
    amount: entry.amount,
    tendered: entry.tendered,
  }));
  const owing =
    read === null
      ? null
      : saleOwing(
          read,
          payments,
          paid?.balance ?? 0,
          terms.status === 'ready' ? (terms.data?.bonDays ?? null) : null,
        );
  const sale: ReceiptSale | null =
    read === null ||
    paid === null ||
    owing === null ||
    (read.bon + owing.unpaid > 0 && terms.status === 'loading')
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
          rounding: read.rounding,
          pakets: read.pakets,
          bon: read.bon,
          unpaid: owing.unpaid,
          dueAt: owing.dueAt,
          payments,
          depositLeft: fromDeposit ? read.depositAfter : null,
        };
  const refunds = (paid?.entries ?? [])
    .filter((entry) => entry.kind === 'refund_paid' && entry.voidedAt === null)
    .map((entry) => ({
      at: entry.createdAt,
      method: methodOf(entry.account),
      amount: entry.amount,
      moved: entry.account === SYSTEM_ACCOUNT.exchangedSale,
    }))
    .sort((a, b) => a.at - b.at);
  const bonPaid = later.map((entry) => ({
    at: entry.createdAt,
    method: methodOf(entry.account),
    amount: entry.amount,
  }));

  const print = (): void => {
    if (sale === null || printer === null || printing) return;
    setPrinting(true);
    setProblem(null);
    setProblemPrinter('receipt');
    printer
      .print((header, receiptNote) => receiptDocument(sale, header, receiptNote))
      .then(
        (result) => {
          if (result.kind === 'problem') setProblem(result.message);
          else if (result.kind === 'done') {
            setPrinted(true);
            say(tsales('sales.receipt.printed'));
          }
        },
        () => setProblem(tsales('sales.receipt.failed')),
      )
      .finally(() => setPrinting(false));
  };

  const invoiceSale: InvoiceSale | null =
    read === null ||
    read.customerName === null ||
    sale === null ||
    owing === null ||
    terms.status !== 'ready' ||
    terms.data === null
      ? null
      : {
          saleNumber: read.saleNumber,
          soldAt: read.soldAt,
          sellerName: read.sellerName,
          customerName: read.customerName,
          customerPhone: read.customerPhone,
          lines: read.lines,
          total: read.total,
          discount: read.discount,
          rounding: read.rounding,
          pakets: read.pakets,
          returnedAmount: read.returnedAmount,
          reducedAmount: Math.max(0, read.total - read.returnedAmount - read.left),
          owed: owing.left,
          dueAt: owing.leftDueAt,
        };
  const printInvoice = (): void => {
    if (invoiceSale === null || documents === null || invoicing) return;
    setInvoicing(true);
    setProblem(null);
    setProblemPrinter('document');
    documents
      .print((header) => invoiceDocument(invoiceSale, header))
      .then(
        (result) => {
          if (result.kind === 'problem') setProblem(result.message);
          else if (result.kind === 'done') say(tsales('sales.invoice.printed'));
        },
        () => setProblem(tsales('sales.invoice.failed')),
      )
      .finally(() => setInvoicing(false));
  };

  const bonLeft = owing?.left ?? 0;
  return {
    sale,
    bonPaid,
    refunds,
    bonDueAt: owing?.leftDueAt ?? null,
    bonLeft,
    leftLabel:
      sale === null || bonLeft === 0 || bonLeft === sale.bon
        ? null
        : tsales(sale.bon === 0 ? 'sales.receipt.unpaid' : 'sales.history.detail.bonLeft'),
    customerId: read?.customerId ?? null,
    canPrint: printer !== null,
    printing,
    printed,
    problem,
    problemPrinter,
    print,
    note,
    say: (message) => say(message),
    message:
      sale === null
        ? null
        : {
            text: receiptMessage(sale, store.name, store.receiptNote),
            number: whatsAppNumber(read?.customerPhone ?? null),
          },
    invoice:
      documents === null || read === null || read.customerId === null || read.cancelled !== null
        ? null
        : { sale: invoiceSale, printing: invoicing, print: printInvoice },
  };
}
