// The device's printer for other modules' pages (a stock count sheet), on the phone and the PC: the
// store's header, this device's paper and printer, and a printer problem said as the repair screens
// say it.
import type { DocumentPrinter } from '../screen-kit/index.js';
import { tn, type RepairKey } from './i18n.js';
import { deskPapers, PHONE_PAPERS, type PaperChoice } from './paper.js';
import { PrinterProblem, type PrinterProblemReason, type RepairRuntime } from './runtime.js';
import { outputDocument } from './slip-output.js';

export const PRINTER_PROBLEM_KEY: Readonly<Record<PrinterProblemReason, RepairKey>> = {
  noPrinter: 'repair.print.problem.noPrinter',
  printerMissing: 'repair.print.problem.printerMissing',
  failed: 'repair.print.problem.failed',
  waiting: 'repair.print.problem.waiting',
  stuck: 'repair.print.problem.stuck',
  bluetoothOff: 'repair.print.problem.bluetoothOff',
  locationOff: 'repair.print.problem.locationOff',
};

/** The counter PC's: its dot-matrix and office papers, or a browser's office paper. Null where this build cannot print. */
export function deskDocumentPrinter(runtime: RepairRuntime): DocumentPrinter | null {
  return documentPrinter(runtime, deskPapers(runtime.printing), 'saved');
}

/** The phone's, through the system's print dialog or its browser's. Null where this build cannot print. */
export function phoneDocumentPrinter(runtime: RepairRuntime): DocumentPrinter | null {
  const saved = runtime.printing?.throughBrowser === true;
  return documentPrinter(runtime, PHONE_PAPERS, saved ? 'saved' : 'shared');
}

/** Null where this build cannot print, and no print action shows. */
function documentPrinter(
  runtime: RepairRuntime,
  papers: readonly PaperChoice[],
  pdfGoes: DocumentPrinter['pdf']['goes'],
): DocumentPrinter | null {
  const printing = runtime.printing;
  if (printing === undefined) return null;
  const output = async (
    build: Parameters<DocumentPrinter['print']>[0],
    how: 'print' | 'share',
  ): ReturnType<DocumentPrinter['print']> => {
    try {
      return { kind: await outputDocument(runtime, printing, papers, build, how) };
    } catch (error) {
      if (!(error instanceof PrinterProblem)) throw error;
      return {
        kind: 'problem',
        message: tn(PRINTER_PROBLEM_KEY[error.reason]),
        waits: error.reason === 'waiting',
      };
    }
  };
  return {
    print: (build) => output(build, 'print'),
    pdf: { goes: pdfGoes, make: (build) => output(build, 'share') },
  };
}
