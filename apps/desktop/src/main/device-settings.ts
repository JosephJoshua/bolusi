// This PC's own hardware settings: which printer the slips go to and the paper in it, and the
// camera and microphone photos and videos use. They describe the hardware on this desk, not the
// store's data, so they live in a small file beside the app rather than in the synced database,
// and survive signing in again or switching people.
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';

/** A camera or microphone as Chromium lists it; the label finds it again under a new id. */
export interface MediaInputChoice {
  readonly deviceId: string;
  readonly label: string;
}

export interface DeviceSettings {
  /** The Windows printer name; null until someone picks one. */
  readonly printer: string | null;
  /** The paper as the renderer saved it; the renderer checks it on read. */
  readonly paper: unknown;
  /** The Windows name of the barcode label printer (at a Gudang); null until someone picks one. */
  readonly labelPrinter: string | null;
  /** The Windows name of the thermal receipt printer for sales; null until someone picks one. */
  readonly receiptPrinter: string | null;
  /** Its roll in millimetres. */
  readonly receiptWidth: ReceiptRoll;
  /** A sale paid in cash, or a sale's cash given back, opens the drawer wired to the receipt printer. */
  readonly opensDrawer: boolean;
  /** Null: the first one Windows lists. */
  readonly camera: MediaInputChoice | null;
  readonly microphone: MediaInputChoice | null;
}

const EMPTY: DeviceSettings = {
  printer: null,
  paper: null,
  labelPrinter: null,
  receiptPrinter: null,
  receiptWidth: 80,
  opensDrawer: false,
  camera: null,
  microphone: null,
};
const MAX_PRINTER_NAME = 256;
const MAX_MEDIA_ID = 512;
const MAX_MEDIA_LABEL = 256;

export function isMediaInputChoice(value: unknown): value is MediaInputChoice {
  if (typeof value !== 'object' || value === null) return false;
  const { deviceId, label } = value as Record<string, unknown>;
  return (
    typeof deviceId === 'string' &&
    deviceId.length > 0 &&
    deviceId.length <= MAX_MEDIA_ID &&
    typeof label === 'string' &&
    label.length <= MAX_MEDIA_LABEL
  );
}

function mediaChoice(value: unknown): MediaInputChoice | null {
  return isMediaInputChoice(value) ? { deviceId: value.deviceId, label: value.label } : null;
}

/** Rolls a receipt printer takes; the counter PC's is usually 80 mm. */
export type ReceiptRoll = 58 | 80;

export function isReceiptRoll(value: unknown): value is ReceiptRoll {
  return value === 58 || value === 80;
}

export function isPrinterName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_PRINTER_NAME;
}

function parse(text: string): DeviceSettings {
  const value: unknown = JSON.parse(text);
  if (typeof value !== 'object' || value === null) return EMPTY;
  const {
    printer,
    paper,
    labelPrinter,
    receiptPrinter,
    receiptWidth,
    opensDrawer,
    camera,
    microphone,
  } = value as Record<string, unknown>;
  return {
    printer: isPrinterName(printer) ? printer : null,
    paper: paper ?? null,
    labelPrinter: isPrinterName(labelPrinter) ? labelPrinter : null,
    receiptPrinter: isPrinterName(receiptPrinter) ? receiptPrinter : null,
    receiptWidth: isReceiptRoll(receiptWidth) ? receiptWidth : EMPTY.receiptWidth,
    opensDrawer: opensDrawer === true,
    camera: mediaChoice(camera),
    microphone: mediaChoice(microphone),
  };
}

/** What Windows answers while a virus scanner or the search index still holds a file just written. */
const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);

async function replaceFile(from: string, to: string): Promise<void> {
  for (let wait = 10; ; wait *= 2) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (wait > 640 || !HELD.has((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await setTimeout(wait);
    }
  }
}

export class DeviceSettingsFile {
  private readonly path: string;
  // Reads and writes queue behind each other: two quick changes cannot lose one, and Windows does
  // not refuse to replace the file because it is being read.
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dir: string) {
    this.path = join(dir, 'device-settings.json');
  }

  read(): Promise<DeviceSettings> {
    const read = this.queue.then(async () => {
      try {
        return parse(await readFile(this.path, 'utf8'));
      } catch {
        // Not written yet, or damaged: start from nothing rather than refuse to print.
        return EMPTY;
      }
    });
    this.queue = read;
    return read;
  }

  /** Resolves once every change made so far is on disk (or failed): the app quits only after it. */
  async settled(): Promise<void> {
    await this.queue;
  }

  update(patch: Partial<DeviceSettings>): Promise<void> {
    const next = this.queue.then(async () => {
      let current = EMPTY;
      try {
        current = parse(await readFile(this.path, 'utf8'));
      } catch {
        // First write.
      }
      const temp = `${this.path}.tmp`;
      await writeFile(temp, JSON.stringify({ ...current, ...patch }));
      await replaceFile(temp, this.path);
    });
    this.queue = next.catch(() => undefined);
    return next;
  }
}
