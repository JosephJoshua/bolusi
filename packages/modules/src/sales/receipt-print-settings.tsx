// "Printer struk" in Settings, the same on the PC and the phone: the receipt printers this device
// can reach (the PC's installed printers, a phone's Bluetooth printers nearby), the one picked, its
// roll, and a sample receipt to check them. A pick saves at once.
import type { ReceiptWidth } from '@bolusi/core';
import { useEffect, useMemo, useState } from 'react';

import { useDevicePrinters } from '../repair/paper.js';
import { useRepairRuntime, type DevicePrinter, type DevicePrinters } from '../repair/runtime.js';
import { tsales } from './i18n.js';
import { receiptPrinter } from './receipt-printer.js';
import { receiptDocument } from './receipt.js';

export const RECEIPT_WIDTHS = [58, 80] as const;

export interface ReceiptPrintSettings {
  /** Still finding printers. */
  readonly loading: boolean;
  /** The list could not be read (a phone's Bluetooth off or not allowed). */
  readonly failed: boolean;
  /** It could not because this phone needs Lokasi on and allowed for it. */
  readonly needsLocation: boolean;
  readonly printers: readonly DevicePrinter[];
  /** The picked printer, by `DevicePrinter.name`; null before one is picked. */
  readonly chosen: string | null;
  /** The picked printer is no longer listed (unplugged, or out of reach). */
  readonly gone: boolean;
  readonly choose: (name: string) => void;
  /** Looks for printers again. */
  readonly reload: () => void;
  readonly width: ReceiptWidth | null;
  readonly setWidth: (width: ReceiptWidth) => void;
  /** Cash paid by or given back to a customer opens the drawer wired to this printer. Null with no printer picked. */
  readonly opensDrawer: boolean | null;
  readonly setOpensDrawer: (on: boolean) => void;
  /** "Cetak struk otomatis"; null with no printer picked. */
  readonly printsAlone: boolean | null;
  readonly setPrintsAlone: (on: boolean) => void;
  readonly testing: boolean;
  /** After a sample: null printed; a message when it did not. Undefined before one. */
  readonly sampleProblem: string | null | undefined;
  readonly printSample: () => void;
}

/** Null where receipts do not go straight to a printer picked here. */
export function useReceiptPrintSettings(): ReceiptPrintSettings | null {
  const runtime = useRepairRuntime();
  const printing = runtime.printing;
  const receipt = printing?.receipt;
  const pick = receipt?.printers;
  const listed = pick?.list ?? printing?.printers?.list;
  // The printers a receipt can go to, with the receipt printer as the one chosen.
  const printers = useMemo<DevicePrinters | undefined>(
    () =>
      pick === undefined || listed === undefined
        ? undefined
        : {
            list: () => listed(),
            chosen: () => pick.chosen(),
            choose: (name) => pick.choose(name),
          },
    [pick, listed],
  );
  const { state, choose, reload } = useDevicePrinters(printers);
  const [width, setWidth] = useState<ReceiptWidth | null>(null);
  const [opensDrawer, setOpensDrawer] = useState<boolean | null>(null);
  const [printsAlone, setPrintsAlone] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void receipt?.width().then((read) => {
      if (live) setWidth(read);
    });
    void receipt?.printers?.opensDrawer().then((read) => {
      if (live) setOpensDrawer(read);
    });
    void receipt?.printers?.printsAlone().then((read) => {
      if (live) setPrintsAlone(read);
    });
    return () => {
      live = false;
    };
  }, [receipt]);
  const sample = useMemo(() => receiptPrinter(runtime), [runtime]);
  const [testing, setTesting] = useState(false);
  const [sampleProblem, setSampleProblem] = useState<string | null | undefined>(undefined);
  if (receipt === undefined || pick === undefined || printers === undefined) return null;
  const listedNow = state.kind === 'ready' ? state.printers : [];
  const chosen = state.kind === 'ready' ? state.chosen : null;
  return {
    loading: state.kind === 'loading',
    failed: state.kind === 'failed',
    needsLocation: state.kind === 'failed' && state.needsLocation,
    printers: listedNow,
    chosen,
    gone: chosen !== null && !listedNow.some((one) => one.name === chosen),
    choose: (name) => {
      setSampleProblem(undefined);
      void choose(name);
    },
    reload: () => {
      setSampleProblem(undefined);
      reload();
    },
    width,
    setWidth: (roll) => {
      setWidth(roll);
      setSampleProblem(undefined);
      void pick.setWidth(roll);
    },
    opensDrawer: chosen === null ? null : opensDrawer,
    setOpensDrawer: (on) => {
      setOpensDrawer(on);
      void pick.setOpensDrawer(on);
    },
    printsAlone: chosen === null ? null : printsAlone,
    setPrintsAlone: (on) => {
      setPrintsAlone(on);
      void pick.setPrintsAlone(on);
    },
    testing,
    sampleProblem,
    printSample: () => {
      if (sample === null) return;
      setTesting(true);
      setSampleProblem(undefined);
      void sample
        .print((header, receiptNote) =>
          receiptDocument(
            {
              saleNumber: tsales('sales.receipt.sampleNumber'),
              soldAt: Date.now(),
              sellerName: null,
              customerName: null,
              lines: [
                {
                  name: tsales('sales.receipt.sampleItem'),
                  qty: 2,
                  unitPrice: 25_000,
                  service: false,
                  warrantyDays: 0,
                  returned: 0,
                },
              ],
              total: 50_000,
              discount: 0,
              discountReason: null,
              rounding: 0,
              pakets: [],
              bon: 0,
              unpaid: 0,
              dueAt: null,
              depositLeft: null,
              since: null,
              toGiveBack: 0,
              payments: [
                { method: tsales('sales.receipt.sampleMethod'), amount: 50_000, tendered: null },
              ],
            },
            header,
            receiptNote,
          ),
        )
        .then(
          (result) => setSampleProblem(result.kind === 'problem' ? result.message : null),
          () => setSampleProblem(tsales('sales.receipt.failed')),
        )
        .finally(() => setTesting(false));
    },
  };
}
