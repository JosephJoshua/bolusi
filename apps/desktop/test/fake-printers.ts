// This PC's printers and updates as the page sees them, standing in for the main process.
import { vi } from 'vitest';

import type {
  PrintResult,
  PrintersBridge,
  UpdatesBridge,
  UpdateState,
} from '../src/main/bridge.js';

export interface FakePrinters extends PrintersBridge {
  readonly printRaw: ReturnType<typeof vi.fn<PrintersBridge['printRaw']>>;
  readonly printPage: ReturnType<typeof vi.fn<PrintersBridge['printPage']>>;
  readonly pagePdf: ReturnType<typeof vi.fn<PrintersBridge['pagePdf']>>;
  readonly printLabels: ReturnType<typeof vi.fn<PrintersBridge['printLabels']>>;
  readonly printReceipt: ReturnType<typeof vi.fn<PrintersBridge['printReceipt']>>;
  readonly pulseDrawer: ReturnType<typeof vi.fn<PrintersBridge['pulseDrawer']>>;
}

export function fakePrinters(
  options: { chosen?: string | null; result?: PrintResult; installed?: string[] } = {},
): FakePrinters {
  let printer = options.chosen ?? null;
  let paper: unknown = null;
  let labelPrinter: string | null = null;
  let receiptPrinter: string | null = null;
  let receiptWidth: 58 | 80 = 80;
  let opensDrawer = false;
  let receiptPrintsAlone = false;
  const result = options.result ?? { ok: true };
  const installed = options.installed ?? ['EPSON LX-310', 'Microsoft Print to PDF'];
  return {
    list: () => Promise.resolve(installed.map((name) => ({ name, displayName: name }))),
    settings: () =>
      Promise.resolve({
        printer,
        paper,
        labelPrinter,
        receiptPrinter,
        receiptWidth,
        opensDrawer,
        receiptPrintsAlone,
      }),
    choose: (name) => {
      printer = name;
      return Promise.resolve();
    },
    setPaper: (next) => {
      paper = next;
      return Promise.resolve();
    },
    printRaw: vi.fn<PrintersBridge['printRaw']>(() => Promise.resolve(result)),
    printPage: vi.fn<PrintersBridge['printPage']>(() => Promise.resolve(result)),
    pagePdf: vi.fn<PrintersBridge['pagePdf']>(() =>
      Promise.resolve(new Uint8Array([37, 80, 68, 70])),
    ),
    chooseLabel: (name) => {
      labelPrinter = name;
      return Promise.resolve();
    },
    printLabels: vi.fn<PrintersBridge['printLabels']>(() => Promise.resolve(result)),
    chooseReceipt: (name) => {
      receiptPrinter = name;
      return Promise.resolve();
    },
    setReceiptWidth: (width) => {
      receiptWidth = width;
      return Promise.resolve();
    },
    setOpensDrawer: (on) => {
      opensDrawer = on;
      return Promise.resolve();
    },
    setReceiptPrintsAlone: (on) => {
      receiptPrintsAlone = on;
      return Promise.resolve();
    },
    printReceipt: vi.fn<PrintersBridge['printReceipt']>(() => Promise.resolve(result)),
    pulseDrawer: vi.fn<PrintersBridge['pulseDrawer']>(() => Promise.resolve(result)),
  };
}

export function fakeUpdates(state: UpdateState = { kind: 'none' }): UpdatesBridge & {
  readonly install: ReturnType<typeof vi.fn<UpdatesBridge['install']>>;
  readonly check: ReturnType<typeof vi.fn<UpdatesBridge['check']>>;
} {
  return {
    version: () => Promise.resolve('0.1.0'),
    state: () => Promise.resolve(state),
    onChange: () => () => undefined,
    check: vi.fn<UpdatesBridge['check']>(() => Promise.resolve('none')),
    install: vi.fn<UpdatesBridge['install']>(() => Promise.resolve()),
    busy: vi.fn<UpdatesBridge['busy']>(),
  };
}

export function setBridge(printers: PrintersBridge, updates: UpdatesBridge = fakeUpdates()): void {
  (window as { bolusi?: unknown }).bolusi = { printers, updates };
}

/** This PC's receipt printer, with the cash drawer wired to it turned on. */
export async function drawerPrinter(): Promise<FakePrinters> {
  const printers = fakePrinters();
  await printers.chooseReceipt('Xprinter XP-Q80A');
  await printers.setOpensDrawer(true);
  setBridge(printers);
  return printers;
}
