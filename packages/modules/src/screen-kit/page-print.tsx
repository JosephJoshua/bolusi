// "Cetak" for a full page read off a screen (a day's cash, a customer's bill): one print at a time
// on this device's document printer, and what came of it said where the screen says things.
import type { PrintDocument, PrintHeader } from '@bolusi/core';
import { useState } from 'react';

import type { DocumentPrinter } from './print.js';
import { useDoneNote } from './toast.js';

export interface PagePrint {
  readonly printing: boolean;
  /** `read` gets what the page needs and hands back how to draw it. */
  readonly print: (
    read: () => Promise<(header: PrintHeader) => PrintDocument>,
    said: { readonly done: string; readonly failed: string },
  ) => void;
}

/** Null where this device cannot print, and no print action shows. */
export function usePagePrint(printer: DocumentPrinter | null): PagePrint | null {
  const [printing, setPrinting] = useState(false);
  const { say } = useDoneNote();
  if (printer === null) return null;
  const failed = (message: string): void => say(message, undefined, undefined, 'danger');
  return {
    printing,
    print: (read, said) => {
      if (printing) return;
      setPrinting(true);
      say(null);
      void read()
        .then((build) => printer.print(build))
        .then(
          (result) => {
            if (result.kind === 'problem') failed(result.message);
            else if (result.kind === 'done') say(said.done);
          },
          () => failed(said.failed),
        )
        .finally(() => setPrinting(false));
    },
  };
}
