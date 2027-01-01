// The price list at intake, the same on the phone and the PC: once the phone and its repairs are
// known, each repair the list prices gets its line, which the counter may raise or take out. The
// list's total is the floor `openTicket` keeps a priced servisan to; a discount line goes below it.
import { formatMoney } from '@bolusi/i18n';
import { useEffect, useMemo } from 'react';

import { SALES_PERMISSION } from '../sales/constants.js';
import { useSettledValue } from '../screen-kit/settled.js';

import { gradeChoices, type IntakeOptionLists } from './intake-options.js';
import type { IntakeDraft, PriceKind, QuoteLineDraft } from './flows.js';
import { tn } from './i18n.js';
import { repricedParts } from './install-job.js';
import { pickedRepairTypeLabel } from './labels.js';
import {
  listFloor,
  listedLines,
  sameLines,
  withListedLines,
  withMarks,
  type ListedLine,
  type PickedRepair,
} from './listed-quote.js';
import { useRepairRuntime, useRepairQuery } from './runtime.js';
import type { ItemRow } from '../inventory/queries.js';
import type { QueryState } from '../screen-kit/query-state.js';

export interface ListedQuote {
  /** What the list asks for the picked repairs; 0 when it prices none of them. */
  readonly floor: number;
  /** The list's price for each repair it prices, by `type|grade` (a line's `listed`). */
  readonly listed: ReadonlyMap<string, ListedLine>;
}

const NOTHING: ListedQuote = { floor: 0, listed: new Map() };

/** The picked repairs, named as the servisan will name them. A claim is free: the list stays out. */
export function pickedRepairs(
  draft: Pick<IntakeDraft, 'repairTypes' | 'grades' | 'claimOf'>,
  options: Pick<IntakeOptionLists, 'repairTypes' | 'grades'>,
): PickedRepair[] {
  if (draft.claimOf !== null) return [];
  return options.repairTypes.flatMap((type) => {
    if (!draft.repairTypes.includes(type.id)) return [];
    const graded = gradeChoices(type, options.grades).length > 0;
    return [
      {
        repairType: type.id,
        grade: graded ? (draft.grades[type.id] ?? null) : null,
        title: pickedRepairTypeLabel(type, draft.grades, options.grades),
        graded,
      },
    ];
  });
}

/**
 * What each item costs this customer (null: a new one) by its Jual price here, null for one without;
 * null while it is read.
 */
export function useJualOf(
  items: readonly string[],
  customerId: string | null,
): ReadonlyMap<string, number | null> | null {
  const itemIds = [...new Set(items)].sort();
  const prices = useRepairQuery(
    async (rt): Promise<ReadonlyMap<string, number | null> | null> => {
      if (itemIds.length === 0) return null;
      const sales = rt.sales;
      // Without them each part is priced by hand, and the server holds it to its Jual price.
      if (sales === undefined || !sales.hasPermission(SALES_PERMISSION.read)) {
        return new Map(itemIds.map((id) => [id, null]));
      }
      const [rows, categories, terms] = await Promise.all([
        sales.query('itemPrices', { itemIds }),
        sales.query('priceCategories', {}),
        customerId === null ? null : sales.query('customerTerms', { customerIds: [customerId] }),
      ]);
      const categoryId =
        terms?.rows[0]?.categoryId ?? categories.rows.find((category) => category.isUmum)?.id;
      return new Map(
        rows.rows.map((row) => [
          row.itemId,
          row.prices.find((price) => price.categoryId === categoryId)?.price ?? null,
        ]),
      );
    },
    `jualOf:${customerId ?? ''}:${itemIds.join(',')}`,
  );
  return prices.status === 'ready' ? prices.data : null;
}

/** What a list of parts says under each while one is picked to sell; undefined when none is sold. */
export function useJualNotes(
  parts: QueryState<{ readonly fitting: readonly ItemRow[]; readonly rest: readonly ItemRow[] }>,
  sellTo: string | null | undefined,
): ((row: ItemRow) => string) | undefined {
  const shown =
    sellTo === undefined || parts.status !== 'ready'
      ? []
      : [...parts.data.fitting, ...parts.data.rest].map((row) => row.id);
  const prices = useJualOf(shown, sellTo ?? null);
  const maySee = useRepairRuntime().sales?.hasPermission(SALES_PERMISSION.read) === true;
  if (sellTo === undefined || !maySee) return undefined;
  return (row) => {
    const price = prices?.get(row.id);
    if (price === undefined) return '';
    return price === null ? tn('repair.price.noJual') : formatMoney(price);
  };
}

/** Keeps each part an installation sells at its Jual price, for the customer it is for. */
function useJualPrices(
  draft: IntakeDraft,
  setDraft: (change: (draft: IntakeDraft) => IntakeDraft) => void,
): void {
  const { customer, lines } = draft;
  const read = useJualOf(
    lines.flatMap((line) => line.part?.itemId ?? []),
    customer.kind === 'existing' ? customer.customerId : null,
  );
  useEffect(() => {
    if (read === null) return;
    setDraft((current) => {
      const repriced = repricedParts(current.lines, read);
      return repriced === current.lines ? current : { ...current, lines: [...repriced] };
    });
    // Picking the same part again changes the lines, not what was read.
  }, [read, lines, setDraft]);
}

/** What a line is held to: its list price, or the Jual price of the part it sells. */
export function askedPrice(
  line: QuoteLineDraft,
  listed: ReadonlyMap<string, ListedLine>,
): { readonly amount: number; readonly of: 'list' | 'jual' } | null {
  const price = line.part?.price ?? null;
  if (price !== null) return { amount: price, of: 'jual' };
  const row = line.listed === undefined ? undefined : listed.get(line.listed);
  return row === undefined ? null : { amount: row.amount, of: 'list' };
}

/**
 * What to say under a line whose amount is not the price it is held to, and whether it is below it;
 * null while it is at it. Rp 0 on a list line is a price still to come (checked first), not a lower one.
 */
export function askedPriceNote(
  line: QuoteLineDraft,
  listed: ReadonlyMap<string, ListedLine>,
  mayDiscount: boolean,
): {
  readonly amount: number;
  /** How far under it the line is; 0 when it is not. */
  readonly short: number;
  readonly below: boolean;
  readonly text: string;
} | null {
  const asked = askedPrice(line, listed);
  if (asked === null || line.amount === asked.amount) return null;
  const below = line.amount < asked.amount && (line.amount > 0 || asked.of === 'jual');
  const key = !below ? 'above' : mayDiscount ? 'below' : 'belowAsk';
  return {
    amount: asked.amount,
    short: below ? asked.amount - line.amount : 0,
    below,
    text: tn(ASKED_PRICE_KEY[asked.of][key], { amount: formatMoney(asked.amount) }),
  };
}

const ASKED_PRICE_KEY = {
  list: {
    above: 'repair.price.listed',
    below: 'repair.price.belowListed',
    belowAsk: 'repair.price.belowListedAsk',
  },
  jual: {
    above: 'repair.price.jual',
    below: 'repair.price.belowJual',
    belowAsk: 'repair.price.belowJualAsk',
  },
} as const;

/**
 * The kinds a line may be: an installation's sparepart is picked from Barang, never typed. One typed
 * before the installation was picked keeps its kind, so it can be changed.
 */
export function lineKinds(
  kinds: readonly PriceKind[],
  line: QuoteLineDraft,
  installs: boolean,
): readonly PriceKind[] {
  return installs && line.kind !== 'part' ? kinds.filter((kind) => kind !== 'part') : kinds;
}

/**
 * Keeps the draft's lines filled from the list as the phone, its repairs and their grades change,
 * and gives the floor the price step checks.
 */
export function useListedQuote(
  draft: IntakeDraft,
  setDraft: (change: (draft: IntakeDraft) => IntakeDraft) => void,
  options: IntakeOptionLists,
  /** The store's own lists are read (or cannot be), rather than the built-in ones standing in. */
  optionsRead: boolean,
): ListedQuote {
  useJualPrices(draft, setDraft);
  const brand = useSettledValue(draft.device.brand.trim());
  const model = useSettledValue(draft.device.model.trim());
  const { repairTypes, grades, claimOf } = draft;
  const picked = useMemo(
    () => pickedRepairs({ repairTypes, grades, claimOf }, options),
    [repairTypes, grades, claimOf, options],
  );
  const prices = useRepairQuery(
    async (rt) =>
      model === '' || picked.length === 0
        ? []
        : (await rt.query('pricesForModels', { models: [{ brand, model }] })).rows,
    `intakePrices:${brand}\u0000${model}\u0000${String(picked.length > 0)}`,
  );
  const rows = prices.status === 'ready' ? prices.data : null;

  const quote = useMemo((): ListedQuote => {
    if (rows === null) return NOTHING;
    const lines = listedLines(rows, picked);
    return { floor: listFloor(lines), listed: new Map(lines.map((l) => [l.key, l])) };
  }, [rows, picked]);

  useEffect(() => {
    // Until both lists are read the lines stay as they are, so a slow read never drops a line.
    if (rows === null || !optionsRead) return;
    setDraft((current) => {
      const { lines: marked, unlisted } = withMarks(current.lines, current.unlisted, quote.listed);
      const wanted = [...quote.listed.values()].filter((line) => !unlisted.includes(line.key));
      const lines = withListedLines(marked, wanted);
      return sameLines(lines, current.lines) && unlisted.length === current.unlisted.length
        ? current
        : { ...current, lines, unlisted: [...unlisted] };
    });
  }, [rows, quote, setDraft, optionsRead]);

  return quote;
}
