/**
 * A phone's receipt printer over Bluetooth Low Energy: picked once in Settings from the printers
 * nearby, with its roll, and sent the receipt's ESC/POS bytes straight, so nothing asks again at
 * each sale. Until one is picked, receipts go through the print dialog. Node-safe: scanning and
 * writing arrive as a port (apps/mobile ports/bluetooth.ts).
 */
import { deleteMeta, readMeta, writeMeta, type ReceiptWidth } from '@bolusi/core';
import type { DevicePrinter, ReceiptOutput } from '@bolusi/modules/repair/screens';
import type { Kysely } from 'kysely';

/** Device-local: the receipt printer this phone sends to, by its Bluetooth id and name. */
export const BLUETOOTH_PRINTER_META_KEY = 'print.receipt.bluetooth';
/** Device-local: the roll in that printer. */
export const RECEIPT_WIDTH_META_KEY = 'print.receipt.width';
/** Device-local: '1' when a sale paid in cash opens the drawer wired to that printer. */
export const OPENS_DRAWER_META_KEY = 'print.receipt.opensDrawer';
export const PRINTS_ALONE_META_KEY = 'print.receipt.printsAlone';

/** A phone's printer takes a 58 mm roll unless someone picks 80. */
const DEFAULT_WIDTH: ReceiptWidth = 58;

/** What the radio found: a printer's id (to connect to) and the name it advertises. */
export interface BluetoothPrinter {
  readonly id: string;
  readonly name: string;
}

/**
 * The native half. `scan` looks for a few seconds; both reject with `PrinterProblem` when Bluetooth
 * is off or not allowed (`bluetoothOff`), `scan` when it needs Lokasi first (`locationOff`), and
 * `send` when the printer does not answer (`printerMissing`).
 */
export interface BluetoothPort {
  scan(): Promise<readonly BluetoothPrinter[]>;
  send(id: string, bytes: Uint8Array): Promise<void>;
}

/** The saved pick, or null when it is not one (an older or broken value). */
function parseChosen(saved: string): BluetoothPrinter | null {
  try {
    const value: unknown = JSON.parse(saved);
    if (typeof value !== 'object' || value === null) return null;
    const { id, name } = value as Record<string, unknown>;
    return typeof id === 'string' && id !== '' && typeof name === 'string' ? { id, name } : null;
  } catch {
    return null;
  }
}

/**
 * The bytes in pieces a write can carry: a BLE write takes the link's MTU less 3 bytes of header,
 * and cheap printers drop more than about 180 at once even when the link allows it.
 */
export function bluetoothChunks(bytes: Uint8Array, mtu: number): Uint8Array[] {
  const size = Math.max(20, Math.min(mtu - 3, 180));
  const chunks: Uint8Array[] = [];
  for (let at = 0; at < bytes.length; at += size) chunks.push(bytes.subarray(at, at + size));
  return chunks;
}

export function bluetoothReceipts<DB>(deps: {
  readonly db: Kysely<DB>;
  readonly port: BluetoothPort;
  /** Where receipts go with no printer picked: the system print dialog. */
  readonly dialog: ReceiptOutput['print'];
}): ReceiptOutput {
  const chosen = async (): Promise<BluetoothPrinter | null> => {
    const saved = await readMeta(deps.db, BLUETOOTH_PRINTER_META_KEY);
    return saved === null ? null : parseChosen(saved);
  };
  // The last scan's names, so a pick saves the name the person saw.
  let found: readonly BluetoothPrinter[] = [];
  // A printer takes one connection at a time: a receipt asked for while the drawer opens waits.
  let sending: Promise<unknown> = Promise.resolve();
  const send = (id: string, bytes: Uint8Array): Promise<void> => {
    const next = sending.then(() => deps.port.send(id, bytes));
    sending = next.catch(() => undefined);
    return next;
  };
  return {
    async width() {
      const saved = await readMeta(deps.db, RECEIPT_WIDTH_META_KEY);
      return saved === '80' ? 80 : DEFAULT_WIDTH;
    },
    async print(job) {
      const printer = await chosen();
      if (printer === null) return deps.dialog(job);
      await send(printer.id, job.bytes);
      return 'done';
    },
    printers: {
      async list(): Promise<readonly DevicePrinter[]> {
        found = await deps.port.scan();
        const picked = await chosen();
        // The printer picked before stays listed while it is off, so it can still be seen.
        const all =
          picked === null || found.some((one) => one.id === picked.id) ? found : [picked, ...found];
        return all.map((one) => ({ name: one.id, label: one.name }));
      },
      chosen: async () => (await chosen())?.id ?? null,
      async choose(id) {
        if (id === null) {
          await deleteMeta(deps.db, BLUETOOTH_PRINTER_META_KEY);
          return;
        }
        const name = found.find((one) => one.id === id)?.name ?? (await chosen())?.name ?? id;
        await writeMeta(deps.db, BLUETOOTH_PRINTER_META_KEY, JSON.stringify({ id, name }));
      },
      setWidth: (width) => writeMeta(deps.db, RECEIPT_WIDTH_META_KEY, String(width)),
      opensDrawer: async () => (await readMeta(deps.db, OPENS_DRAWER_META_KEY)) === '1',
      setOpensDrawer: (on) => writeMeta(deps.db, OPENS_DRAWER_META_KEY, on ? '1' : '0'),
      printsAlone: async () => (await readMeta(deps.db, PRINTS_ALONE_META_KEY)) === '1',
      setPrintsAlone: (on) => writeMeta(deps.db, PRINTS_ALONE_META_KEY, on ? '1' : '0'),
      async pulseDrawer(bytes) {
        const printer = await chosen();
        if (printer !== null) await send(printer.id, bytes);
      },
    },
  };
}
