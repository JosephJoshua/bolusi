// "Potongan dari harga Umum", the same on the phone and the PC: how far under Umum each price
// category buys the goods of each item category (pricing.ts). New items follow it at once, and an
// item with a price of its own keeps that. The main owner sets it; each app only draws it.
import { formatMoney, formatNumber } from '@bolusi/i18n';
import { useState } from 'react';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';

import { categoryName } from './category-settings.js';
import { MAX_ITEM_CATEGORIES_PER_SAVE, MAX_RULE_PERCENT, SALES_PERMISSION } from './constants.js';
import { tsales } from './i18n.js';
import { underUmum } from './pricing.js';
import type { PriceCategoryRow, PriceRuleCostRow, PriceRuleRow } from './queries.js';
import { useSalesQuery, useSalesRuntime, type SalesRuntime } from './runtime.js';

/** Whether this person sets the rules (the main owner, with the price list). */
export function managesPriceRules(runtime: Pick<SalesRuntime, 'hasPermission'>): boolean {
  return runtime.hasPermission(SALES_PERMISSION.setPrices);
}

/** An item category's rules, and the items a percent would sell under what they cost here. */
export interface PriceRuleLine extends PriceRuleRow {
  /** Each item with a cost, and the smallest percent that sells it under that cost. */
  readonly belowFrom: PriceRuleCostRow['belowFrom'];
}

/** Every item category with its rules, kept live; a new `retry` reads them again. */
export function usePriceRules(retry = 0): QueryState<readonly PriceRuleLine[]> {
  return useSalesQuery(
    async (rt) => {
      const rules = await rt.query('priceRules', {});
      // Only for people who may see buy prices: the rest are never told what is under cost.
      const costs = rt.hasPermission(INVENTORY_PERMISSION.readCost)
        ? (await rt.query('priceRuleCosts', {})).rows
        : [];
      const below = new Map(costs.map((row) => [row.itemCategoryId, row.belowFrom] as const));
      return rules.rows.map((row) => ({ ...row, belowFrom: below.get(row.itemCategoryId) ?? [] }));
    },
    `priceRules:${String(retry)}`,
  );
}

/** A price category's rules in short: "15%" or "10% sampai 15%", and on how much of the goods. */
export function rulesSummary(
  rows: readonly PriceRuleLine[],
  categoryId: string,
): { readonly value: string; readonly reach: string } | null {
  const percents = rows.flatMap((row) => row.percents.get(categoryId) ?? []);
  if (percents.length === 0) return null;
  const least = Math.min(...percents);
  const most = Math.max(...percents);
  return {
    value:
      least === most
        ? tsales('sales.rules.percent', { percent: most })
        : tsales('sales.rules.range', { from: least, to: most }),
    reach:
      percents.length === rows.length
        ? tsales('sales.rules.every')
        : tsales('sales.rules.count', { count: percents.length, total: rows.length }),
  };
}

export interface PriceRuleField {
  readonly itemCategoryId: string;
  readonly name: string;
  /** "1.204 barang", or "12 jasa". */
  readonly items: string;
  /** The percent as typed, digits only; empty: Umum's price. */
  readonly text: string;
  /** What the percent comes to on one of its items; null with no percent or no priced item. */
  readonly example: { readonly name: string; readonly prices: string } | null;
  /** Some of its items would sell under what they cost here: the warning, else null. */
  readonly belowCost: string | null;
}

export interface PriceRulesForm {
  readonly runner: ActionRunner;
  readonly fields: readonly PriceRuleField[];
  readonly setText: (itemCategoryId: string, text: string) => void;
  /** The percent typed for every item category, else the one they all have; empty when they differ. */
  readonly all: string;
  readonly setAll: (text: string) => void;
  /** Puts that percent in every field, nothing saved yet; null while it would change none. */
  readonly applyAll: (() => void) | null;
  readonly dirty: boolean;
  /** A percent typed for all but not applied yet, which a save would leave out; else null. */
  readonly hint: string | null;
  readonly ready: boolean;
  /** Saves the item categories that changed; `onDone` gets the notice. */
  readonly save: (onDone: (notice: string) => void) => void;
}

/** The digits typed, or null when they pass the most a rule may take off. */
function digitsOf(text: string): string | null {
  const digits = text.replace(/\D/g, '').replace(/^0+/, '');
  return Number(digits) > MAX_RULE_PERCENT ? null : digits;
}

/** "LCD Poco M5 akan dijual di bawah modal.", or how many more besides. */
function belowCostText(row: PriceRuleLine, percent: number): string | null {
  const below = row.belowFrom.filter((item) => item.percent <= percent);
  const [first] = below;
  if (first === undefined) return null;
  return below.length === 1
    ? tsales('sales.rules.belowCostOne', { item: first.name })
    : tsales('sales.rules.belowCost', {
        item: first.name,
        count: formatNumber(below.length - 1),
      });
}

/** The main owner's form for one price category's rules, one percent per item category. */
export function usePriceRulesForm(
  category: Pick<PriceCategoryRow, 'id' | 'name'>,
  rows: readonly PriceRuleLine[],
): PriceRulesForm {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const [typed, setTyped] = useState<ReadonlyMap<string, string>>(new Map());
  const [typedAll, setTypedAll] = useState<string | null>(null);
  const savedOf = (row: PriceRuleLine): string => String(row.percents.get(category.id) ?? '');
  const textOf = (row: PriceRuleLine): string => typed.get(row.itemCategoryId) ?? savedOf(row);

  const fields = rows.map((row): PriceRuleField => {
    const text = textOf(row);
    const percent = text === '' ? null : Number(text);
    return {
      itemCategoryId: row.itemCategoryId,
      name: row.name ?? tsales('sales.rules.uncategorised'),
      items: tsales(row.service ? 'sales.rules.services' : 'sales.rules.items', {
        count: formatNumber(row.items),
      }),
      text,
      example:
        percent === null || row.example === null
          ? null
          : {
              name: row.example.name,
              prices: tsales('sales.rules.example', {
                umum: formatMoney(row.example.umum),
                price: formatMoney(underUmum(row.example.umum, percent)),
              }),
            },
      belowCost: percent === null ? null : belowCostText(row, percent),
    };
  });
  const changed = rows.filter((row) => textOf(row) !== savedOf(row));
  const first = fields[0]?.text ?? '';
  const waiting = typedAll !== null && fields.some((field) => field.text !== typedAll);

  return {
    runner,
    fields,
    setText: (itemCategoryId, text) => {
      const digits = digitsOf(text);
      if (digits === null) return;
      setTyped((current) => new Map(current).set(itemCategoryId, digits));
      setTypedAll(null);
    },
    all: typedAll ?? (fields.every((field) => field.text === first) ? first : ''),
    setAll: (text) => {
      const digits = digitsOf(text);
      if (digits === null) return;
      // Emptied again over fields that differ, there is nothing to apply; over one percent they all
      // have, it takes that off.
      setTypedAll(digits === '' && fields.some((field) => field.text !== first) ? null : digits);
    },
    applyAll: waiting
      ? () => {
          setTyped(new Map(rows.map((row) => [row.itemCategoryId, typedAll] as const)));
          setTypedAll(null);
        }
      : null,
    dirty: changed.length > 0 || waiting,
    hint: waiting ? tsales('sales.rules.applyFirst') : null,
    ready: changed.length > 0 && !waiting,
    save: (onDone) => {
      if (changed.length === 0 || waiting) return;
      const rules = changed.map((row) => ({
        itemCategoryId: row.itemCategoryId,
        rules: [
          { categoryId: category.id, percent: textOf(row) === '' ? null : Number(textOf(row)) },
        ],
      }));
      void runner
        .run(async () => {
          for (let at = 0; at < rules.length; at += MAX_ITEM_CATEGORIES_PER_SAVE) {
            await runtime.run('setPriceRules', {
              rules: rules.slice(at, at + MAX_ITEM_CATEGORIES_PER_SAVE),
            });
          }
          return true;
        })
        .then((result) => {
          if (result !== undefined) {
            onDone(tsales('sales.rules.saved', { name: categoryName(category) }));
          }
        });
    },
  };
}
