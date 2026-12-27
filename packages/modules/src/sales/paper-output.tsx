// Giving a customer something on paper or by WhatsApp, the same on the phone and the PC: a receipt
// on this device's receipt printer, a full page on its document printer, or the text to send. Each
// paper of the counter (a sale's struk, the proof of money taken or given back) builds its own
// words; how they go out, and what is said when they do not, is here once.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { PrintDocument, PrintHeader, ReceiptDocument } from '@bolusi/core';

import {
  useDoneNote,
  type DocumentPrinter,
  type PrintResult,
  type ReceiptPrinter,
  type ReceiptStore,
} from '../screen-kit/index.js';
import { tsales } from './i18n.js';

/** Which of this device's printers a print needs: the receipt roll, or the one for full pages. */
export type PrinterKind = 'receipt' | 'document';

/** A full page offered beside the receipt ("Cetak faktur"). */
export interface PageAction {
  readonly key: string;
  readonly label: string;
  /** What it makes: paper from the printer, or a PDF for the customer. */
  readonly kind: 'print' | 'pdf';
  /** False until what it says is read. */
  readonly ready: boolean;
  readonly printing: boolean;
  readonly print: () => void;
}

/** What the print and send buttons draw (screens/ReceiptActions, desktop/ReceiptButtons). */
export interface PaperActions {
  /** This device prints receipts. */
  readonly canPrint: boolean;
  /** What the receipt says is read. */
  readonly ready: boolean;
  readonly printing: boolean;
  /** Printed at least once from here: the action reads "Cetak ulang". */
  readonly printed: boolean;
  readonly print: () => void;
  /** Why the last print did not go out, said for the reader. */
  readonly problem: string | null;
  /** The printer that print needed. */
  readonly problemPrinter: PrinterKind;
  /** What was done ("Struk dicetak."), where no toast can say it; the screen draws it then. */
  readonly note: string | null;
  /** Says a step is done: a toast, or `note`. */
  readonly say: (message: string | null) => void;
  /** The message for the customer, and their WhatsApp number when they are named with one. */
  readonly message: { readonly text: string; readonly number: string | null } | null;
  readonly pages: readonly PageAction[];
}

export interface PaperOutput extends Pick<
  PaperActions,
  'canPrint' | 'printing' | 'printed' | 'problem' | 'problemPrinter' | 'note' | 'say'
> {
  /** The store as its receipts name it, for a message. */
  readonly store: ReceiptStore;
  readonly printReceipt: (
    build: (header: PrintHeader, receiptNote: string | null) => ReceiptDocument,
  ) => void;
  /** The full page being printed, by its key; null when none is. */
  readonly page: string | null;
  readonly printPage: (
    key: string,
    build: (header: PrintHeader) => PrintDocument,
    said: { readonly done: string; readonly failed: string },
  ) => void;
  /** A full page as a PDF, sent from a phone or saved on a PC; null where this device makes none. */
  readonly pdf: {
    readonly goes: DocumentPrinter['pdf']['goes'];
    readonly make: (key: string, build: (header: PrintHeader) => PrintDocument) => void;
  } | null;
}

/**
 * Which papers are at the receipt printer, and which came out, since the app opened: a print that
 * waits for paper is still under way when its sale is closed and opened again.
 */
const receipts = {
  printing: new Set<string>(),
  printed: new Set<string>(),
  listeners: new Set<() => void>(),
  subscribe: (listener: () => void): (() => void) => {
    receipts.listeners.add(listener);
    return () => receipts.listeners.delete(listener);
  },
  changed: (): void => receipts.listeners.forEach((listener) => listener()),
};

/** `id` names the paper (its sale, its payments), the same wherever it is shown. */
export function usePaperOutput(
  id: string,
  printer: ReceiptPrinter | null,
  documents: DocumentPrinter | null,
): PaperOutput {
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
  const printing = useSyncExternalStore(receipts.subscribe, () => receipts.printing.has(id));
  const printed = useSyncExternalStore(receipts.subscribe, () => receipts.printed.has(id));
  const [page, setPage] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [problemPrinter, setProblemPrinter] = useState<PrinterKind>('receipt');
  const { note, say } = useDoneNote();

  const send = (
    kind: PrinterKind,
    print: () => Promise<PrintResult>,
    done: () => void,
    failed: string,
  ): Promise<void> => {
    setProblem(null);
    setProblemPrinter(kind);
    return print().then(
      (result) => {
        if (result.kind === 'problem') setProblem(result.message);
        else if (result.kind === 'done') done();
      },
      () => setProblem(failed),
    );
  };
  const pageOut = (
    key: string,
    out: DocumentPrinter['print'] | undefined,
    build: (header: PrintHeader) => PrintDocument,
    said: { readonly done: string; readonly failed: string },
  ): void => {
    if (out === undefined || page !== null) return;
    setPage(key);
    void send(
      'document',
      () => out(build),
      () => say(said.done),
      said.failed,
    ).finally(() => setPage(null));
  };
  return {
    canPrint: printer !== null,
    store,
    printing,
    printed,
    problem,
    problemPrinter,
    note,
    say,
    page,
    printReceipt: (build) => {
      if (printer === null || receipts.printing.has(id)) return;
      receipts.printing.add(id);
      receipts.changed();
      void send(
        'receipt',
        () => printer.print(build),
        () => {
          receipts.printed.add(id);
          say(tsales('sales.receipt.printed'));
        },
        tsales('sales.receipt.failed'),
      ).finally(() => {
        receipts.printing.delete(id);
        receipts.changed();
      });
    },
    printPage: (key, build, said) => pageOut(key, documents?.print, build, said),
    pdf:
      documents === null
        ? null
        : {
            goes: documents.pdf.goes,
            make: (key, build) =>
              pageOut(key, documents.pdf.make, build, {
                done: tsales('sales.pdf.done'),
                failed: tsales('sales.pdf.failed'),
              }),
          },
  };
}

/** Papers that printed by themselves since the app opened: coming back to one prints no second. */
const printedAlone = new Set<string>();

/**
 * Prints a paper just made without a press, where this device's settings ask for it ("Cetak struk
 * otomatis"): once for its `id`, as soon as it is ready.
 */
export function usePrintsAlone(
  id: string,
  paper: Pick<PaperActions, 'ready' | 'print'>,
  printer: ReceiptPrinter | null,
): void {
  const print = useRef(paper.print);
  print.current = paper.print;
  const start = useCallback(() => {
    if (printedAlone.has(id)) return;
    printedAlone.add(id);
    print.current();
  }, [id]);
  const { ready } = paper;
  useEffect(() => {
    if (!ready || printer === null || printedAlone.has(id)) return;
    let live = true;
    printer.printsAlone().then(
      (on) => {
        if (live && on) start();
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [id, ready, printer, start]);
}
