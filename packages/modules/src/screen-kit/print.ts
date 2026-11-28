// Printing a page from any module the way this device prints: the store's header as its slips
// carry it, this device's paper, and its printer or print dialog. The app builds one from the
// repair printing it already has; a module only says what goes on the page.
import type { PrintDocument, PrintHeader } from '@bolusi/core';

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
