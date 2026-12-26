// This device's receipt printer for the sale screens, from the repair printing the app already
// has: the store's header as slips carry it, the device's roll, and a printer problem said for
// receipts (the receipt printer is picked apart from the slip printer).
import { PRINTER_PROBLEM_KEY } from '../repair/document-printer.js';
import { tn } from '../repair/i18n.js';
import { PrinterProblem, type RepairRuntime } from '../repair/runtime.js';
import { outputReceipt } from '../repair/slip-output.js';
import type { ReceiptPrinter } from '../screen-kit/index.js';
import { tsales } from './i18n.js';

/** Null where this device prints no receipts, and no print action shows. */
export function receiptPrinter(runtime: RepairRuntime): ReceiptPrinter | null {
  const printing = runtime.printing;
  const receipt = printing?.receipt;
  if (printing === undefined || receipt === undefined) return null;
  return {
    async store() {
      const settings = (await runtime.query('printSettings', {})).rows[0];
      return {
        name: settings?.name ?? (await printing.storeName()),
        receiptNote: settings?.receiptNote ?? null,
      };
    },
    async printsAlone() {
      const direct = receipt.printers;
      return (
        direct !== undefined && (await direct.printsAlone()) && (await direct.chosen()) !== null
      );
    },
    async print(build) {
      try {
        return { kind: await outputReceipt(runtime, printing, receipt, build) };
      } catch (error) {
        if (!(error instanceof PrinterProblem)) throw error;
        return {
          kind: 'problem',
          message:
            error.reason === 'noPrinter'
              ? tsales('sales.receipt.noPrinter')
              : tn(PRINTER_PROBLEM_KEY[error.reason]),
        };
      }
    },
  };
}
