// Cetak label (barcode-label.ts): the parts to label and how many of each, the label printer, and
// the print. A part with no barcode is given the shop's code first, so the label scans on every
// device once it syncs. Where the PC is not at a Gudang, or cannot print labels, nothing shows.
import { useEffect, useState } from 'react';

import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';
import {
  labelLayout,
  labelsTspl,
  MAX_LABEL_COPIES,
  MAX_LABEL_PARTS,
  shopBarcode,
  type LabelLayout,
} from './barcode-label.js';
import { INVENTORY_PERMISSION } from './constants.js';
import { ti, type InventoryKey } from './i18n.js';
import { useInventoryRuntime, type LabelPrinter, type LabelPrintProblem } from './runtime.js';
import { useAtGudang } from './transfers/stores.js';

/** One part to label: its own barcode (null: the shop's is given at print) and how many labels. */
export interface LabelLine {
  readonly itemId: string;
  readonly name: string;
  readonly barcode: string | null;
  readonly copies: number;
}

/** What the label of a line carries; null when its factory code is too long for a 40 mm label. */
export function lineLayout(line: LabelLine): LabelLayout | null {
  return labelLayout(line.name, line.barcode ?? shopBarcode(line.itemId));
}

/** "Kode baru" under a part that has no barcode yet, else its code. */
export function labelLineCaption(line: LabelLine): string {
  if (line.barcode === null)
    return ti('inventory.label.newCode', { code: shopBarcode(line.itemId) });
  return lineLayout(line) === null
    ? ti('inventory.label.tooLong')
    : ti('inventory.label.code', { code: line.barcode });
}

/** Whether this PC prints labels for this person: at a Gudang, with a label printer, receiving. */
export function useLabelsHere(): LabelPrinter | null {
  const runtime = useInventoryRuntime();
  const atGudang = useAtGudang();
  const printer = runtime.labelPrinter;
  return atGudang && printer !== undefined && runtime.hasPermission(INVENTORY_PERMISSION.receive)
    ? printer
    : null;
}

/** Names of the thermal label printers stores buy: a match is picked when none is chosen. */
const LABEL_PRINTER_NAME = /xprinter|xp-?\d{3}|tsc|zebra|godex|label/i;

const PROBLEM_KEY: Readonly<Record<LabelPrintProblem, InventoryKey>> = {
  noPrinter: 'inventory.label.problem.noPrinter',
  printerMissing: 'inventory.label.problem.printerMissing',
  failed: 'inventory.label.problem.failed',
};

export interface LabelForm {
  readonly runner: ActionRunner;
  readonly lines: readonly LabelLine[];
  readonly add: (item: { readonly id: string; readonly name: string }) => void;
  readonly remove: (itemId: string) => void;
  readonly setCopies: (itemId: string, copies: number) => void;
  /** Labels the print makes, of the lines that fit. */
  readonly total: number;
  /** The line the preview shows: the one last added or changed. */
  readonly shown: LabelLine | null;
  /** Whether a part will be given the shop's code as it prints. */
  readonly givesCodes: boolean;
  readonly printers: readonly { readonly name: string; readonly label: string }[];
  readonly chosen: string | null;
  readonly choose: (name: string) => void;
  /** Why the last print did not go out; null when it did or none was tried. */
  readonly problem: string | null;
  readonly blocker: string | null;
  readonly print: () => void;
}

/** The form behind Cetak label, starting with `start` (each at one label), or empty. */
export function useLabelForm(
  printer: LabelPrinter,
  start: readonly { readonly id: string; readonly name: string }[],
  onDone: (count: number) => void,
): LabelForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [lines, setLines] = useState<readonly LabelLine[]>(() =>
    start
      .slice(0, MAX_LABEL_PARTS)
      .map((item) => ({ itemId: item.id, name: item.name, barcode: null, copies: 1 })),
  );
  const [printers, setPrinters] = useState<readonly { name: string; label: string }[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [touched, setTouched] = useState<string | null>(null);

  /** The part's own barcode, read once; until then it shows as needing the shop's. */
  const readBarcode = (itemId: string): void => {
    void runtime
      .query('getItem', { itemId })
      .then((page) => {
        const barcode = page.rows[0]?.barcode ?? null;
        if (barcode === null) return;
        setLines((now) =>
          now.map((line) => (line.itemId === itemId ? { ...line, barcode } : line)),
        );
      })
      .catch(() => undefined);
  };

  const add = (item: { readonly id: string; readonly name: string }): void => {
    setTouched(item.id);
    setLines((now) => {
      const had = now.find((line) => line.itemId === item.id);
      if (had !== undefined) {
        return now.map((line) =>
          line.itemId === item.id
            ? { ...line, copies: Math.min(line.copies + 1, MAX_LABEL_COPIES) }
            : line,
        );
      }
      if (now.length >= MAX_LABEL_PARTS) return now;
      return [...now, { itemId: item.id, name: item.name, barcode: null, copies: 1 }];
    });
    readBarcode(item.id);
  };

  useEffect(() => {
    for (const item of start) readBarcode(item.id);
    let live = true;
    void Promise.all([printer.list(), printer.chosen()])
      .then(([list, picked]) => {
        if (!live) return;
        setPrinters(list);
        // None chosen yet and one printer that reads as a label printer: that one.
        const likely = list.filter((p) => LABEL_PRINTER_NAME.test(p.name));
        const only = likely.length === 1 ? likely[0] : undefined;
        if (picked === null && only !== undefined) {
          setChosen(only.name);
          void printer.choose(only.name).catch(() => undefined);
        } else {
          setChosen(picked);
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // The starting parts' barcodes are read once, as the dialog opens.
  }, [printer]);

  const fitting = lines.filter((line) => lineLayout(line) !== null);
  const shown =
    fitting.find((line) => line.itemId === touched) ?? fitting[fitting.length - 1] ?? null;
  const total = fitting.reduce((sum, line) => sum + line.copies, 0);
  const installed = chosen !== null && printers.some((p) => p.name === chosen);
  const blocker =
    lines.length === 0
      ? ti('inventory.label.pickParts')
      : fitting.length === 0
        ? ti('inventory.label.noneFit')
        : !installed
          ? ti('inventory.label.pickPrinter')
          : null;

  return {
    runner,
    lines,
    add,
    remove: (itemId) => setLines((now) => now.filter((line) => line.itemId !== itemId)),
    setCopies: (itemId, copies) => {
      setTouched(itemId);
      setLines((now) =>
        now.map((line) =>
          line.itemId === itemId
            ? { ...line, copies: Math.max(1, Math.min(copies, MAX_LABEL_COPIES)) }
            : line,
        ),
      );
    },
    total,
    shown,
    givesCodes: fitting.some((line) => line.barcode === null),
    printers,
    chosen,
    choose: (name) => {
      setChosen(name);
      setProblem(null);
      void printer.choose(name).catch(() => undefined);
    },
    problem,
    blocker,
    print: () => {
      if (blocker !== null) return;
      setProblem(null);
      const needCodes = fitting.filter((line) => line.barcode === null).map((line) => line.itemId);
      void runner
        .run(async () => {
          if (needCodes.length > 0) await runtime.run('assignBarcodes', { itemIds: needCodes });
          return printer.print(
            labelsTspl(
              fitting.map((line) => ({
                name: line.name,
                barcode: line.barcode ?? shopBarcode(line.itemId),
                copies: line.copies,
              })),
            ),
            ti('inventory.label.jobName'),
          );
        })
        .then((result) => {
          if (result === undefined) return;
          if (result.ok) onDone(total);
          else setProblem(ti(PROBLEM_KEY[result.problem]));
        });
    },
  };
}
