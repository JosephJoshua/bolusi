// The proof of money just taken or given back, read from Kas once it is recorded, with the same
// print and send actions as a sale's receipt. The phone's step and the PC's dialog only draw it.
import { keepCodeWhole } from '@bolusi/i18n';

import { accountLabel } from '../money/kas.js';
import type { MoneyDone } from '../money/receive-debt.js';
import { useMoneyQuery } from '../money/runtime.js';
import type { ReceiptPrinter } from '../screen-kit/index.js';
import { whatsAppNumber } from '../shared/whatsapp.js';
import { debtLabel } from './customer-owed.js';
import type { DownPaymentFor } from './customer-deposit.js';
import { useCustomer } from './customer-page.js';
import { usePaperOutput, type PaperActions } from './paper-output.js';
import { tsales } from './i18n.js';
import { proofMessage, proofReceipt, type MoneyProof, type ProofKind } from './proof.js';

export interface ProofPaper extends PaperActions {
  /** Null until it is read back. */
  readonly proof: MoneyProof | null;
}

export function useProofPaper(
  kind: ProofKind,
  done: MoneyDone,
  customerId: string,
  printer: ReceiptPrinter | null,
  quote: DownPaymentFor | null = null,
): ProofPaper {
  const read = useCustomer(customerId);
  const customer = read.status === 'ready' ? read.data : null;
  const proofId = `proof:${done.entryIds.join()}:${done.qr.map((qr) => qr.id).join()}`;
  const query = useMoneyQuery(
    async (rt): Promise<Omit<MoneyProof, 'customerName' | 'left'> & { readonly owed: number }> => {
      const [accounts, drawers, ...money] = await Promise.all([
        rt.query('paymentAccounts', { includeInactive: true }),
        rt.query('drawers', { includeInactive: true }),
        ...done.documents.map((document) =>
          rt.query('documentMoney', { kind: document.kind, id: document.id }),
        ),
      ]);
      const ids = new Set([...done.entryIds, ...done.qr.map((charge) => charge.id)]);
      const documents = money.map(({ rows }, at) => {
        const entries = (rows[0]?.entries ?? []).filter((entry) => ids.has(entry.id));
        // Paid by QR and not in this device's Kas yet: it is one document's, and counted here.
        const onTheirWay =
          at === 0 ? done.qr.filter((qr) => !entries.some((entry) => entry.id === qr.id)) : [];
        const sum = (rows: readonly { readonly amount: number }[]): number =>
          rows.reduce((total, row) => total + row.amount, 0);
        return {
          entries,
          onTheirWay,
          amount: sum(entries) + sum(onTheirWay),
          balance: (rows[0]?.balance ?? 0) - sum(onTheirWay),
        };
      });
      const methods = new Map<string, number>();
      for (const { entries, onTheirWay } of documents) {
        for (const entry of entries) {
          const method = accountLabel(entry.account ?? '', accounts.rows, drawers.rows);
          methods.set(method, (methods.get(method) ?? 0) + entry.amount);
        }
        for (const qr of onTheirWay) {
          methods.set(qr.method, (methods.get(qr.method) ?? 0) + qr.amount);
        }
      }
      const last = documents.flatMap((one) => one.entries).at(-1);
      return {
        kind,
        at: last?.createdAt ?? done.at,
        byName: last?.createdByName ?? null,
        debts:
          kind === 'debtPaid'
            ? done.documents.flatMap((document, at) =>
                documents[at]!.amount === 0
                  ? []
                  : [
                      {
                        label: debtLabel(
                          { documentKind: document.kind, documentLabel: document.label },
                          false,
                        ),
                        amount: documents[at]!.amount,
                      },
                    ],
              )
            : [],
        payments: [...methods].map(([method, amount]) => ({ method, amount })),
        amount: documents.reduce((sum, one) => sum + one.amount, 0),
        owed: documents.reduce((sum, one) => sum + Math.max(0, one.balance), 0),
      };
    },
    proofId,
  );
  const paper = usePaperOutput(proofId, printer, null);
  const proof: MoneyProof | null =
    query.status === 'ready' && customer !== null
      ? {
          ...query.data,
          customerName: customer.name,
          ...(quote === null
            ? {}
            : {
                debts: [
                  {
                    label: tsales('sales.quote.jobName', {
                      number: keepCodeWhole(quote.quoteNumber),
                    }),
                    amount: query.data.amount,
                  },
                ],
              }),
          // Their Titipan under every record joined as them, as their page says it.
          left:
            quote !== null
              ? quote.open - query.data.amount
              : kind === 'debtPaid'
                ? query.data.owed
                : customer.deposit,
        }
      : null;
  return {
    ...paper,
    proof,
    ready: proof !== null,
    print: () => {
      if (proof === null) return;
      paper.printReceipt((header) => proofReceipt(proof, header));
    },
    message:
      proof === null
        ? null
        : {
            text: proofMessage(proof, paper.store.name),
            number: whatsAppNumber(customer?.phone ?? null),
          },
    pages: [],
  };
}
