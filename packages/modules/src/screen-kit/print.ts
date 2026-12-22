// Printing a page from any module the way this device prints: the store's header as its slips
// carry it, this device's paper, and its printer or print dialog. The app builds one from the
// repair printing it already has; a module only says what goes on the page.
import type { PrintDocument, PrintHeader, ReceiptDocument } from '@bolusi/core';

export type PrintResult =
  | { readonly kind: 'done' }
  | { readonly kind: 'cancelled' }
  /** A dialog that cannot say whether it printed (Android). */
  | { readonly kind: 'unconfirmed' }
  /** The printer is the reason it did not print, said for the reader. */
  | { readonly kind: 'problem'; readonly message: string };

export interface DocumentPrinter {
  print(build: (header: PrintHeader) => PrintDocument): Promise<PrintResult>;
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
  print(
    build: (header: PrintHeader, receiptNote: string | null) => ReceiptDocument,
  ): Promise<PrintResult>;
  /**
   * Opens the cash drawer wired to the receipt printer, where this device's settings say so.
   * Never rejects: a drawer that stays shut is opened with its key, and the sale stands.
   */
  openDrawer(): Promise<void>;
}
