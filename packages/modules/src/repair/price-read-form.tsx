// "Isi dari foto" on the price list, for the phone and the PC (docs/ai.md): each photo of the
// shop's own price list is read by the server, its lines are put on the business's repair types,
// part grades and the phone catalog (`price-read.ts`), and handed over as rows to check. Nothing
// is saved here: the PC puts the rows on the price sheet, the phone lists them to save.
import { PLATFORM_PERMISSION, errorCodeOrUnexpected, refusalKeyOf } from '@bolusi/core';
import type { ReadPriceListRes } from '@bolusi/schemas';
import { formatMoney, formatNumber, translateFailure } from '@bolusi/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';

import { lookUpFit } from '../inventory/bulk-form.js';
import type { FitMatch } from '../inventory/bulk-entry.js';
import { splitList } from '../inventory/bulk-entry.js';
import { compactModel } from '../shared/model-key.js';
import {
  useActionRunner,
  useCapture,
  usePaperPages,
  useShopSynonyms,
  type ActionRunner,
  type PaperPage,
} from '../screen-kit/index.js';
import { REPAIR_PERMISSION } from './constants.js';
import { tn } from './i18n.js';
import { catalogModelSearch } from './model-search.js';
import { phoneFromWritten, priceReadRows, type PriceReadRow } from './price-read.js';
import { readPriceRow, repeatedRows, type ReadPriceRow } from './price-sheet.js';
import { priceGradeLabel, priceTitle, priceTypeLabel, type PriceType } from './price-terms.js';
import type { PriceDraft } from './price-list.js';
import { MAX_PRICES_PER_SAVE } from './prices.commands.js';
import { MAX_PRICE_PAGE, type PriceRow } from './prices.queries.js';
import { priceModelLabel } from './prices.queries.js';
import { useRepairQuery, useRepairRuntime } from './runtime.js';

/** How many of the catalog's phones a written one is weighed against. */
const PHONES_ASKED = 8;

/** One line read from the paper, ready to be a row: its phones in the catalog's spelling. */
export interface PriceReadEntry {
  readonly key: string;
  readonly row: PriceReadRow;
}

export interface PriceReadStatus {
  readonly text: string;
  readonly problem: boolean;
  /** Asking again may help (no connection, the AI was down). */
  readonly again: boolean;
}

export interface PriceListRead {
  readonly runner: ActionRunner;
  /** Photos taken so far. */
  readonly pages: number;
  /** A photo is still being read, or its phones looked up. */
  readonly reading: boolean;
  /** What to say of the photos; null when every one was read into rows. */
  readonly status: PriceReadStatus | null;
  /** Photograph a page of the price list and read it. */
  readonly take: () => void;
  readonly again: () => void;
  /** The catalog's answer for a phone on a row handed over; undefined for one never looked up. */
  readonly fit: (typed: string) => FitMatch | undefined;
}

/** Whether this person on this device can fill the price list from a photo. */
export function usePriceListReadOffered(): boolean {
  const runtime = useRepairRuntime();
  return (
    runtime.readPriceList !== undefined &&
    runtime.hasPermission(REPAIR_PERMISSION.managePrices) &&
    runtime.hasPermission(PLATFORM_PERMISSION.aiScan)
  );
}

const NOTHING_READ = (result: ReadPriceListRes): boolean => result.reading.lines.length === 0;

/**
 * The photos of a price list and their reading. Each page's rows are handed to `onRows` once, in
 * the paper's order, when the page is read and the lists to put them on are loaded.
 */
export function usePriceListRead(
  types: readonly PriceType[] | null,
  grades: readonly PriceType[] | null,
  onRows: (entries: readonly PriceReadEntry[]) => void,
): PriceListRead {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { capture } = useCapture(runner);
  const search = useMemo(() => catalogModelSearch(runtime), [runtime]);
  const synonyms = useShopSynonyms();
  const paper = usePaperPages(runtime.readPriceList, NOTHING_READ);
  const handed = useRef(new Set<string>());
  const [resolving, setResolving] = useState(0);
  const [fits, setFits] = useState<ReadonlyMap<string, FitMatch>>(new Map());
  const onRowsRef = useRef(onRows);
  onRowsRef.current = onRows;

  const readKey = paper.pages.map((page) => `${page.mediaId}:${page.stage}`).join(',');
  useEffect(() => {
    if (types === null || grades === null) return;
    const fresh = paper.pages.filter(
      (page) => page.stage === 'read' && page.result !== null && !handed.current.has(page.mediaId),
    );
    if (fresh.length === 0) return;
    for (const page of fresh) handed.current.add(page.mediaId);
    setResolving((n) => n + 1);
    void (async () => {
      const found = new Map<string, FitMatch>();
      const entries: PriceReadEntry[] = [];
      for (const page of fresh) {
        const rows = priceReadRows([page.result!], types, grades, synonyms);
        for (const [index, row] of rows.entries()) {
          const phones: string[] = [];
          for (const written of splitList(row.cells.models)) {
            const options = await search(written, PHONES_ASKED).catch(() => []);
            const phone = phoneFromWritten(options, written);
            const label = phone === null ? written : priceModelLabel(phone);
            if (phone === null) found.set(compactModel(written), await lookUpFit(search, written));
            else {
              const exact = { brand: phone.brand, model: phone.model };
              found.set(compactModel(label), { exact, near: null });
            }
            phones.push(label);
          }
          entries.push({
            key: `${page.mediaId}:${String(index)}`,
            row: { ...row, cells: { ...row.cells, models: phones.join(', ') } },
          });
        }
      }
      setFits((now) => new Map([...now, ...found]));
      setResolving((n) => n - 1);
      onRowsRef.current(entries);
    })();
    // `paper.pages` follows `readKey`: a new reading, not a new array, is handed over.
  }, [readKey, types, grades, search, synonyms]);

  const take = (): void => {
    void capture(() => runtime.capturePhoto({ title: tn('repair.prices.read.camera') })).then(
      (captured) => {
        if (captured === undefined || captured === null) return;
        paper.add(captured.mediaRef.mediaId, { kind: 'signed', ...captured.mediaRef });
      },
    );
  };

  const reading = resolving > 0 || paper.pages.some((page) => page.stage === 'reading');
  return {
    runner,
    pages: paper.pages.length,
    reading,
    status: priceReadStatus(paper.pages, reading),
    take,
    again: paper.again,
    fit: (typed) => fits.get(compactModel(typed)),
  };
}

/** What to say of the photos: still reading, or what stopped a page. */
export function priceReadStatus(
  pages: readonly Pick<PaperPage<unknown>, 'stage'>[],
  reading: boolean,
): PriceReadStatus | null {
  const has = (stage: PaperPage<unknown>['stage']) => pages.some((page) => page.stage === stage);
  const say = (
    key: 'reading' | 'denied' | 'budget' | 'later' | 'unavailable' | 'empty',
    problem = true,
    again = false,
  ): PriceReadStatus => ({
    text: tn(`repair.prices.read.${key}`),
    problem,
    again,
  });
  if (reading) return say('reading', false);
  if (has('denied')) return say('denied');
  if (has('budget')) return say('budget');
  if (has('later')) return say('later', true, true);
  if (has('unavailable')) return say('unavailable', true, true);
  if (has('empty')) return say('empty');
  return null;
}

/** What a row in doubt says where its price is typed; null for a row read clearly. */
export function priceReadHint(row: PriceReadRow): string | null {
  if (row.doubt === null) return null;
  if (row.doubt === 'unclear' && row.readAmount !== null) {
    return tn('repair.prices.read.unclear', { amount: formatNumber(row.readAmount) });
  }
  return row.priceText === ''
    ? tn('repair.prices.read.noPrice')
    : tn('repair.prices.read.written', { text: row.priceText });
}

// ── the phone's list of what was read ──────────────────────────────────────────────────────────

/** One line read, as the phone lists it. */
export interface PriceReadItem {
  readonly key: string;
  readonly row: PriceReadRow;
  /** "Samsung Galaxy A12" (or the paper's words): what the price is for. */
  readonly phones: string;
  /** "Ganti LCD (KW) · Rp 450.000", with the paper's words where no name was found. */
  readonly detail: string;
  /** Saved by "Simpan": every detail found, nothing in doubt, not on the list already. */
  readonly ready: boolean;
  /** Why it is not saved as read; null for a ready one. */
  readonly why: string | null;
  /** What the paper says, for the form that completes it: the line, and the price read in doubt. */
  readonly note: string;
  /** The form's start for completing it by hand. */
  readonly draft: PriceDraft;
}

export interface PriceReadList extends PriceListRead {
  /** What still wants a look, in the paper's order. */
  readonly waiting: readonly PriceReadItem[];
  /** What "Simpan" saves, in the paper's order. */
  readonly ready: readonly PriceReadItem[];
  /** Saves every ready line; resolves how many were saved, undefined when nothing was. */
  readonly save: () => Promise<number | undefined>;
  /** Takes a line off the list: saved by hand, or not wanted. */
  readonly drop: (key: string) => void;
}

export function usePriceReadList(
  types: readonly PriceType[] | null,
  grades: readonly PriceType[] | null,
): PriceReadList {
  const runtime = useRepairRuntime();
  const [entries, setEntries] = useState<readonly PriceReadEntry[]>([]);
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(new Map());
  const [saves, setSaves] = useState(0);
  const photo = usePriceListRead(types, grades, (fresh) => setEntries((now) => [...now, ...fresh]));
  // The list as saved, so a line the list already prices is said instead of saved twice.
  const all = useRepairQuery<readonly PriceRow[]>(
    async (rt) =>
      entries.length === 0 ? [] : (await rt.query('priceList', { limit: MAX_PRICE_PAGE })).rows,
    `priceRead.all:${String(entries.length === 0)}:${String(saves)}`,
  );
  const saved = all.status === 'ready' ? all.data : [];

  const read = new Map<string, ReadPriceRow>(
    entries.map(({ key, row }) => [
      key,
      readPriceRow(row.cells, {
        types: types ?? [],
        grades: grades ?? [],
        storeColumn: false,
        strict: true,
        fit: photo.fit,
      }),
    ]),
  );
  const repeats = repeatedRows([
    ...saved.map((row) => ({
      id: row.id,
      read: { repairType: row.repairType, grade: row.grade, models: row.models },
    })),
    ...entries.map(({ key }) => ({ id: key, read: read.get(key)! })),
  ]);

  const items: PriceReadItem[] = entries.map(({ key, row }) => {
    const r = read.get(key)!;
    const repeat = repeats.get(key);
    // What the person still has to settle, named in one line; the form shows the detail.
    const unsettled = [
      r.repairType === null ? tn('repair.prices.read.part.type') : null,
      r.models.length === 0 || r.problems.models !== undefined
        ? tn('repair.prices.read.part.phone')
        : null,
      r.problems.grade !== undefined ? tn('repair.prices.read.part.grade') : null,
      r.amount === 0 ? tn('repair.prices.read.part.price') : null,
    ].filter((part) => part !== null);
    const why =
      refused.get(key) ??
      (repeat !== undefined
        ? tn('repair.prices.read.repeated', { model: repeat.model })
        : unsettled.length > 0
          ? tn('repair.prices.read.check', { parts: unsettled.join(', ') })
          : null);
    const title = priceTitle(
      r.repairType === null ? row.cells.type : priceTypeLabel(types, r.repairType),
      r.grade === null
        ? row.cells.grade === ''
          ? null
          : row.cells.grade
        : priceGradeLabel(grades, r.grade),
    );
    return {
      key,
      row,
      phones: row.cells.models === '' ? tn('repair.prices.read.noPhone') : row.cells.models,
      detail: r.amount > 0 ? `${title} · ${formatMoney(r.amount)}` : title,
      ready: why === null && r.ready && all.status === 'ready',
      why,
      note: [tn('repair.prices.read.onPaper', { text: row.written }), priceReadHint(row)]
        .filter((part) => part !== null)
        .join('\n'),
      draft: {
        repairType: r.repairType ?? '',
        models: r.models.filter((model) => model.brand !== ''),
        grade: r.grade,
        amount: r.amount,
        storeAmount: null,
      },
    };
  });
  const ready = items.filter((item) => item.ready);

  const save = async (): Promise<number | undefined> => {
    const sent = await photo.runner.run(async () => {
      const done = new Set<string>();
      const failed = new Map<string, string>();
      const rowOf = (item: PriceReadItem) => ({
        repairType: item.draft.repairType,
        models: read.get(item.key)!.models.map(({ brand, model }) => ({ brand, model })),
        grade: item.draft.grade,
        amount: item.draft.amount,
      });
      // Lines go in runs; a run refused is tried line by line, so one bad line holds up only itself.
      for (let at = 0; at < ready.length; at += MAX_PRICES_PER_SAVE) {
        const batch = ready.slice(at, at + MAX_PRICES_PER_SAVE);
        try {
          await runtime.run('savePrices', { rows: batch.map(rowOf) });
          for (const item of batch) done.add(item.key);
        } catch {
          for (const item of batch) {
            try {
              await runtime.run('savePrices', { rows: [rowOf(item)] });
              done.add(item.key);
            } catch (error) {
              failed.set(
                item.key,
                translateFailure(refusalKeyOf(error) ?? errorCodeOrUnexpected(error)),
              );
            }
          }
        }
      }
      setEntries((now) => now.filter((entry) => !done.has(entry.key)));
      setRefused((now) => new Map([...now, ...failed]));
      setSaves((n) => n + 1);
      return done.size;
    });
    return sent === undefined || sent === 0 ? undefined : sent;
  };

  return {
    ...photo,
    waiting: items.filter((item) => !item.ready),
    ready,
    save,
    drop: (key) => {
      setEntries((now) => now.filter((entry) => entry.key !== key));
      setSaves((n) => n + 1);
    },
  };
}
