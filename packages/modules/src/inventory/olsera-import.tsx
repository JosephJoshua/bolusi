// "Impor dari Olsera", the same on the PC and the phone (agreed 2026-12-09): the owner picks the
// product export from Olsera, sees what it would do (olsera-plan.ts), may change where each Olsera
// category goes, and only then imports. Stock lands in this device's store; the import runs again
// safely. The rules are here; each app draws the steps and hands over the file it picked.
import { errorCodeOrUnexpected, refusalKeyOf } from '@bolusi/core';
import { formatNumber, translateFailure } from '@bolusi/i18n';
import { useMemo, useRef, useState } from 'react';

import { SALES_PERMISSION } from '../sales/constants.js';
import { useOptionalSalesRuntime } from '../sales/runtime.js';
import { readXlsxRows, XlsxReadError } from '../shared/xlsx.js';

import { stockedField } from './categories.js';
import { MAX_IMPORT_LINES, MAX_IMPORT_UNITS_PER_SAVE, type ImportItemsInput } from './commands.js';
import { INVENTORY_PERMISSION } from './constants.js';
import { ti } from './i18n.js';
import { readOlseraSheet, type OlseraProduct } from './olsera.js';
import {
  NEW_CATEGORY_FIELD_ID,
  NEW_CATEGORY_FIELD_LABEL,
  choiceKey,
  matchedItemIds,
  planImport,
  sourceKey,
  type CategoryChoice,
  type ImportMatchItem,
  type ImportPlan,
  type MatchPrice,
  type PlanAbilities,
  type PlanLine,
} from './olsera-plan.js';
import type { CategoryRow, ImportMatchRow } from './queries.js';
import { useInventoryRuntime, type PickedFile } from './runtime.js';

/** Who may import: whoever adds items and counts stock. Costs and prices follow their own rights. */
export function canImportOlsera(runtime: { hasPermission(id: string): boolean }): boolean {
  return (
    runtime.hasPermission(INVENTORY_PERMISSION.manageItems) &&
    runtime.hasPermission(INVENTORY_PERMISSION.count)
  );
}

export type { PickedFile };

export type ImportView = 'add' | 'here' | 'skip' | 'noted';

export interface ImportedResult {
  readonly saved: number;
  /** Lines the device refused, with why. */
  readonly refused: readonly { readonly name: string; readonly reason: string }[];
}

export interface OlseraImport {
  readonly phase: 'pick' | 'reading' | 'preview' | 'saving' | 'done';
  readonly fileName: string | null;
  /** Why the picked file could not be read, said in words. */
  readonly fileProblem: string | null;
  readonly plan: ImportPlan | null;
  /** Barang's categories, for each Olsera category's choice. */
  readonly categories: readonly CategoryRow[];
  readonly abilities: PlanAbilities;
  readonly choose: (source: string | null, choice: CategoryChoice) => void;
  readonly view: ImportView;
  readonly setView: (view: ImportView) => void;
  /** The plan's lines the view shows, each with only the units it is about. */
  readonly shown: readonly PlanLine[];
  /** Units to import: new items and stock here. */
  readonly importing: number;
  /** What the import will do, in words: the confirm's message. */
  readonly consequences: string;
  /** The result's line under "N barang diimpor": the same, less the new items the title counts. */
  readonly afterImport: string;
  /** Where the Olsera categories go, counted: "4 baru, 1 sudah ada". */
  readonly categorySummary: string;
  readonly progress: { readonly done: number; readonly total: number } | null;
  readonly result: ImportedResult | null;
  readonly read: (file: PickedFile) => Promise<void>;
  readonly run: () => Promise<void>;
  /** Back to picking a file. */
  readonly reset: () => void;
}

/** Why a picked file cannot be imported, already in words. */
class FileProblem extends Error {}

const isNoted = (line: PlanLine): PlanLine => ({
  ...line,
  units: line.units.filter((unit) => unit.notes.length > 0),
});

/** The plan's lines in saves of at most MAX_IMPORT_LINES lines and MAX_IMPORT_UNITS_PER_SAVE units. */
function batches(lines: readonly PlanLine[]): PlanLine[][] {
  const out: PlanLine[][] = [];
  let batch: PlanLine[] = [];
  let units = 0;
  for (const line of lines) {
    const n = line.units.length;
    if (
      batch.length > 0 &&
      (batch.length >= MAX_IMPORT_LINES || units + n > MAX_IMPORT_UNITS_PER_SAVE)
    ) {
      out.push(batch);
      batch = [];
      units = 0;
    }
    batch.push(line);
    units += n;
  }
  if (batch.length > 0) out.push(batch);
  return out;
}

/** A line as the command takes it: the units it imports, none when it only skips. */
function lineInputs(line: PlanLine, categoryId: string | null): ImportItemsInput['lines'] {
  const units = line.units
    .filter((unit) => unit.action !== 'skip')
    .map((unit) => ({
      itemId: unit.itemId,
      name: unit.name,
      code: unit.code,
      barcode: unit.barcode,
      label: line.asOptions ? unit.label : null,
      counted: unit.counted,
      unitCost: unit.unitCost,
      listPrice: unit.listPrice,
      storePrice: unit.storePrice,
    }));
  if (units.length === 0) return [];
  // Matched units need no category: only new ones are added to one.
  return [
    {
      categoryId,
      asOptions: line.asOptions,
      joinProductId: line.joinProductId,
      productPrice: line.productPrice,
      units,
    },
  ];
}

/** "25 barang baru, stok 2 barang di toko ini. 3 kategori baru. 4 dilewati, 3 perlu dicek." */
function consequencesOf(plan: ImportPlan, imported = false): string {
  const newCategories = plan.categories.filter(
    (source) =>
      source.choice.kind === 'new' &&
      plan.lines.some(
        (line) =>
          line.target === choiceKey(source.choice) &&
          line.units.some((unit) => unit.action === 'add'),
      ),
  ).length;
  const { add, here, skip, noted } = plan.counts;
  const n = (count: number) => formatNumber(count);
  return [
    [
      add > 0 && !imported ? ti('inventory.olsera.will.add', { count: n(add) }) : null,
      here > 0 ? ti('inventory.olsera.will.here', { count: n(here) }) : null,
    ],
    [
      newCategories > 0
        ? ti('inventory.olsera.will.categories', { count: n(newCategories) })
        : null,
    ],
    [
      skip > 0 ? ti('inventory.olsera.will.skip', { count: n(skip) }) : null,
      noted > 0 ? ti('inventory.olsera.will.noted', { count: n(noted) }) : null,
    ],
  ]
    .map((parts) => parts.filter((part): part is string => part !== null).join(', '))
    .filter((sentence) => sentence !== '')
    .map((sentence) => `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`)
    .join(' ');
}

function categorySummaryOf(plan: ImportPlan): string {
  const kinds = { new: 0, existing: 0, none: 0 };
  for (const source of plan.categories) kinds[source.choice.kind] += 1;
  return (['new', 'existing', 'none'] as const)
    .filter((kind) => kinds[kind] > 0)
    .map((kind) =>
      ti(`inventory.olsera.categories.sum.${kind}`, { count: formatNumber(kinds[kind]) }),
    )
    .join(', ');
}

export function useOlseraImport(): OlseraImport {
  const runtime = useInventoryRuntime();
  const sales = useOptionalSalesRuntime();
  const abilities: PlanAbilities = useMemo(
    () => ({
      count: runtime.hasPermission(INVENTORY_PERMISSION.count),
      cost: runtime.hasPermission(INVENTORY_PERMISSION.readCost),
      listPrices: sales?.hasPermission(SALES_PERMISSION.setPrices) ?? false,
      storePrices: sales?.hasPermission(SALES_PERMISSION.setStorePrices) ?? false,
    }),
    [runtime, sales],
  );
  const [phase, setPhase] = useState<OlseraImport['phase']>('pick');
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [products, setProducts] = useState<readonly OlseraProduct[]>([]);
  const [categories, setCategories] = useState<readonly CategoryRow[]>([]);
  const [items, setItems] = useState<readonly ImportMatchItem[]>([]);
  const [prices, setPrices] = useState<ReadonlyMap<string, MatchPrice>>(new Map());
  const [chosen, setChosen] = useState<ReadonlyMap<string, CategoryChoice>>(new Map());
  const [view, setView] = useState<ImportView>('add');
  const [progress, setProgress] = useState<OlseraImport['progress']>(null);
  const [result, setResult] = useState<ImportedResult | null>(null);
  const reading = useRef(0);

  const plan = useMemo(
    () =>
      products.length === 0
        ? null
        : planImport({ products, items, categories, chosen, prices, abilities }),
    [products, items, categories, chosen, prices, abilities],
  );

  const read = async (file: PickedFile): Promise<void> => {
    const turn = (reading.current += 1);
    setPhase('reading');
    setFileName(file.name);
    setFileProblem(null);
    setResult(null);
    try {
      let rows: string[][];
      try {
        rows = readXlsxRows(file.bytes);
      } catch (error) {
        if (error instanceof XlsxReadError) {
          throw new FileProblem(ti('inventory.olsera.problem.notExcel'));
        }
        throw error;
      }
      const sheet = readOlseraSheet(rows);
      if (sheet.problem !== null) {
        throw new FileProblem(
          ti(
            sheet.problem === 'noHeader'
              ? 'inventory.olsera.problem.noHeader'
              : 'inventory.olsera.problem.noRows',
          ),
        );
      }
      const [categoryRows, matchRows] = await Promise.all([
        runtime.query('listCategories', {}).then((r) => r.rows as readonly CategoryRow[]),
        runtime.query('importMatches', {}).then((r) => r.rows as readonly ImportMatchRow[]),
      ]);
      const byId = new Map(categoryRows.map((c) => [c.id, c]));
      const matchItems = matchRows.map((row): ImportMatchItem => {
        const category = row.categoryId === null ? undefined : byId.get(row.categoryId);
        const field = category === undefined ? null : stockedField(category);
        return {
          id: row.id,
          name: row.name,
          barcode: row.barcode,
          productId: row.productId,
          categoryId: row.categoryId,
          optionLabel: field === null ? null : (row.values[field.id]?.[0] ?? null),
          stockedHere: row.stockedHere,
          archived: row.archived,
        };
      });
      // What matched items sell at here, so a store price is set only where it differs.
      const priceMap = new Map<string, MatchPrice>();
      if (sales !== null && sales.hasPermission(SALES_PERMISSION.read)) {
        const ids = matchedItemIds(sheet.products, matchItems);
        for (let at = 0; at < ids.length; at += 500) {
          const rows = (await sales.query('itemPrices', { itemIds: ids.slice(at, at + 500) })).rows;
          for (const row of rows) {
            const umum = row.prices[0];
            priceMap.set(row.itemId, {
              price: umum?.price ?? null,
              listed: (umum?.listPrice ?? umum?.productPrice ?? null) !== null,
            });
          }
        }
      }
      if (turn !== reading.current) return;
      setCategories(categoryRows.filter((c) => !c.archived));
      setItems(matchItems);
      setPrices(priceMap);
      setProducts(sheet.products);
      setChosen(new Map());
      setView('add');
      setPhase('preview');
    } catch (error) {
      if (turn !== reading.current) return;
      setProducts([]);
      setFileProblem(
        error instanceof FileProblem
          ? error.message
          : translateFailure(refusalKeyOf(error) ?? errorCodeOrUnexpected(error)),
      );
      setPhase('pick');
    }
  };

  const run = async (): Promise<void> => {
    if (plan === null || phase === 'saving') return;
    setPhase('saving');
    // New categories are made first, so their products have one to land in.
    const made = new Map<string, string>();
    const refused: { name: string; reason: string }[] = [];
    for (const source of plan.categories) {
      const choice = source.choice;
      if (choice.kind !== 'new') continue;
      const key = choiceKey(choice);
      if (key === null || made.has(key)) continue;
      const needed = plan.lines.some(
        (line) => line.target === key && line.units.some((unit) => unit.action === 'add'),
      );
      if (!needed) continue;
      try {
        const { categoryId } = (await runtime.run('addCategory', {
          name: choice.name,
          isPart: /sparepart|part|baterai|batre|lcd/i.test(choice.name),
          fields:
            source.withVariants > 0
              ? [
                  {
                    id: NEW_CATEGORY_FIELD_ID,
                    label: NEW_CATEGORY_FIELD_LABEL,
                    kind: 'one',
                    options: [],
                    stocked: true,
                  },
                ]
              : [],
          nameFormat:
            source.withVariants > 0 ? `${choice.name} {${NEW_CATEGORY_FIELD_LABEL}}` : choice.name,
        })) as { categoryId: string };
        made.set(key, categoryId);
      } catch (error) {
        refused.push({
          name: choice.name,
          reason: translateFailure(refusalKeyOf(error) ?? errorCodeOrUnexpected(error)),
        });
      }
    }
    const categoryOf = (line: PlanLine): string | null | undefined => {
      if (line.target === null) return null;
      if (line.target.startsWith('new:')) return made.get(line.target);
      return line.target;
    };
    const work = plan.lines.filter((line) => line.units.some((unit) => unit.action !== 'skip'));
    const total = work.reduce(
      (n, line) => n + line.units.filter((unit) => unit.action !== 'skip').length,
      0,
    );
    let done = 0;
    let saved = 0;
    setProgress({ done, total });
    const send = (lines: readonly PlanLine[]) =>
      runtime.run('importItems', {
        lines: lines.flatMap((line) => {
          const categoryId = categoryOf(line);
          return categoryId === undefined ? [] : lineInputs(line, categoryId);
        }),
      });
    const units = (lines: readonly PlanLine[]): number =>
      lines.reduce((n, line) => n + line.units.filter((unit) => unit.action !== 'skip').length, 0);
    for (const batch of batches(work)) {
      // A line whose new category could not be made waits for a second try.
      const ready = batch.filter((line) => categoryOf(line) !== undefined);
      for (const line of batch) {
        if (categoryOf(line) === undefined) {
          refused.push({ name: line.name, reason: ti('inventory.olsera.result.noCategory') });
        }
      }
      if (ready.length > 0) {
        try {
          await send(ready);
          saved += units(ready);
        } catch {
          // One save is all or none: find the lines the device refuses, and save the rest.
          for (const line of ready) {
            try {
              await send([line]);
              saved += units([line]);
            } catch (error) {
              refused.push({
                name: line.name,
                reason: translateFailure(refusalKeyOf(error) ?? errorCodeOrUnexpected(error)),
              });
            }
          }
        }
      }
      done += units(batch);
      setProgress({ done, total });
    }
    setProgress(null);
    setResult({ saved, refused });
    setPhase('done');
  };

  const shown = useMemo(() => {
    if (plan === null) return [];
    if (view === 'noted') return plan.lines.map(isNoted).filter((line) => line.units.length > 0);
    return plan.lines
      .map((line) => ({ ...line, units: line.units.filter((unit) => unit.action === view) }))
      .filter((line) => line.units.length > 0);
  }, [plan, view]);

  return {
    phase,
    fileName,
    fileProblem,
    plan,
    categories,
    abilities,
    choose: (source, choice) => {
      setChosen((current) => new Map([...current, [sourceKey(source), choice]]));
    },
    view,
    setView,
    shown,
    importing: plan === null ? 0 : plan.counts.add + plan.counts.here,
    consequences: plan === null ? '' : consequencesOf(plan),
    afterImport: plan === null ? '' : consequencesOf(plan, true),
    categorySummary: plan === null ? '' : categorySummaryOf(plan),
    progress,
    result,
    read,
    run,
    reset: () => {
      reading.current += 1;
      setPhase('pick');
      setFileName(null);
      setFileProblem(null);
      setProducts([]);
      setResult(null);
      setChosen(new Map());
    },
  };
}
