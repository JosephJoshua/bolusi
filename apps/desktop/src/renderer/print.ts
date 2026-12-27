// Printing on the counter PC. Slips go to the printer picked in Settings without a dialog: a
// dot-matrix form as raw ESC/P text, plain paper as the HTML page. The printer and paper are this
// PC's own settings, kept by the main process. Run outside Electron (the dev server in a browser),
// there is no bridge, so the page goes to the browser's print dialog and the screen asks whether
// it printed.
import { renderEscp, zPaperSettings, type PaperSettings } from '@bolusi/core';
import {
  PrinterProblem,
  saveAsDownload,
  type DecodedImage,
  type RepairPrinting,
  type SlipOutput,
} from '@bolusi/modules/repair/desktop';

import type { LabelPrinter } from '@bolusi/modules/inventory/desktop';

import type { PrintersBridge } from '../main/bridge.js';

/** The main process's printing calls, when the page runs inside the desktop app. */
export function printersBridge(): PrintersBridge | undefined {
  return (window as { bolusi?: { printers?: PrintersBridge } }).bolusi?.printers;
}

/** Prints one HTML page through the system dialog; resolves once the dialog is up or done. */
export function printHtml(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;';
    frame.srcdoc = html;
    frame.onload = () => {
      const view = frame.contentWindow;
      if (view === null) {
        frame.remove();
        reject(new Error('print frame did not load'));
        return;
      }
      // The page must outlive the dialog, whether print() blocks until it closes or returns early.
      view.addEventListener('afterprint', () => frame.remove(), { once: true });
      try {
        view.print();
        resolve();
      } catch (error) {
        frame.remove();
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    };
    document.body.append(frame);
  });
}

/**
 * Where barcode labels print: inside the desktop app, the PC's label printer; in a browser (the web
 * app), A4 sheets of the same labels through the print dialog.
 */
export function labelPrinting(
  printers: PrintersBridge | undefined = printersBridge(),
): LabelPrinter {
  if (printers === undefined) {
    return { kind: 'sheet', print: (html) => printHtml(html).then(() => 'opened' as const) };
  }
  return {
    kind: 'roll',
    list: async () =>
      (await printers.list()).map((printer) => ({
        name: printer.name,
        label: printer.displayName,
      })),
    chosen: async () => (await printers.settings()).labelPrinter,
    choose: (name) => printers.chooseLabel(name),
    print: (tspl, jobName) => printers.printLabels(new TextEncoder().encode(tspl), jobName),
  };
}

// A logo bigger than this is scaled down before it is read: the slip needs a couple of inches.
const DECODE_MAX_PX = 1024;

/** The pixels of a `data:` URI picture, through a canvas; null when it does not decode. */
export async function decodeImage(dataUri: string): Promise<DecodedImage | null> {
  try {
    const image = new Image();
    image.src = dataUri;
    await image.decode();
    const scale = Math.min(1, DECODE_MAX_PX / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context === null) return null;
    context.drawImage(image, 0, 0, width, height);
    return { rgba: context.getImageData(0, 0, width, height).data, width, height };
  } catch {
    return null;
  }
}

async function sendToPrinter(printers: PrintersBridge, slip: SlipOutput): Promise<'done'> {
  const result = slip.paper.continuous
    ? await printers.printRaw(renderEscp(slip.document, slip.paper), slip.jobName)
    : await printers.printPage(slip.html, slip.paper);
  if (!result.ok) throw new PrinterProblem(result.problem);
  return 'done';
}

/** The page as a PDF in the person's Unduhan, named after the job, to attach where they write. */
async function savePdf(printers: PrintersBridge, slip: SlipOutput): Promise<'done'> {
  const bytes = await printers.pagePdf(slip.html, slip.paper);
  // Characters Windows refuses in a file's name.
  const name = `${slip.jobName.replace(/[\\/:*?"<>|]/g, '-')}.pdf`;
  await saveAsDownload({ name, mime: 'application/pdf', bytes });
  return 'done';
}

/** The demo's printing, with the PC's store name, and its printers when the app has them. */
export function desktopPrinting(
  base: RepairPrinting,
  storeName: string,
  printers: PrintersBridge | undefined = printersBridge(),
): RepairPrinting {
  const named = { ...base, storeName: () => Promise.resolve(storeName) };
  if (printers === undefined) {
    return {
      ...named,
      throughBrowser: true,
      output: async (slip) => {
        await printHtml(slip.html);
        return 'unconfirmed';
      },
      receipt: {
        width: () => Promise.resolve(80),
        print: async (job) => {
          await printHtml(job.html);
          return 'unconfirmed';
        },
      },
    };
  }
  return {
    ...named,
    readPaper: async (): Promise<PaperSettings | null> => {
      const parsed = zPaperSettings.safeParse((await printers.settings()).paper);
      return parsed.success ? parsed.data : null;
    },
    writePaper: (paper) => printers.setPaper(paper),
    output: (slip, how) =>
      how === 'share' ? savePdf(printers, slip) : sendToPrinter(printers, slip),
    printers: {
      list: async () =>
        (await printers.list()).map((printer) => ({
          name: printer.name,
          label: printer.displayName,
        })),
      chosen: async () => (await printers.settings()).printer,
      choose: (name) => printers.choose(name),
    },
    decodeImage,
    receipt: {
      width: async () => (await printers.settings()).receiptWidth,
      print: async (job) => {
        const result = await printers.printReceipt(job.bytes, job.jobName);
        if (!result.ok) throw new PrinterProblem(result.problem);
        return 'done';
      },
      printers: {
        chosen: async () => (await printers.settings()).receiptPrinter,
        choose: (name) => printers.chooseReceipt(name),
        setWidth: (width) => printers.setReceiptWidth(width),
        opensDrawer: async () => (await printers.settings()).opensDrawer,
        setOpensDrawer: (on) => printers.setOpensDrawer(on),
        printsAlone: async () => (await printers.settings()).receiptPrintsAlone,
        setPrintsAlone: (on) => printers.setReceiptPrintsAlone(on),
        pulseDrawer: async (bytes, jobName) => {
          const result = await printers.pulseDrawer(bytes, jobName);
          if (!result.ok) throw new PrinterProblem(result.problem);
        },
      },
    },
  };
}
