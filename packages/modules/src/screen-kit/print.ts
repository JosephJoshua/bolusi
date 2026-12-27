// Printing a page from any module the way this device prints: the store's header as its slips
// carry it, this device's paper, and its printer or print dialog. The app builds one from the
// repair printing it already has; a module only says what goes on the page.
import type { PrintDocument, PrintHeader, ReceiptDocument } from '@bolusi/core';

export type PrintResult =
  | { readonly kind: 'done' }
  | { readonly kind: 'cancelled' }
  /** A dialog that cannot say whether it printed (Android). */
  | { readonly kind: 'unconfirmed' }
  /**
   * The printer is the reason it did not print, said for the reader. `waits`: it stands in the
   * printer's queue and comes out by itself later.
   */
  | { readonly kind: 'problem'; readonly message: string; readonly waits?: boolean };

export interface DocumentPrinter {
  print(build: (header: PrintHeader) => PrintDocument): Promise<PrintResult>;
  /**
   * The page as an A4 PDF for the customer: a phone opens its share sheet, where WhatsApp is; a PC
   * keeps the file in Unduhan, to attach by hand (a browser through its print dialog).
   */
  readonly pdf: {
    readonly goes: 'shared' | 'saved';
    make(build: (header: PrintHeader) => PrintDocument): Promise<PrintResult>;
  };
}

/**
 * This device's receipt printer: a thermal roll on the PC's receipt printer, or the phone's print
 * dialog. The receipt is laid out for the roll the device has.
 */
export interface ReceiptStore {
  readonly name: string;
  /** The store's own closing text; null prints the app's thanks. */
  readonly receiptNote: string | null;
}

export interface ReceiptPrinter {
  /** The store as its receipts name it and their closing text, for a message that goes with one. */
  store(): Promise<ReceiptStore>;
  /** "Cetak struk otomatis": a sale's receipt goes to the picked printer once it is saved. */
  printsAlone(): Promise<boolean>;
  print(
    build: (header: PrintHeader, receiptNote: string | null) => ReceiptDocument,
  ): Promise<PrintResult>;
}
