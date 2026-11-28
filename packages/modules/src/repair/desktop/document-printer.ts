// The counter PC's printer for other modules' pages (a stock count sheet): the store's header,
// this PC's paper and printer, and a printer problem said as the repair screens say it.
import type { DocumentPrinter } from '../../screen-kit/index.js';
import { tn, type RepairKey } from '../i18n.js';
import { DESK_PAPERS } from '../paper.js';
import { PrinterProblem, type PrinterProblemReason, type RepairRuntime } from '../runtime.js';
import { outputDocument } from '../slip-output.js';

export const PRINTER_PROBLEM_KEY: Readonly<Record<PrinterProblemReason, RepairKey>> = {
  noPrinter: 'repair.print.problem.noPrinter',
  printerMissing: 'repair.print.problem.printerMissing',
  failed: 'repair.print.problem.failed',
  stuck: 'repair.print.problem.stuck',
};

/** Null where this build cannot print, and no print action shows. */
export function deskDocumentPrinter(runtime: RepairRuntime): DocumentPrinter | null {
  const printing = runtime.printing;
  if (printing === undefined) return null;
  return {
    async print(build) {
      try {
        return { kind: await outputDocument(runtime, printing, DESK_PAPERS, build) };
      } catch (error) {
        if (!(error instanceof PrinterProblem)) throw error;
        return { kind: 'problem', message: tn(PRINTER_PROBLEM_KEY[error.reason]) };
      }
    },
  };
}
