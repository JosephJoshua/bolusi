// The margin check for the screens, the same on the phone and the PC: the owner's minimum margin
// and its form, how a row under it reads in Perlu dicek, the two answers to it (take the price that
// keeps the margin, or keep the price as it is), and naming the part a row watches when the one
// learned from servisan is wrong. Each app only draws them.
import { normalizeText } from '@bolusi/core';
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import {
  useActionRunner,
  useDoneNote,
  useSettledValue,
  type ActionRunner,
  type QueryState,
} from '../screen-kit/index.js';
import { INVENTORY_PERMISSION } from '../inventory/constants.js';

import { REPAIR_PERMISSION } from './constants.js';
import { tn } from './i18n.js';
import { MAX_PRICE_MARGIN } from './operations.js';
import { optionLabel } from './labels.js';
import { PRICE_PART_DAYS } from './price-margins.queries.js';
import type {
  PriceMarginRow,
  PricePart,
  PricePartChoice,
  PricePartRow,
} from './price-margins.queries.js';
import { priceGradeLabel, priceModelsText, priceTitle, priceTypeLabel } from './price-terms.js';
import type { PriceType } from './price-terms.js';
import { useRepairQuery, useRepairRuntime, type RepairRuntime } from './runtime.js';

export type { PriceMarginRow, PricePart, PricePartChoice, PricePartRow };
export { PRICE_PART_DAYS };

/** Whether this person sets the margin and answers its flags: changes the list and sees costs. */
export function checksMargins(may: (permissionId: string) => boolean): boolean {
  return may(REPAIR_PERMISSION.managePrices) && may(INVENTORY_PERMISSION.readCost);
}

/** The rows under the owner's minimum margin, null for whoever does not check them. */
export async function readPriceMargins(
  rt: RepairRuntime,
  now: number,
  days: number,
): Promise<readonly PriceMarginRow[] | null> {
  if (!checksMargins(rt.hasPermission)) return null;
  return (await rt.query('priceMargins', { since: now - days * 86_400_000 })).rows;
}

/** A row under the margin as Perlu dicek lists it: the row, and its repair and phones by name. */
export interface MarginFlag {
  readonly row: PriceMarginRow;
  /** "Ganti layar (Original)". */
  readonly title: string;
  /** "Samsung Galaxy A14". */
  readonly phones: string;
}

/** The rows under the margin with their names, null for whoever does not check them. */
export async function readMarginFlags(
  rt: RepairRuntime,
  now: number,
): Promise<readonly MarginFlag[] | null> {
  const rows = await readPriceMargins(rt, now, PRICE_PART_DAYS);
  if (rows === null) return null;
  if (rows.length === 0) return [];
  const { lists } = (await rt.query('intakeOptionSettings', {})).rows[0]!;
  const types = lists.repairTypes.map((type) => ({
    id: type.id,
    label: optionLabel('repairTypes', type),
  }));
  const grades = lists.grades.map((grade) => ({
    id: grade.id,
    label: optionLabel('grades', grade),
  }));
  return rows.map((row) => ({
    row,
    title: marginTitle(row, types, grades),
    phones: marginPhones(row),
  }));
}

/** Where a row's part comes from: "Dari 4 servisan", or "Dipilih" when someone named it. */
/** "Harga beli Rp 450.000", or that none was bought yet. */
export function costNote(cost: number | null): string {
  return cost === null
    ? tn('repair.prices.margin.noCost')
    : tn('repair.prices.margin.cost', { amount: formatMoney(cost) });
}

export function partSource(uses: number | null): string {
  return uses === null
    ? tn('repair.prices.margin.chosen')
    : tn('repair.prices.margin.learned', { count: uses });
}

/**
 * What an opened flag shows: the price now, what the part costs now, the margin left and the
 * minimum. The price that keeps the margin is on the button that takes it.
 */
export function marginFacts(
  row: PriceMarginRow,
): readonly { readonly label: string; readonly value: string }[] {
  return [
    { label: tn('repair.prices.margin.fact.price'), value: formatMoney(row.row.amount) },
    { label: tn('repair.prices.margin.fact.cost'), value: formatMoney(row.cost) },
    {
      label: tn('repair.prices.margin.fact.margin'),
      value: tn('repair.prices.margin.value', { percent: row.margin }),
    },
    {
      label: tn('repair.prices.margin.fact.minimum'),
      value: tn('repair.prices.margin.value', { percent: row.minimum }),
    },
  ];
}

/** The owner's minimum margin: undefined while read, null when none is set. */
export function usePriceMargin(reload = 0): number | null | undefined {
  const runtime = useRepairRuntime();
  const may = checksMargins(runtime.hasPermission);
  const query = useRepairQuery(
    async (rt) => (may ? (await rt.query('priceMargin', {})).rows[0]!.percent : null),
    `priceMargin:${String(may)}:${String(reload)}`,
  );
  return may && query.status === 'ready' ? query.data : undefined;
}

/** "Ganti layar (Original)", the row's repair as the list names it. */
export function marginTitle(
  row: PriceMarginRow,
  types: readonly PriceType[] | null,
  grades: readonly PriceType[] | null,
): string {
  return priceTitle(
    priceTypeLabel(types, row.row.repairType),
    priceGradeLabel(grades, row.row.grade),
  );
}

/** "Samsung Galaxy A14": the row's phones. */
export function marginPhones(row: PriceMarginRow): string {
  return priceModelsText(row.row.models);
}

/** Why the row is here, the margin against the owner's minimum: "Margin 17%, minimum 30%". */
export function marginDetail(row: PriceMarginRow): string {
  return tn('repair.prices.margin.detail', { margin: row.margin, minimum: row.minimum });
}

/** The part it watches and what it costs now: "LCD Galaxy A14 · beli Rp 430.000". */
export function marginPart(row: PriceMarginRow): string {
  return tn('repair.prices.margin.part', { part: row.partName, cost: formatMoney(row.cost) });
}

export interface MarginAnswers {
  readonly runner: ActionRunner;
  /** Saves the suggested price: the store's own when the row has one, else the list's. */
  readonly apply: (row: PriceMarginRow) => void;
  /** Keeps the price as it is at this cost: asked again only when the part costs more. */
  readonly keep: (row: PriceMarginRow) => void;
  readonly notice: string | null;
  readonly clearNotice: () => void;
}

export function useMarginAnswers(onDone?: () => void): MarginAnswers {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { note: notice, say: setNotice } = useDoneNote();
  const done = (message: string) => (result: unknown) => {
    if (result === undefined) return;
    setNotice(message);
    onDone?.();
  };
  return {
    runner,
    apply: (row) => {
      const amount = formatMoney(row.suggested);
      void runner
        .run(() =>
          row.row.storeAmount !== null
            ? runtime.run('setStorePrices', {
                prices: [{ priceId: row.id, amount: row.suggested }],
              })
            : runtime.run('savePrices', {
                rows: [
                  {
                    priceId: row.id,
                    repairType: row.row.repairType,
                    models: [...row.row.models],
                    grade: row.row.grade,
                    amount: row.suggested,
                  },
                ],
              }),
        )
        .then(done(tn('repair.prices.margin.applied', { amount })));
    },
    keep: (row) => {
      void runner
        .run(() => runtime.run('keepPriceCost', { priceId: row.id, cost: row.cost }))
        .then(done(tn('repair.prices.margin.kept')));
    },
    notice,
    clearNotice: () => setNotice(null),
  };
}

export interface PriceMarginForm {
  readonly runner: ActionRunner;
  /** As typed: digits only, at most two. Empty checks no margin. */
  readonly text: string;
  readonly setText: (typed: string) => void;
  /** The typed margin when valid: 1 to `MAX_PRICE_MARGIN`, or null for none. */
  readonly percent: number | null | undefined;
  readonly dirty: boolean;
  readonly save: (onSaved?: () => void) => void;
  readonly notice: string | null;
  readonly clearNotice: () => void;
}

/** undefined when the text is not a margin one may set. */
export function parseMargin(text: string): number | null | undefined {
  if (text === '') return null;
  const value = Number(text);
  return Number.isInteger(value) && value >= 1 && value <= MAX_PRICE_MARGIN ? value : undefined;
}

export function usePriceMarginForm(saved: number | null): PriceMarginForm {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [baseline, setBaseline] = useState(saved);
  const [text, setText] = useState(saved === null ? '' : String(saved));
  const { note: notice, say: setNotice } = useDoneNote();
  const percent = parseMargin(text);
  return {
    runner,
    text,
    setText: (typed) => {
      setNotice(null);
      setText(typed.replace(/\D/g, '').slice(0, 2));
    },
    percent,
    dirty: percent !== baseline,
    save: (onSaved) => {
      if (runner.busy || percent === undefined) return;
      if (percent === baseline) {
        onSaved?.();
        return;
      }
      void runner
        .run(() => runtime.run('setPriceMargin', { percent }))
        .then((result) => {
          if (result === undefined) return;
          setBaseline(percent);
          setNotice(tn('repair.prices.margin.saved'));
          onSaved?.();
        });
    },
    notice,
    clearNotice: () => setNotice(null),
  };
}

export interface PricePartPicker {
  readonly runner: ActionRunner;
  /** As typed; empty offers the parts that fit the row's phones. */
  readonly text: string;
  readonly setText: (typed: string) => void;
  /** The part the row watches now; null when it has none. */
  readonly current: QueryState<PricePart | null>;
  /** The parts to pick from. */
  readonly choices: QueryState<readonly PricePartChoice[]>;
  readonly retry: () => void;
  /**
   * Watch this part from now on, or none to learn it from servisan again. Said in a toast with
   * Batalkan, which puts back the part named before (or learning).
   */
  readonly choose: (
    part: { readonly id: string; readonly name: string } | null,
    onDone?: () => void,
  ) => void;
}

/**
 * Naming the part one row's margin watches. `onChanged` runs once the part is saved, and again when
 * Batalkan puts the earlier one back, so the screen behind reads the row again.
 */
export function usePricePartPicker(
  priceId: string,
  now: () => number,
  onChanged: () => void,
): PricePartPicker {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { say } = useDoneNote();
  const [text, setText] = useState('');
  const [reload, setReload] = useState(0);
  const typed = text.trim();
  const settled = useSettledValue(typed);
  const searchText = typed === '' ? '' : settled;
  const [since] = useState(() => now() - PRICE_PART_DAYS * 86_400_000);
  const current = useRepairQuery(
    async (rt) => (await rt.query('pricePart', { priceId, since })).rows[0] ?? null,
    `pricePart:${priceId}:${String(reload)}`,
  );
  const choices = useRepairQuery(
    async (rt) => (await rt.query('pricePartChoices', { priceId, text: searchText })).rows,
    `pricePartChoices:${priceId}:${searchText}:${String(reload)}`,
  );
  // The part someone named before, which Batalkan puts back; null when it was learned.
  const named =
    current.status === 'ready' && current.data !== null && current.data.uses === null
      ? current.data.itemId
      : null;
  return {
    runner,
    text,
    setText,
    current,
    choices,
    retry: () => setReload((n) => n + 1),
    choose: (part, onDone) => {
      const itemId = part?.id ?? null;
      if (runner.busy) return;
      if (itemId === named) {
        onDone?.();
        return;
      }
      void runner
        .run(() => runtime.run('setPricePart', { priceId, itemId }))
        .then((result) => {
          if (result === undefined) return;
          setReload((n) => n + 1);
          say(
            part === null
              ? tn('repair.prices.margin.learnSet')
              : tn('repair.prices.margin.partSet', { part: part.name }),
            async () => {
              await runtime.run('setPricePart', { priceId, itemId: named });
              onChanged();
            },
            [priceId],
          );
          onChanged();
          onDone?.();
        });
    },
  };
}

/** A price row as the part picker and the parts list name it. */
export interface PricePartTarget {
  readonly id: string;
  /** "Ganti layar (Original)". */
  readonly title: string;
  /** "Samsung Galaxy A14". */
  readonly phones: string;
}

/** One row of the parts list: the row named, and the part it watches (null: none yet). */
export interface PricePartListRow extends PricePartTarget {
  /** What this store charges for the repair. */
  readonly price: number;
  readonly part: PricePart | null;
}

export interface PricePartList {
  readonly query: QueryState<readonly PricePartListRow[]>;
  /** As typed: narrows the rows by repair, phone or part. */
  readonly text: string;
  readonly setText: (typed: string) => void;
  /** The rows the text leaves, by repair then phones. */
  readonly shown: readonly PricePartListRow[];
  readonly reload: () => void;
}

function partRank(part: PricePart | null): number {
  if (part === null) return 2;
  return part.uses === null ? 1 : 0;
}

/** Every row of the list with the part its margin watches, for the owner to look over and change. */
export function usePricePartList(now: () => number): PricePartList {
  const [reload, setReload] = useState(0);
  const [text, setText] = useState('');
  const [since] = useState(() => now() - PRICE_PART_DAYS * 86_400_000);
  const query = useRepairQuery(
    async (rt) => {
      const rows = (await rt.query('priceParts', { since })).rows;
      const { lists } = (await rt.query('intakeOptionSettings', {})).rows[0]!;
      const types = lists.repairTypes.map((type) => ({
        id: type.id,
        label: optionLabel('repairTypes', type),
      }));
      const grades = lists.grades.map((grade) => ({
        id: grade.id,
        label: optionLabel('grades', grade),
      }));
      return (
        rows
          .map((row) => ({
            id: row.id,
            title: priceTitle(
              priceTypeLabel(types, row.row.repairType),
              priceGradeLabel(grades, row.row.grade),
            ),
            phones: priceModelsText(row.row.models),
            price: row.row.amount,
            part: row.part,
          }))
          // Parts learned from servisan come first, to be looked over; then the parts someone
          // chose, then the prices with no part yet.
          .sort(
            (a, b) =>
              partRank(a.part) - partRank(b.part) ||
              a.title.localeCompare(b.title) ||
              a.phones.localeCompare(b.phones),
          )
      );
    },
    `priceParts:${String(reload)}`,
  );
  const words = normalizeText(text)
    .split(' ')
    .filter((word) => word !== '');
  const rows = query.status === 'ready' ? query.data : [];
  const shown =
    words.length === 0
      ? rows
      : rows.filter((row) => {
          const haystack = normalizeText(`${row.title} ${row.phones} ${row.part?.partName ?? ''}`);
          return words.every((word) => haystack.includes(word));
        });
  return { query, text, setText, shown, reload: () => setReload((n) => n + 1) };
}
