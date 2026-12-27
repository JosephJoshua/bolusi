// The figures the assistant can count, as a model reads them, and one query of the catalog as a model
// writes it: Tanya AI's `count` tool (ask-tools.ts) and the nightly look (look.ts) share both.
import {
  AI_BREAKDOWNS,
  AI_FILTERS,
  AI_MEASURES,
  MeasureReq,
  type AiBreakdown,
  type AiFilter,
  type AiMeasure,
} from '@bolusi/schemas';
import { z } from 'zod';

import { measureBreakdowns, measureFilters, measureIsSnapshot } from './catalog.js';

/** What each measure counts, as the model reads it. */
const MEASURE_TEXT: Readonly<Record<AiMeasure, string>> = {
  'repair.received': 'number of repair jobs (servisan) taken in at the counter',
  'repair.returned': 'number of repaired phones handed back to the customer',
  'repair.cancelled':
    'number of repair jobs called off (batal), without those that could not be repaired',
  'repair.unrepairable':
    'number of repair jobs closed because the phone could not be repaired (tidak bisa diperbaiki), by the day it was marked',
  'money.payments': 'rupiah paid by customers, every method (cash, transfer, QRIS, card)',
  'money.refunds': 'rupiah refunded to customers',
  'money.costs':
    'rupiah the stores spent from Kas on running costs (Biaya toko: electricity, fuel, meals, supplies, paying outside technicians). It leaves out staff pay (staff_pay), what the bank keeps (money.bankFees) and supplier bills',
  'money.bankFees':
    'rupiah the banks kept: fees on QRIS, card (EDC) and transfer payments and charges on moving money, both called Biaya bank. Bolusi counts these by itself every night, so nobody records them as Biaya toko: that would count them twice',
  'money.income': 'rupiah of other money in that is not a customer payment (scrap sold, cashback)',
  'inventory.used':
    'number of spare parts used in repairs (taken out of stock, less those put back)',
  'repair.open':
    'number of customer phones in the store (taken in and not yet handed back, released or lost; cancelled ones waiting to be collected included, those at an outside technician not)',
  'inventory.stock': "number of spare parts on hand in the stores' usable stock",
  'purchasing.bought':
    "rupiah of supplier bills (parts bought plus delivery charges), by the bill's date",
  'money.cash': "rupiah of cash in the stores' cash drawers (laci), by each drawer's book",
  'money.owed':
    'rupiah customers still owe the stores (belum lunas, Bayar nanti, bon); it grows when a phone is handed back unpaid',
  'purchasing.owed': 'rupiah still owed to suppliers on their bills (utang ke supplier)',
  'purchasing.overdue': 'rupiah owed to suppliers on bills already past their due date',
  'repair.late':
    "number of repair jobs late: unfinished in the shop longer than the store's late limit (not those waiting for a part)",
  'inventory.low':
    "number of spare parts running low: usable stock below the store's minimum (the owner's number, else about a week of use)",
  'inventory.slow':
    'number of slow items (barang tidak bergerak): parts still on the shelf with nothing taken, sold, received or sent for 90 days',
  'money.profit':
    'rupiah of profit (laba rugi): repairs charged less discounts, other income, less parts used at average buy price, store costs, pay and commission when paid, stock written off at counts and cash short; negative is a loss',
  'inventory.unpriced':
    'number of spare parts counted in profit whose buy price is not entered yet, so the profit is not complete',
  'purchasing.gudangOwed':
    "rupiah each store still owes the business's Gudang (warehouse) for parts sent at harga kirim, less what it paid (Bayar ke Gudang); negative means paid ahead",
  'inventory.owedToGudang':
    'rupiah every store still owes this Gudang (the stores of the asker that are a Gudang) for parts it sent at harga kirim, less what they paid it, by owing store; negative means paid ahead',
};

/** What each breakdown splits a measure by, as the model reads it. */
const BREAKDOWN_TEXT: Readonly<Record<AiBreakdown, string>> = {
  total: 'one figure',
  store: 'per store',
  day: 'per store day',
  technician: 'per technician',
  brand: 'per phone brand',
  category: 'per cost or income category',
  item: 'per spare part',
  supplier: 'per supplier',
  account: 'per cash drawer, or per bank, QRIS or card account',
  line: 'per profit line (income, parts cost, store costs, pay, stock and cash differences)',
};

/** What each filter narrows to, as the model reads it. */
const FILTER_TEXT: Readonly<Record<AiFilter, string>> = {
  brand: 'phone brand, e.g. "Samsung"',
  model: 'phone model words, e.g. "A55" or "iPhone 11"',
  technician: "technician's name",
  part: 'spare part name words, e.g. "LCD iPhone 11"',
  supplier: "supplier's name",
};

/** One catalog query as the model writes it, before the server checks it fits (plannedQueries). */
export const PlanQuery = z
  .object({
    measure: z.enum(AI_MEASURES),
    from: z.string(),
    to: z.string(),
    by: z.enum(AI_BREAKDOWNS),
    storeIds: z.array(z.string()).nullable(),
    filter: z
      .object({
        brand: z.string().nullable(),
        model: z.string().nullable(),
        technician: z.string().nullable(),
        part: z.string().nullable(),
        supplier: z.string().nullable(),
      } satisfies Record<AiFilter, unknown>)
      .strict()
      .nullable(),
  })
  .strict();
export type PlanQuery = z.infer<typeof PlanQuery>;

/** {@link PlanQuery} as the model is told to write it. */
export const PLAN_QUERY_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['measure', 'from', 'to', 'by', 'storeIds', 'filter'],
  properties: {
    measure: { type: 'string', enum: [...AI_MEASURES] },
    from: { type: 'string' },
    to: { type: 'string' },
    by: { type: 'string', enum: [...AI_BREAKDOWNS] },
    storeIds: { type: ['array', 'null'], items: { type: 'string' } },
    filter: {
      type: ['object', 'null'],
      additionalProperties: false,
      required: [...AI_FILTERS],
      properties: Object.fromEntries(
        AI_FILTERS.map((name) => [name, { type: ['string', 'null'] }]),
      ),
    },
  },
};

export function parseJson<T>(schema: z.ZodType<T>, text: string): T {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('the reply is not JSON');
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`${issue?.path.join('.') ?? 'reply'}: ${issue?.message ?? 'does not fit'}`);
  }
  return parsed.data;
}

/** The catalog as the model reads it: each measure with its breakdowns and filters, then the filters. */
export function catalogText(): { readonly measures: string; readonly filters: string } {
  const measures = AI_MEASURES.map((id) => {
    const filters = measureFilters(id);
    return `- ${id}: ${MEASURE_TEXT[id]}${
      measureIsSnapshot(id) ? ' (at the end of "to"; "from" is ignored)' : ''
    }; by ${measureBreakdowns(id)
      .map((by) => `"${by}" (${BREAKDOWN_TEXT[by]})`)
      .join(
        ', ',
      )}${filters.length === 0 ? '' : `; filter ${filters.map((name) => `"${name}"`).join(', ')}`}`;
  }).join('\n');
  const filters = AI_FILTERS.map((name) => `- ${name}: ${FILTER_TEXT[name]}`).join('\n');
  return { measures, filters };
}

/** The plan's queries the catalog will take; one that does not fit is dropped. */
export function plannedQueries(plan: { readonly queries: readonly PlanQuery[] }): MeasureReq[] {
  return plan.queries.flatMap((query) => {
    const filter = Object.fromEntries(
      Object.entries(query.filter ?? {}).filter(
        ([, value]) => value !== null && value.trim() !== '',
      ),
    );
    const parsed = MeasureReq.safeParse({
      measure: query.measure,
      from: query.from,
      to: query.to,
      by: query.by,
      ...(query.storeIds === null || query.storeIds.length === 0
        ? {}
        : { storeIds: query.storeIds }),
      ...(Object.keys(filter).length === 0 ? {} : { filter }),
    });
    // A breakdown or filter its measure does not take (parts per technician) is dropped like any
    // misfit, rather than counted without it.
    return parsed.success &&
      measureBreakdowns(parsed.data.measure).includes(parsed.data.by) &&
      Object.keys(parsed.data.filter ?? {}).every((name) =>
        measureFilters(parsed.data.measure).includes(name as AiFilter),
      )
      ? [parsed.data]
      : [];
  });
}
