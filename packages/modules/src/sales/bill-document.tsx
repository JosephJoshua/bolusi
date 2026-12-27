// "Tagihan" on paper for a customer with several debts, such as a konter's bon: each with its date,
// when it falls due and what is left of it, the total, and where to transfer it to.
import type { PrintDocument, PrintHeader } from '@bolusi/core';
import { formatMoney } from '@bolusi/i18n';

import type { BankAccount } from '../money/operations.js';
import { usePagePrint, type DocumentPrinter } from '../screen-kit/index.js';
import { paperDate } from '../screen-kit/paper-dates.js';
import { OPENING_BON_DOCUMENT_KIND } from './constants.js';
import { debtLabel, owedTotal, type CustomerDebt } from './customer-owed.js';
import { tsales } from './i18n.js';
import { buyerFields, payToBlocks } from './invoice.js';

/**
 * "Cetak tagihan" on a customer's page, on the phone and the PC. Null where this device cannot
 * print, and for a single debt: a bon has its own nota, and this page adds several up.
 */
export function useBillPrint(
  printer: DocumentPrinter | null,
  customer: { readonly name: string; readonly phone: string | null } | null,
  debts: readonly CustomerDebt[],
  payTo: readonly BankAccount[] | null,
  now: () => number,
): { readonly printing: boolean; readonly print: () => void } | null {
  const paper = usePagePrint(printer);
  if (paper === null || customer === null || payTo === null || debts.length < 2) return null;
  return {
    printing: paper.printing,
    print: () =>
      paper.print(
        () => Promise.resolve((header) => billDocument(customer, debts, payTo, now(), header)),
        { done: tsales('sales.bill.paper.done'), failed: tsales('sales.bill.paper.failed') },
      ),
  };
}

export function billDocument(
  customer: { readonly name: string; readonly phone: string | null },
  debts: readonly CustomerDebt[],
  payTo: readonly BankAccount[],
  now: number,
  header: PrintHeader,
): PrintDocument {
  const dated = debts.some((debt) => debt.dueOn !== null);
  return {
    jobName: tsales('sales.bill.paper.job', { name: customer.name }),
    header,
    title: tsales('sales.bill.paper.title'),
    reference: paperDate(now),
    meta: [],
    blocks: [
      {
        kind: 'fields',
        fields: buyerFields({
          customerName: customer.name,
          customerPhone: customer.phone,
          sellerName: null,
        }),
      },
      {
        kind: 'table',
        columns: [
          { label: tsales('sales.bill.paper.what'), size: 'fill' },
          { label: tsales('sales.bill.paper.since'), size: 'fit' },
          ...(dated ? [{ label: tsales('sales.bill.paper.due'), size: 'fit' } as const] : []),
          { label: tsales('sales.bill.paper.left'), size: 'fit', align: 'end' },
        ],
        sections: [
          {
            title: null,
            rows: debts.map((debt) => [
              debtLabel(debt, false),
              // A bon from before Bolusi was entered long after it began.
              debt.documentKind === OPENING_BON_DOCUMENT_KIND ? '' : paperDate(debt.since),
              ...(dated ? [debt.dueOn === null ? '' : paperDate(debt.dueOn)] : []),
              formatMoney(debt.balance),
            ]),
          },
        ],
      },
      {
        kind: 'amounts',
        rows: [],
        totals: [
          {
            label: tsales('sales.bill.paper.total'),
            amount: formatMoney(owedTotal(debts)),
            strong: true,
          },
        ],
      },
      ...payToBlocks(payTo),
    ],
    aside: [],
    closing: [],
    copies: [],
  };
}
