/**
 * The phone's half of slip printing (the repair screens' `RepairPrinting` port): names read from
 * this device, the paper it last printed on, verified pictures as `data:` URIs, and the page handed
 * to the platform. Node-safe: the print dialog, PDF writer and file reads arrive as a port.
 */
import {
  readMeta,
  STORE_NAME_META_KEY,
  writeMeta,
  zPaperSettings,
  type PaperSettings,
} from '@bolusi/core';
import type { ReceiptOutput, RepairPrinting, SlipOutput } from '@bolusi/modules/repair/screens';
import type { ThumbnailLoader } from '@bolusi/modules/screen-kit';
import type { Kysely } from 'kysely';

import { bluetoothReceipts, type BluetoothPort } from './bluetooth-receipts.js';

/** Device-local: each phone remembers the paper it prints on. */
export const PRINT_PAPER_META_KEY = 'print.paper';

/** A page for the print dialog: the HTML and the paper it is laid out for. */
export interface PrintPage {
  readonly html: string;
  readonly paper: { readonly widthMm: number; readonly heightMm: number };
}

/** A phone's receipts print on a 58 mm roll, the size phone-sized receipt printers take. */
const PHONE_RECEIPT_WIDTH = 58;

/** The native half: expo-print's dialog and PDF writer, the share sheet, and file reads. */
export interface PrintPlatform {
  /** The system print dialog: 'unconfirmed' where it cannot say whether it printed (Android). */
  print(page: PrintPage): Promise<'done' | 'cancelled' | 'unconfirmed'>;
  /** Write the page as a PDF named after the job and open the share sheet, which cannot say whether it was sent. */
  sharePdf(slip: SlipOutput): Promise<'unconfirmed'>;
  readBase64(uri: string): Promise<string>;
  /** The phone's Bluetooth receipt printers; absent where the build has no Bluetooth. */
  readonly bluetooth?: BluetoothPort | undefined;
}

export function createRepairPrinting<DB>(deps: {
  readonly db: Kysely<DB>;
  readonly loadThumbnail: ThumbnailLoader;
  readonly platform: PrintPlatform;
}): RepairPrinting {
  // Through the print dialog, at the roll's width and about the receipt's length.
  const dialog: ReceiptOutput['print'] = (job) =>
    deps.platform.print({
      html: job.html,
      paper: { widthMm: job.widthMm, heightMm: Math.round(job.heightMm) },
    });
  const bluetooth = deps.platform.bluetooth;
  return {
    storeName: async () => (await readMeta(deps.db, STORE_NAME_META_KEY)) ?? '',
    async readPaper(): Promise<PaperSettings | null> {
      const saved = await readMeta(deps.db, PRINT_PAPER_META_KEY);
      if (saved === null) return null;
      try {
        const parsed = zPaperSettings.safeParse(JSON.parse(saved));
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
    writePaper: (paper) => writeMeta(deps.db, PRINT_PAPER_META_KEY, JSON.stringify(paper)),
    output: (slip, how) =>
      how === 'print' ? deps.platform.print(slip) : deps.platform.sharePdf(slip),
    // Straight to the Bluetooth printer picked in Settings; else through the dialog.
    receipt:
      bluetooth === undefined
        ? { width: () => Promise.resolve(PHONE_RECEIPT_WIDTH), print: dialog }
        : bluetoothReceipts({ db: deps.db, port: bluetooth, dialog }),
    async imageDataUri(ref) {
      const state = await deps.loadThumbnail(ref).catch(() => ({ kind: 'unavailable' }) as const);
      if (state.kind !== 'ready') return null;
      const mime = ref.kind === 'signed' ? ref.mime : 'image/jpeg';
      return `data:${mime};base64,${await deps.platform.readBase64(state.uri)}`;
    },
  };
}
