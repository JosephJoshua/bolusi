// Perkiraan uang as Tanya AI reads it (docs/ai.md, "Perkiraan uang"): the same count the page shows
// (reports/ahead.ts), and what one more payment would do to it, so "boleh saya ambil 5 juta?" is
// answered from the books. The model words it; every figure and every step is the server's.
import {
  FORECAST_DAYS,
  FORECAST_WEEKS_MIN,
  addDays,
  saidAtLeast,
  saidAtMost,
  type Forecast,
} from '@bolusi/modules/money';
import { AHEAD_PERMISSIONS } from '@bolusi/modules/repair';
import { AHEAD_SAFE_MAX, storeDayOf } from '@bolusi/schemas';
import { z } from 'zod';

import { aheadStores, countAhead } from '../reports/ahead.js';
import { day, tool, ToolRefusal } from './tool-kit.js';

/** The most payments to come told at once. */
const COMING_TOLD = 12;

const COMING_WHAT = {
  bill: 'tagihan supplier',
  salary: 'gaji',
  thr: 'THR',
  recurring: 'biaya rutin',
  loan: 'cicilan pinjaman',
  tax: 'PPh final',
  outside: 'servis di luar',
} as const;

/** What a step asks of the owner, for the model to say in its own words. */
const STEP: Readonly<Record<string, string>> = {
  pickup: 'contact customers whose finished phone is not collected and not fully paid',
  owing: 'collect what customers owe (bon)',
  bill: 'ask this supplier to wait until the day given',
  owner: 'the owner holds off taking money for themselves until the day given',
  stock: 'hold off buying goods that are not urgent until the day given',
  idle: 'sell or move goods that have not moved for 90 days (at buy price; takes long)',
};

function told({ lowest, short }: Pick<Forecast, 'lowest' | 'short'>) {
  return {
    lowestDay: lowest.day,
    ...(lowest.left < 0
      ? { missingThatDayRp: saidAtMost(-lowest.left) }
      : { leftThatDayRp: saidAtLeast(lowest.left) }),
    ...(short === null
      ? { enough: true }
      : {
          enough: false,
          belowSafeLimitFrom: short.day,
          belowSafeLimitByRp: saidAtMost(short.gap),
        }),
  };
}

export const AHEAD_TOOLS = {
  cash_forecast: tool({
    description: `Perkiraan uang: the money expected over the next ${String(FORECAST_DAYS)} days in every drawer and account, the day it is lowest and why, the bills, pay, THR and Biaya rutin to come, and what the owner can do. With payRp: what paying, buying or taking that much more on a day would do. For the owner only. Use it for "uang cukup?", "bisa bayar gaji?", "boleh ambil uang?", "sanggup beli?".`,
    args: z.object({
      storeId: z.string().optional().describe('only this store; leave out for the whole business'),
      payRp: z
        .number()
        .int()
        .min(1)
        .max(AHEAD_SAFE_MAX)
        .optional()
        .describe('rupiah they think of paying, spending or taking'),
      payOn: day.optional().describe('the day of payRp; leave out for today'),
    }),
    private: true,
    look: () => ({ kind: 'ahead' }),
    async run({ storeId, payRp, payOn }, { db, person, now }) {
      const readable = await aheadStores(person.readable);
      const storeIds = storeId === undefined ? readable : [storeId];
      if (storeIds.length === 0 || !storeIds.every((id) => readable.includes(id))) {
        throw new ToolRefusal('Only an owner who keeps the books of this store may read this.');
      }
      const today = storeDayOf(now);
      const paidOn = payOn ?? today;
      if (paidOn < today || paidOn > addDays(today, FORECAST_DAYS)) {
        throw new ToolRefusal(`payOn must be within ${String(FORECAST_DAYS)} days from today.`);
      }
      const every = await db.selectFrom('stores').select(['id', 'name']).execute();
      const names = new Map(every.map((one) => [one.id, one.name]));
      const { forecast, afterPaying, body } = await countAhead(db, {
        tenantId: person.tenantId,
        storeIds,
        now,
        whole: every.every((one) => storeIds.includes(one.id)),
      });
      const coming = body.coming.map((one) => ({
        what: COMING_WHAT[one.kind],
        ...(one.name === null ? {} : { name: one.name }),
        ...(one.kind === 'salary' || one.kind === 'thr' ? { people: one.count } : {}),
        due: one.dueOn,
        ...(one.dueOn < today ? { overdue: true } : {}),
        amountRp: one.amount,
        ...(one.storeId === null ? {} : { store: names.get(one.storeId) ?? '' }),
      }));
      return {
        result: {
          estimateReady: body.ready,
          ...(body.ready
            ? { note: 'an estimate, not a certainty: say "diperkirakan"' }
            : {
                note: `Fewer than ${String(FORECAST_WEEKS_MIN)} full weeks of records: no money to come is estimated, only what must be paid is counted. Say so.`,
                weeksOfRecords: body.weeks,
              }),
          stores: storeIds.map((id) => names.get(id) ?? ''),
          moneyNowRp: body.money.drawers + body.money.accounts,
          inDrawersRp: body.money.drawers,
          inAccountsRp: body.money.accounts,
          ...(body.unset.length === 0
            ? {}
            : { accountsWithNoTrueBalance: body.unset.map((one) => one.name) }),
          safeLimitRp: body.whole ? body.settings.safe : null,
          ...told(forecast),
          ...(body.short === null ? { canBeUsedRp: saidAtLeast(body.spare) } : {}),
          goesOutUntilLowest: body.causes.map((one) => ({
            what: one.kind,
            amountRp: saidAtMost(one.amount),
          })),
          usualWeekRp:
            body.week === null
              ? null
              : {
                  moneyIn: saidAtLeast(body.week.income),
                  dailyCosts: saidAtMost(body.week.costs),
                  buyingGoods: saidAtMost(body.week.stock),
                  takenByOwner: saidAtMost(body.week.owner),
                },
          ...(payRp === undefined
            ? {}
            : { ifTheyPay: { amountRp: payRp, on: paidOn, ...told(afterPaying(payRp, paidOn)) } }),
          toPay: {
            totalRp: body.coming.reduce((sum, one) => sum + one.amount, 0),
            found: coming.length,
            rows: coming.slice(0, COMING_TOLD),
          },
          customersOweNotCountedRp: body.owing.amount,
          whatTheyCanDo: body.steps.map((step) => ({
            step: STEP[step.kind],
            amountRp: step.amount,
            ...(step.name === undefined ? {} : { supplier: step.name }),
            ...(step.count === undefined ? {} : { count: step.count }),
            ...(step.until === undefined ? {} : { until: step.until }),
            ...(step.closes ? { enoughAlone: true } : {}),
          })),
        },
        source: { kind: 'screen', screen: 'ahead' },
        reads: AHEAD_PERMISSIONS.map((permission) => ({ permission, storeIds })),
      };
    },
  }),
};
