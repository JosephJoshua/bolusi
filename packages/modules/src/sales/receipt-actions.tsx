// A saved sale's receipt, the same on the phone and the PC: read the sale as it was recorded and
// its payments, then print it on this device's receipt printer or send it to the customer. Only
// opening WhatsApp (or copying the text) is the screen's own.
import { SYSTEM_ACCOUNT } from '../money/constants.js';
import { useMoneyQuery } from '../money/runtime.js';
import { accountLabel } from '../money/kas.js';
import type { DocumentPrinter, ReceiptPrinter } from '../screen-kit/index.js';
import { whatsAppNumber } from '../shared/whatsapp.js';
import { SALES_DOCUMENT_KIND } from './constants.js';
import { tsales } from './i18n.js';
import { payableTo } from '../money/bank-account.js';
import { deliveryNoteDocument } from './delivery-note.js';
import { invoiceDocument, type InvoiceSale } from './invoice.js';
import { usePaperOutput, type PageAction, type PaperActions } from './paper-output.js';
import type { SaleRow } from './queries.js';
import {
  receiptDocument,
  receiptMessage,
  saleOwing,
  splitSalePayments,
  type ReceiptSale,
  type SaleSince,
} from './receipt.js';
import { useSalesQuery } from './runtime.js';

export interface SaleReceipt extends PaperActions {
  /** Null until the sale and its payments are read. Its payments are the ones made at the sale. */
  readonly sale: ReceiptSale | null;
  /** What was paid off its bon since, oldest first. */
  readonly bonPaid: SaleSince['bonPaid'];
  /** What an owner took off its bill since ("Kurangi tagihan"); 0 when nothing. */
  readonly reducedAmount: number;
  /** Cash or money given back on it since (a return, a cancel), oldest first. */
  readonly refunds: SaleSince['refunds'];
  /**
   * What is still owed on it now, whether it was left on bon or a payment of it was cancelled
   * since.
   */
  readonly bonLeft: number;
  /** Sold on bon and paid off since; false while its money is not read, or may not be. */
  readonly settled: boolean;
  /** The row for `bonLeft` under its payments; null when its "Bon" row already says the same. */
  readonly leftLabel: string | null;
  /** When what is still owed falls due ("Jatuh tempo"); null when nothing is owed or unread. */
  readonly bonDueAt: number | null;
  /** Who bought, for their page; null for an anonymous sale or until it is read. */
  readonly customerId: string | null;
  /** Someone else served the customer and the sale counts for them; null when the cashier did. */
  readonly served: {
    readonly byName: string | null;
    /** What the cashier took off the order they sent. */
    readonly takenOff: readonly { readonly name: string; readonly qty: number }[];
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
  const paper = usePaperOutput(`sale:${saleId ?? ''}`, printer, documents);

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
          read.customerId === null ? null : read.bonDays,
        );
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
  const reducedAmount =
    read === null ? 0 : Math.max(0, read.total - read.returnedAmount - read.left);
  const cancelledAt = read?.cancelled?.at ?? null;
  const since: SaleSince | null =
    read === null ||
    (cancelledAt === null &&
      read.returnedAmount + reducedAmount + refunds.length + bonPaid.length === 0)
      ? null
      : {
          cancelledAt,
          returnedAmount: read.returnedAmount,
          // A cancel takes the whole bill off, which "Dibatalkan" says.
          reducedAmount: cancelledAt === null ? reducedAmount : 0,
          bonPaid,
          refunds,
          left: owing?.left ?? 0,
        };
  const sale: ReceiptSale | null =
    read === null || paid === null || owing === null
      ? null
      : {
          saleNumber: read.saleNumber,
          soldAt: read.soldAt,
          // The slip's "Kasir" took the money, whoever the sale counts for.
          sellerName: read.cashierName ?? read.sellerName,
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
          since,
          toGiveBack: owing.toGiveBack,
        };
  const invoiceSale: InvoiceSale | null =
    read === null || read.customerName === null || sale === null || owing === null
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
          reducedAmount,
          owed: owing.left,
          toGiveBack: owing.toGiveBack,
          dueAt: owing.leftDueAt,
          payTo: payableTo(paid?.accounts ?? []),
        };
  // Full pages go to a named buyer, for a sale that still stands.
  const carried = (invoiceSale?.lines ?? [])
    .filter((line) => !line.service)
    .map((line) => ({ name: line.name, qty: line.qty - line.returned }))
    .filter((line) => line.qty > 0);
  const pages: readonly PageAction[] =
    documents === null || read === null || read.customerId === null || read.cancelled !== null
      ? []
      : [
          {
            key: 'invoice',
            label: tsales('sales.invoice.print'),
            kind: 'print',
            ready: invoiceSale !== null,
            printing: paper.page === 'invoice',
            print: () => {
              if (invoiceSale === null) return;
              paper.printPage('invoice', (header) => invoiceDocument(invoiceSale, header), {
                done: tsales('sales.invoice.printed'),
                failed: tsales('sales.invoice.failed'),
              });
            },
          },
          ...(paper.pdf === null
            ? []
            : [
                {
                  key: 'invoicePdf',
                  label: tsales(`sales.pdf.invoice.${paper.pdf.goes}`),
                  kind: 'pdf' as const,
                  ready: invoiceSale !== null,
                  printing: paper.page === 'invoicePdf',
                  print: () => {
                    if (invoiceSale === null) return;
                    paper.pdf?.make('invoicePdf', (header) => invoiceDocument(invoiceSale, header));
                  },
                },
              ]),
          ...(invoiceSale !== null && carried.length === 0
            ? []
            : [
                {
                  key: 'delivery',
                  label: tsales('sales.delivery.print'),
                  kind: 'print' as const,
                  ready: invoiceSale !== null,
                  printing: paper.page === 'delivery',
                  print: () => {
                    if (invoiceSale === null) return;
                    paper.printPage(
                      'delivery',
                      (header) => deliveryNoteDocument({ ...invoiceSale, lines: carried }, header),
                      {
                        done: tsales('sales.delivery.printed'),
                        failed: tsales('sales.delivery.failed'),
                      },
                    );
                  },
                },
              ]),
        ];

  const bonLeft = owing?.left ?? 0;
  return {
    sale,
    bonPaid,
    reducedAmount: since?.reducedAmount ?? 0,
    refunds,
    bonDueAt: owing?.leftDueAt ?? null,
    bonLeft,
    settled: paid !== null && sale !== null && sale.bon !== 0 && bonLeft <= 0,
    leftLabel:
      sale === null || bonLeft === 0 || bonLeft === sale.bon
        ? null
        : tsales(sale.bon === 0 ? 'sales.receipt.unpaid' : 'sales.history.detail.bonLeft'),
    customerId: read?.customerId ?? null,
    served:
      read === null || read.cashierName === null
        ? null
        : { byName: read.sellerName, takenOff: read.order?.takenOff ?? [] },
    canPrint: paper.canPrint,
    ready: sale !== null,
    printing: paper.printing,
    printed: paper.printed,
    problem: paper.problem,
    problemPrinter: paper.problemPrinter,
    note: paper.note,
    say: paper.say,
    print: () => {
      if (sale === null) return;
      paper.printReceipt((header, receiptNote) => receiptDocument(sale, header, receiptNote));
    },
    message:
      sale === null
        ? null
        : {
            text: receiptMessage(sale, paper.store.name, paper.store.receiptNote),
            number: whatsAppNumber(read?.customerPhone ?? null),
          },
    pages,
  };
}
