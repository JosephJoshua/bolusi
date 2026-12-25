// Cetak label (barcode-label.ts): the parts to label and how many of each, with or without the
// price, the label printer, and the print. A part with no barcode is given the shop's code first, so
// the label scans on every device once it syncs. A store prints shelf labels with the Umum price
// here; a Gudang labels stock without one. In a browser and on a phone the same labels print on A4 sheets, from a
// chosen place on the first sheet so a partly used sticker sheet is not wasted. Where nothing can
// print labels, nothing shows.
import { formatMoney } from '@bolusi/i18n';
import { useEffect, useState } from 'react';

import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';
import { SALES_PERMISSION } from '../sales/constants.js';
import type { CategoryPrice } from '../sales/queries.js';
import { useSalesQuery } from '../sales/runtime.js';
import {
  labelLayout,
  labelSheetHtml,
  labelsTspl,
  LABELS_PER_SHEET,
  MAX_LABEL_COPIES,
  MAX_LABEL_PARTS,
  sheetsFor,
  shopBarcode,
  type LabelJob,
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
  /** Its Umum price here, for a shelf label; null with none set (or not read yet). */
  readonly price: number | null;
}

/**
 * What the label of a line carries, with its price when `withPrice` and it has one; null when its
 * factory code is too long for a 40 mm label.
 */
export function lineLayout(line: LabelLine, withPrice = false): LabelLayout | null {
  return labelLayout(
    line.name,
    line.barcode ?? shopBarcode(line.itemId),
    withPrice && line.price !== null ? formatMoney(line.price) : null,
  );
}

/** "Barcode baru" under a part that has no barcode yet, else its code; and a missing price. */
export function labelLineCaption(line: LabelLine, withPrice = false): string {
  const code =
    line.barcode === null
      ? ti('inventory.label.newCode', { code: shopBarcode(line.itemId) })
      : lineLayout(line) === null
        ? ti('inventory.label.tooLong')
        : ti('inventory.label.code', { code: line.barcode });
  return withPrice && line.price === null ? `${code} · ${ti('inventory.label.noPrice')}` : code;
}

/**
 * Why the labels cannot print yet, first thing first; null when they can. A shelf label never
 * prints without its price: while prices load, or for a part with none, it waits.
 */
export function labelBlocker(form: {
  readonly lines: readonly LabelLine[];
  readonly fitting: readonly LabelLine[];
  readonly withPrice: boolean;
  readonly installed: boolean;
  /** Whether this person sets sell prices, or has to ask the owner. */
  readonly setsPrices: boolean;
}): string | null {
  if (form.lines.length === 0) return ti('inventory.label.pickParts');
  if (form.fitting.length === 0) return ti('inventory.label.noneFit');
  if (form.withPrice && form.fitting.some((line) => line.price === null)) {
    return ti(form.setsPrices ? 'inventory.label.priceFirst' : 'inventory.label.askPrice');
  }
  return form.installed ? null : ti('inventory.label.pickPrinter');
}

/** Whether labels print here for this person: a label printer or A4 sheets, receiving stock. */
export function useLabelsHere(): LabelPrinter | null {
  const runtime = useInventoryRuntime();
  const printer = runtime.labelPrinter;
  return printer !== undefined && runtime.hasPermission(INVENTORY_PERMISSION.receive)
    ? printer
    : null;
}

/** Names of the thermal label printers stores buy: a match is picked when none is chosen. */
const LABEL_PRINTER_NAME = /xprinter|xp-?\d{3}|tsc|zebra|godex|label/i;

const PROBLEM_KEY: Readonly<Record<LabelPrintProblem, InventoryKey>> = {
  noPrinter: 'inventory.label.problem.noPrinter',
  printerMissing: 'inventory.label.problem.printerMissing',
  failed: 'inventory.label.problem.failed',
  waiting: 'inventory.label.problem.waiting',
};

export interface LabelForm {
  readonly runner: ActionRunner;
  readonly lines: readonly LabelLine[];
  /** Shelf labels: each with its Umum price here. On at a store, off at a Gudang. */
  readonly withPrice: boolean;
  readonly setWithPrice: (on: boolean) => void;
  readonly add: (item: { readonly id: string; readonly name: string }) => void;
  readonly remove: (itemId: string) => void;
  readonly setCopies: (itemId: string, copies: number) => void;
  /** Labels the print makes, of the lines that fit. */
  readonly total: number;
  /** The line the preview shows: the one last added or changed. */
  readonly shown: LabelLine | null;
  /** Whether a part will be given the shop's code as it prints. */
  readonly givesCodes: boolean;
  /** On A4 sheets (a browser, a phone) rather than the PC's label roll. */
  readonly onSheets: boolean;
  /** On sheets: the place the first label goes, 1 to 36, counted along the rows. */
  readonly startAt: number;
  readonly setStartAt: (place: number) => void;
  /** On sheets: how many A4 sheets the print takes. */
  readonly sheets: number;
  readonly printers: readonly { readonly name: string; readonly label: string }[];
  readonly chosen: string | null;
  readonly choose: (name: string) => void;
  /** Why the last print did not go out; null when it did or none was tried. */
  readonly problem: string | null;
  readonly blocker: string | null;
  readonly print: () => void;
}

/**
 * The form behind Cetak label, starting with `start` (each at one label), or empty. `onDone` gets
 * what to tell once the labels went to the printer (or, on sheets, to the print dialog).
 */
export function useLabelForm(
  printer: LabelPrinter,
  start: readonly { readonly id: string; readonly name: string }[],
  onDone: (message: string) => void,
): LabelForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const atGudang = useAtGudang();
  // Until chosen, the price prints at a store and not at a Gudang, whose parts go to stores.
  const [priceChosen, setWithPrice] = useState<boolean | null>(null);
  const withPrice = priceChosen ?? !atGudang;
  const [typed, setLines] = useState<readonly LabelLine[]>(() =>
    start
      .slice(0, MAX_LABEL_PARTS)
      .map((item) => ({ itemId: item.id, name: item.name, barcode: null, copies: 1, price: null })),
  );
  // Each part's Umum price here (the store's own, else the list's), read while prices are wanted.
  const idsKey = typed.map((line) => line.itemId).join(',');
  const prices = useSalesQuery(
    async (rt) => {
      if (!withPrice || idsKey === '') return new Map<string, number>();
      const rows = (await rt.query('itemPrices', { itemIds: idsKey.split(',') })).rows as readonly {
        itemId: string;
        prices: readonly CategoryPrice[];
      }[];
      return new Map(
        rows.flatMap((row) => {
          const umum = row.prices[0]?.price ?? null;
          return umum === null ? [] : [[row.itemId, umum] as const];
        }),
      );
    },
    `labelPrices:${String(withPrice)}:${idsKey}`,
  );
  const priceOf = prices.status === 'ready' ? prices.data : new Map<string, number>();
  const lines = typed.map((line) => ({ ...line, price: priceOf.get(line.itemId) ?? null }));
  const [printers, setPrinters] = useState<readonly { name: string; label: string }[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [touched, setTouched] = useState<string | null>(null);
  const [startAt, setStartAt] = useState(1);
  const onSheets = printer.kind === 'sheet';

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
      return [...now, { itemId: item.id, name: item.name, barcode: null, copies: 1, price: null }];
    });
    readBarcode(item.id);
  };

  useEffect(() => {
    for (const item of start) readBarcode(item.id);
    if (printer.kind === 'sheet') return undefined;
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

  const fitting = lines.filter((line) => lineLayout(line, withPrice) !== null);
  const shown =
    fitting.find((line) => line.itemId === touched) ?? fitting[fitting.length - 1] ?? null;
  const total = fitting.reduce((sum, line) => sum + line.copies, 0);
  const installed = onSheets || (chosen !== null && printers.some((p) => p.name === chosen));
  const setsPrices = runtime.hasPermission(SALES_PERMISSION.setPrices);
  const blocker = labelBlocker({ lines, fitting, withPrice, installed, setsPrices });

  return {
    runner,
    lines,
    withPrice,
    setWithPrice,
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
    onSheets,
    startAt,
    setStartAt: (place) => setStartAt(Math.max(1, Math.min(Math.round(place), LABELS_PER_SHEET))),
    sheets: sheetsFor(total, startAt - 1),
    printers,
    chosen,
    choose: (name) => {
      setChosen(name);
      setProblem(null);
      if (printer.kind === 'roll') void printer.choose(name).catch(() => undefined);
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
          const jobs: readonly LabelJob[] = fitting.map((line) => ({
            name: line.name,
            barcode: line.barcode ?? shopBarcode(line.itemId),
            copies: line.copies,
            price: withPrice && line.price !== null ? formatMoney(line.price) : null,
          }));
          if (printer.kind === 'sheet') {
            return printer.print(
              labelSheetHtml(jobs, { skip: startAt - 1, title: ti('inventory.label.jobName') }),
            );
          }
          return printer.print(labelsTspl(jobs), ti('inventory.label.jobName'));
        })
        .then((result) => {
          // Closed without printing: the form stays, to change something and print again.
          if (result === undefined || result === 'cancelled') return;
          if (result === 'stuck') setProblem(ti('inventory.label.problem.stuck'));
          else if (result === 'opened') onDone(ti('inventory.label.doneSheets'));
          else if (!result.ok) setProblem(ti(PROBLEM_KEY[result.problem]));
          else onDone(ti('inventory.label.done', { count: total }));
        });
    },
  };
}
