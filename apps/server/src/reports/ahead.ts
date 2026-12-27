// Perkiraan uang (docs/ai.md, "Perkiraan uang"): what every module knows of money to come and go,
// gathered for the forecast (money/forecast.ts) and the steps an owner is offered (money/advice.ts).
// Money and what is usual come from the ledger, bills from Belanja, pay from Gaji, Biaya rutin from
// Kas, phones waiting to be collected from Servisan and parts lying still from Barang. No model.
//
// Read only for whoever keeps a store's books: the money in every account, buy prices, bills, and
// everyone's pay (`aheadStores`). A forecast with one of them left out would be wrong, so without
// one of those permissions there is none.
import type { AheadRes, AheadSettings, AheadSpendReq, AheadSpendRes } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { payModule } from '@bolusi/modules';
import { slowItems } from '@bolusi/modules/inventory';
import {
  CASH_ACCOUNT,
  DRAWER_KIND,
  FORECAST_DAYS,
  FORECAST_WEEKS_MAX,
  addDays,
  cashAdvice,
  cashForecast,
  paymentAccountRef,
  loanInstallments,
  recurringUntil,
  suggestedSafe,
  type AdviceFacts,
  type Forecast,
  type ForecastInput,
  type KnownOut,
  type PastDay,
  type Spend,
} from '@bolusi/modules/money';
import {
  monthPaidOn,
  openExtras,
  PAYDAY_MONTH_END,
  payoutFigures,
  paydaysToCome,
  monthPays,
  NO_MONTH_PAY,
  taxContextAt,
  taxMethodOf,
} from '@bolusi/modules/pay';
import { AHEAD_PERMISSIONS, outsideJobsMoney } from '@bolusi/modules/repair';
import { monthBefore, storeDayOf } from '@bolusi/schemas';
import { sql } from 'kysely';

import { readQuery, staffOf } from '../ai/app-reads.js';
import { paidElsewhereReader } from '../identity/paid-elsewhere.js';
import { dayStart, standingBills } from '../ai/catalog.js';
import { heldPartsAt } from '../ai/profit.js';

import { whereaboutsAt } from '../identity/departures.js';
import { dayFlows, moneyByAccount } from './cashflow.js';
import { ledgerLines } from './ledger.js';
import { customersOwing } from './reports.js';
import { DAY_MS } from './tables.js';
import { taxPayments } from './tax.js';

/** A bill with no due date is expected this long after it was billed. */
const NO_DUE_DAYS = 30;

/** The stores whose forecast the person may read. */
export async function aheadStores(
  readable: (permission: string) => Promise<Iterable<string>>,
): Promise<readonly string[]> {
  let stores: readonly string[] | null = null;
  for (const permission of AHEAD_PERMISSIONS) {
    const held = new Set(await readable(permission));
    stores = stores === null ? [...held] : stores.filter((id) => held.has(id));
  }
  return stores ?? [];
}

/** What the owner set; nothing set yet reads as null. */
export async function aheadSettings(db: TenantDb): Promise<AheadSettings> {
  const row = await db.selectFrom('aheadSettings').select(['payday', 'safe']).executeTakeFirst();
  return {
    payday: row?.payday ?? null,
    safe: row === undefined || row.safe === null ? null : Number(row.safe),
  };
}

export async function saveAheadSettings(
  db: TenantDb,
  args: {
    readonly tenantId: string;
    readonly settings: AheadSettings;
    readonly userId: string;
    readonly nowMs: number;
  },
): Promise<void> {
  const row = {
    payday: args.settings.payday,
    safe: args.settings.safe === null ? null : String(args.settings.safe),
    updatedAt: String(args.nowMs),
    updatedBy: args.userId,
  };
  await db
    .insertInto('aheadSettings')
    .values({ tenantId: args.tenantId, ...row })
    .onConflict((oc) => oc.column('tenantId').doUpdateSet(row))
    .execute();
}

interface Scope {
  readonly tenantId: string;
  /** Stores the reader was checked for (`aheadStores`), or every store for the server's own look. */
  readonly storeIds: readonly string[];
  readonly now: number;
  /** Every store of the business: what "Batas aman" is set for. One store alone is held to none. */
  readonly whole: boolean;
}

const monthOfDay = (day: string): string => day.slice(0, 7);

/** A known payment, with what the page says of it. */
interface Coming extends KnownOut {
  /** Null for what the business pays as one. */
  readonly storeId: string | null;
  readonly name: string | null;
}

/** The money now, by where it is. An account recorded below nothing has no true balance yet. */
async function moneyNow(db: TenantDb, { storeIds, now }: Scope) {
  const accounts = await db.selectFrom('moneyAccounts').select(['id', 'name', 'kind']).execute();
  const byRef = new Map(accounts.map((one) => [paymentAccountRef(one.id), one]));
  const money = { drawers: 0, accounts: 0 };
  const unset: { id: string; name: string }[] = [];
  for (const { account, balance } of await moneyByAccount(db, storeIds, now + 1)) {
    const named = byRef.get(account);
    const drawer = account === CASH_ACCOUNT || named?.kind === DRAWER_KIND;
    if (balance < 0 && !drawer) {
      unset.push({ id: account, name: named?.name ?? '' });
      continue;
    }
    money[drawer ? 'drawers' : 'accounts'] += balance;
  }
  return { money, unset };
}

/** Each past day's money by what the forecast counts as usual. */
async function pastDays(db: TenantDb, { storeIds, now }: Scope): Promise<PastDay[]> {
  const today = storeDayOf(now);
  const flows = await dayFlows(db, storeIds, {
    fromMs: dayStart(addDays(today, -FORECAST_WEEKS_MAX * 7)),
    beforeMs: dayStart(today),
  });
  const days = new Map<string, { income: number; costs: number; stock: number; owner: number }>();
  for (const { day, flow, amount, known } of flows) {
    const sums = days.get(day) ?? { income: 0, costs: 0, stock: 0, owner: 0 };
    days.set(day, sums);
    switch (flow) {
      case 'flow.customers':
      case 'flow.otherIncome':
        sums.income += amount;
        break;
      case 'flow.costs':
        if (!known) sums.costs -= amount;
        break;
      case 'flow.advances':
        sums.costs -= amount;
        break;
      // Paying a loan off goes on, by its instalments when it has a day for them; a new loan is nothing to count on.
      case 'flow.loans':
        if (!known) sums.costs += Math.max(0, -amount);
        break;
      // One store's payments to its Gudang; over the whole business the two sides meet at nothing.
      case 'flow.suppliers':
      case 'flow.gudang':
        sums.stock -= amount;
        break;
      case 'flow.ownerOut':
        sums.owner -= amount;
        break;
      // Pay, Biaya rutin and outside repairs are known by their own days; the rest happens once.
      default:
        break;
    }
  }
  return [...days].map(([day, sums]) => ({ day, ...sums }));
}

/**
 * The first day the stores kept their records. One written down late stands on an earlier day
 * (money/late.ts), which says nothing of the days between.
 */
async function recordsFrom(db: TenantDb, storeIds: readonly string[]): Promise<string | null> {
  const row = await db
    .selectFrom(ledgerLines(db))
    .select(sql<string | null>`MIN(at)`.as('at'))
    .where('storeId', 'in', [...storeIds])
    .where(({ not, exists, or, selectFrom }) =>
      not(
        or([
          exists(
            selectFrom('moneyEntries as e')
              .select('e.id')
              .whereRef('e.id', '=', 'l.entryId')
              .where('e.recordedAt', 'is not', null),
          ),
          exists(
            selectFrom('moneyOwnerEntries as o')
              .select('o.id')
              .whereRef('o.id', '=', 'l.entryId')
              .where('o.recordedAt', 'is not', null),
          ),
        ]),
      ),
    )
    .executeTakeFirst();
  return row?.at == null ? null : storeDayOf(Number(row.at));
}

async function billsToPay(db: TenantDb, scope: Scope): Promise<Coming[]> {
  const bills = await standingBills(db, scope.storeIds, scope.now + 1);
  if (bills.length === 0) return [];
  const suppliers = await db
    .selectFrom('purchasingSuppliers')
    .select(['id', 'name'])
    .where('id', 'in', [...new Set(bills.map((bill) => bill.supplierId))])
    .execute();
  const names = new Map(suppliers.map((one) => [one.id, one.name]));
  return bills.map((bill) => ({
    // Titip jual stands once per store, under its supplier.
    id: `${bill.storeId}:${bill.id}`,
    kind: 'bill',
    dueOn: storeDayOf(bill.dueOn ?? bill.billedOn + NO_DUE_DAYS * DAY_MS),
    amount: bill.owed,
    storeId: bill.storeId,
    name: names.get(bill.supplierId) ?? null,
  }));
}

/**
 * Everyone's pay on the paydays to come, worked out as Gaji does: the salary, the commission owed,
 * and bonus owed, less kasbon, BPJS and tax. Commission still grows until payday, so at least what
 * the last pay held is expected. A THR is due on its own last day.
 */
async function payToCome(
  db: TenantDb,
  { tenantId, storeIds, now }: Scope,
  payday: number,
): Promise<Coming[]> {
  const today = storeDayOf(now);
  const coming: Coming[] = [];
  for (const storeId of storeIds) {
    const staff = (await staffOf(db, storeId)).map((one) => one.id);
    if (staff.length === 0) continue;
    const reader = {
      tenantId,
      storeId,
      // The server's own reading: nobody is named by it, and its reader was checked above.
      userId: '',
      hasPermission: () => true,
      limitOf: () => null,
      rolesHeld: () => [],
    };
    const scope = { tenantId, storeId, paidElsewhere: paidElsewhereReader(db, storeId) };
    const { payPeople } = payModule.queries;
    const asked = { userIds: staff, at: now };
    const { people } = (await readQuery(db, payPeople, asked, reader)).rows[0]!;
    // The newest first: a month may be paid up to two months late.
    const payouts = await db
      .selectFrom('payPayouts')
      .select(['userId', 'month', 'commission'])
      .where('storeId', '=', storeId)
      .where('userId', 'in', staff)
      .where('voidedAt', 'is', null)
      .orderBy('month', 'desc')
      .execute();
    const first = await db
      .selectFrom('payTerms')
      .select(['userId', sql<string>`MIN(set_at)`.as('setAt')])
      .where('storeId', '=', storeId)
      .where('userId', 'in', staff)
      .groupBy('userId')
      .execute();
    const whereabouts = await whereaboutsAt(db, storeId, staff);
    const since = new Map(first.map((one) => [one.userId, storeDayOf(Number(one.setAt))]));
    for (const person of people) {
      const { userId, terms, thrDue } = person;
      if (terms === null) continue;
      const thr = thrDue !== null && (thrDue.remind || thrDue.deadline >= today) ? thrDue : null;
      if (thr !== null) {
        coming.push({
          id: `${storeId}:${userId}:thr`,
          kind: 'thr',
          dueOn: thr.deadline,
          amount: thr.amount,
          storeId,
          name: null,
        });
      }
      const paid = payouts.filter((one) => one.userId === userId);
      const days = paydaysToCome({
        payday,
        today,
        until: addDays(today, FORECAST_DAYS),
        paidMonths: paid.map((one) => one.month),
        since: since.get(userId) ?? today,
        away: whereabouts.get(userId)?.away,
      });
      const usualCommission = Math.max(0, Number(paid[0]?.commission ?? 0));
      let kasbon = person.kasbon?.balance ?? 0;
      let owed = person.commissionOwed;
      // The THR and bonus the paydays before took with them.
      const taken = { bonus: 0, handed: 0 };
      for (const day of days) {
        const month = monthPaidOn(day);
        const open = await openExtras(db as never, scope, userId, now, month);
        const extras = {
          ids: open.ids,
          bonus: open.bonus - taken.bonus,
          handed: open.handed - taken.handed,
        };
        taken.bonus = open.bonus;
        taken.handed = open.handed;
        const pay =
          (
            await monthPays(db as never, scope, userId, {
              month,
              at: now,
              away: whereabouts.get(userId)?.away,
            })
          )[0] ?? NO_MONTH_PAY;
        const { paid: amount, deduction } = payoutFigures({
          salary: pay.salary,
          owed: day <= today ? owed : Math.max(owed, usualCommission),
          deduction: person.kasbon?.installment ?? 0,
          kasbon,
          bpjs: pay.bpjs,
          // The payday's own month's: December settles its year, whenever it is looked at.
          tax: await taxContextAt(
            db as never,
            scope,
            userId,
            now,
            month,
            taxMethodOf(month, false),
          ),
          extras:
            // The tax on a THR to come is held back from its month's pay.
            thr !== null && monthOfDay(thr.deadline > today ? thr.deadline : today) === month
              ? { ...extras, handed: extras.handed + thr.amount }
              : extras,
        });
        kasbon -= deduction;
        owed = 0;
        if (amount <= 0) continue;
        coming.push({
          id: `${storeId}:${userId}:${day}`,
          kind: 'salary',
          dueOn: day,
          amount,
          storeId,
          name: null,
        });
      }
    }
  }
  return coming;
}

async function recurringToCome(
  db: TenantDb,
  { tenantId, storeIds, now }: Scope,
): Promise<Coming[]> {
  const until = addDays(storeDayOf(now), FORECAST_DAYS);
  const coming: Coming[] = [];
  for (const storeId of storeIds) {
    for (const { cost, month, dueOn } of await recurringUntil(
      { db: db as never, tenantId, storeId },
      now,
      until,
    )) {
      coming.push({
        id: `${cost.id}:${month}`,
        kind: 'recurring',
        dueOn,
        amount: cost.amount,
        months: cost.everyMonths,
        storeId,
        name: cost.name,
      });
    }
  }
  return coming;
}

/** The loans' instalments, those already late included. */
async function loansToCome(db: TenantDb, { storeIds, now }: Scope): Promise<Coming[]> {
  const until = addDays(storeDayOf(now), FORECAST_DAYS);
  const coming: Coming[] = [];
  for (const storeId of storeIds) {
    for (const one of await loanInstallments(db as never, storeId, now, until)) {
      coming.push({
        id: `${one.loanId}:${one.dueOn}`,
        kind: 'loan',
        dueOn: one.dueOn,
        amount: one.amount,
        storeId,
        name: one.name,
      });
    }
  }
  return coming;
}

/**
 * The PPh final to pay by the days to come, the last month's late one included. The month still
 * running owes what it comes to so far. It is the business's, so one store alone has none.
 */
async function taxToCome(db: TenantDb, { storeIds, now, whole }: Scope): Promise<Coming[]> {
  if (!whole) return [];
  const today = storeDayOf(now);
  const until = addDays(today, FORECAST_DAYS);
  // Older ones left unpaid stay on Pajak: they are no news of the coming days.
  const from = monthBefore(monthOfDay(today));
  return (await taxPayments(db, storeIds, today, from))
    .filter((one) => one.paid === null && one.dueOn <= until)
    .map((one) => ({
      id: `tax:${one.month}`,
      kind: 'tax',
      dueOn: one.dueOn,
      amount: one.amount,
      storeId: null,
      name: null,
    }));
}

/**
 * Repairs these stores did for each other: what one owes another stays in the business. The
 * `outside` jobs it is owed on, and the `servisan` it is owed for.
 */
async function betweenStores(db: TenantDb, { tenantId, storeIds }: Scope) {
  const rows = await db
    .selectFrom('repairStoreJobs as j')
    .leftJoin('repairOutsideJobs as o', 'o.storeJobId', 'j.id')
    .select(['j.takenTicketId', 'o.id as outsideId'])
    .where('j.tenantId', '=', tenantId)
    .where('j.storeId', 'in', [...storeIds])
    .where('j.toStoreId', 'in', [...storeIds])
    .execute();
  return {
    outside: new Set(rows.map((row) => row.outsideId)),
    servisan: new Set(rows.map((row) => row.takenTicketId)),
  };
}

/** What others are still owed for repairs that came back: due now. */
async function outsideToPay(db: TenantDb, scope: Scope): Promise<Coming[]> {
  const { tenantId, storeIds, now } = scope;
  const { outside } = await betweenStores(db, scope);
  const coming: Coming[] = [];
  for (const storeId of storeIds) {
    for (const job of await outsideJobsMoney(db as never, { tenantId, storeId })) {
      if (job.stage !== 'owed' || job.price === null || outside.has(job.id)) continue;
      coming.push({
        id: job.id,
        kind: 'outside',
        dueOn: storeDayOf(now),
        amount: job.price - job.paid,
        storeId,
        name: job.technician,
      });
    }
  }
  return coming;
}

/** An amount lying still, by store. */
interface Lying {
  readonly amount: number;
  readonly count: number;
  readonly byStore: ReadonlyMap<string, number>;
}

function lyingOf(parts: readonly { readonly storeId: string; readonly amount: number }[]): Lying {
  const byStore = new Map<string, number>();
  for (const one of parts) byStore.set(one.storeId, (byStore.get(one.storeId) ?? 0) + one.amount);
  return {
    amount: parts.reduce((sum, one) => sum + one.amount, 0),
    count: parts.length,
    byStore,
  };
}

/** What could become money: phones to collect, what customers owe, and parts lying still. */
async function lyingStill(db: TenantDb, scope: Scope) {
  const { tenantId, storeIds, now } = scope;
  const { servisan } = await betweenStores(db, scope);
  const owing = (await customersOwing(db, storeIds, now + 1)).filter(
    (one) => !servisan.has(one.key),
  );
  const inStore = new Map(
    owing.length === 0
      ? []
      : (
          await db
            .selectFrom('repairTickets')
            .select(['id', 'outcome'])
            .where('storeId', 'in', [...storeIds])
            .where('location', '=', 'in_store')
            .where(sql<boolean>`id::text IN (${sql.join(owing.map((one) => one.key))})`)
            .execute()
        ).map((row) => [row.id, row.outcome] as const),
  );
  const records = owing.map((one) => ({ storeId: one.storeId, amount: one.owed, key: one.key }));
  const slow = new Map<string, ReadonlySet<string>>();
  for (const storeId of storeIds) {
    slow.set(
      storeId,
      new Set((await slowItems({ db: db as never, tenantId, storeId }, now)).keys()),
    );
  }
  const [held = []] = await heldPartsAt(db, storeIds, [now + 1], {
    combined: storeIds.length > 1,
  });
  return {
    // Finished or cancelled, the phone waits for its owner; one still worked on is not due yet.
    pickup: lyingOf(
      records.filter((one) => ['repaired', 'cancelled'].includes(inStore.get(one.key) ?? '')),
    ),
    owing: lyingOf(records.filter((one) => !inStore.has(one.key))),
    idle: lyingOf(
      held.flatMap(({ storeId, itemId, worth }) =>
        worth !== null && worth > 0 && slow.get(storeId)?.has(itemId) === true
          ? [{ storeId, amount: worth }]
          : [],
      ),
    ),
  };
}

export interface Ahead {
  readonly forecast: Forecast;
  readonly settings: AheadSettings;
  /** The same with one more payment on a day: what taking or spending this much would do. */
  readonly afterPaying: (amount: number, day: string) => Forecast;
  /** The same with this spent, in place of as much of the usual spending on the same thing. */
  readonly afterSpending: (spend: Spend) => Forecast;
  readonly body: Omit<AheadRes, 'stores' | 'deviceStoreId' | 'canChange'>;
}

/** Bills of one supplier, or everyone's pay, on one day at one store are one line to read. */
function comingLines(known: readonly Coming[], today: string): AheadRes['coming'] {
  const until = addDays(today, FORECAST_DAYS);
  const lines = new Map<string, AheadRes['coming'][number]>();
  for (const { kind, dueOn, amount, name, storeId, id } of known) {
    if (dueOn > until) continue;
    const key =
      kind === 'recurring' || kind === 'loan'
        ? id
        : `${kind}:${dueOn}:${storeId ?? ''}:${name ?? ''}`;
    const line = lines.get(key);
    lines.set(key, {
      kind,
      dueOn,
      amount: (line?.amount ?? 0) + amount,
      name,
      count: (line?.count ?? 0) + 1,
      storeId,
    });
  }
  return [...lines.values()].sort((a, b) => a.dueOn.localeCompare(b.dueOn) || b.amount - a.amount);
}

/** The forecast of these stores together, with what the owner can do about it. */
export async function countAhead(db: TenantDb, scope: Scope): Promise<Ahead> {
  const today = storeDayOf(scope.now);
  const settings = await aheadSettings(db);
  const { money, unset } = await moneyNow(db, scope);
  const known = [
    ...(await billsToPay(db, scope)),
    ...(await payToCome(db, scope, settings.payday ?? PAYDAY_MONTH_END)),
    ...(await recurringToCome(db, scope)),
    ...(await loansToCome(db, scope)),
    ...(await taxToCome(db, scope)),
    ...(await outsideToPay(db, scope)),
  ];
  const input: ForecastInput = {
    today,
    money: money.drawers + money.accounts,
    safe: scope.whole ? (settings.safe ?? 0) : 0,
    known,
    past: await pastDays(db, scope),
    recordsFrom: await recordsFrom(db, scope.storeIds),
  };
  const forecast = cashForecast(input);
  const lying = await lyingStill(db, scope);
  const facts: AdviceFacts = lying;
  const largestFirst = (of: ReadonlyMap<string, number>) =>
    [...of].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  return {
    forecast,
    settings,
    afterPaying: (amount, day) =>
      cashForecast({
        ...input,
        // Beside the usual, so it must not stand in for the buying a bill already is.
        known: [...known, { id: 'asked', kind: 'recurring', dueOn: day, amount }],
      }),
    afterSpending: (spend) => cashForecast({ ...input, spend }),
    body: {
      today,
      ready: forecast.ready,
      weeks: forecast.weeks,
      money,
      unset,
      days: forecast.days.map((one) => ({
        day: one.day,
        income: one.income,
        out: Object.values(one.outs).reduce((sum, value) => sum + value, 0),
        left: one.left,
      })),
      lowest: forecast.lowest,
      short: forecast.short,
      spare: forecast.spare,
      causes: [...forecast.causes],
      week: forecast.week,
      coming: comingLines(known, today),
      owing: { amount: lying.owing.amount, count: lying.owing.count },
      steps: cashAdvice(input, forecast, facts).map((step) => {
        const bill = known.find((one) => one.id === step.billId);
        return {
          kind: step.kind,
          amount: step.amount,
          closes: step.closes,
          ...(step.count === undefined ? {} : { count: step.count }),
          ...(bill?.name == null ? {} : { name: bill.name }),
          ...(step.until === undefined ? {} : { until: step.until }),
          storeIds:
            bill !== undefined && bill.storeId !== null
              ? [bill.storeId]
              : step.kind === 'pickup' || step.kind === 'owing' || step.kind === 'idle'
                ? largestFirst(lying[step.kind].byStore)
                : [...scope.storeIds],
        };
      }),
      settings,
      whole: scope.whole,
      suggestedSafe: scope.whole ? suggestedSafe(forecast, known) : null,
    },
  };
}

/** A change to the lowest day smaller than this is not worth a warning. */
const WORTH_WARNING = 100_000;

/** What each part last cost a piece, at whichever of these stores bought it last. */
async function lastCosts(
  db: TenantDb,
  storeIds: readonly string[],
  itemIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const rows = await db
    .selectFrom('inventoryCosts')
    .distinctOn('itemId')
    .select(['itemId', 'unitCost'])
    .where('storeId', 'in', storeIds)
    .where('itemId', 'in', itemIds)
    .orderBy('itemId')
    .orderBy('at', 'desc')
    .orderBy('movementId', 'desc')
    .execute();
  return new Map(rows.map((row) => [row.itemId, Number(row.unitCost)]));
}

/** How many days this supplier's last bill gave to pay it: none without a bill or a due date. */
async function daysToPay(
  db: TenantDb,
  storeIds: readonly string[],
  supplierId: string,
): Promise<number> {
  const bill = await db
    .selectFrom('purchasingBills')
    .select(['billedOn', 'dueOn'])
    .where('storeId', 'in', storeIds)
    .where('supplierId', '=', supplierId)
    .where('voidedAt', 'is', null)
    .orderBy('billedOn', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (bill === undefined || bill.dueOn === null) return 0;
  return Math.max(0, Math.round((Number(bill.dueOn) - Number(bill.billedOn)) / DAY_MS));
}

/**
 * What spending this would do to the forecast, for the warning on the form it is spent from. Orders
 * made together are paid on the earliest day one of them is, so none is said to wait longer.
 */
export async function spendAhead(
  db: TenantDb,
  scope: Scope,
  asked: AheadSpendReq,
): Promise<AheadSpendRes> {
  const today = storeDayOf(scope.now);
  let spend: Spend;
  let unpriced = 0;
  if (asked.kind === 'order') {
    const lines = asked.orders.flatMap((order) => order.lines);
    const costs = await lastCosts(db, scope.storeIds, [
      ...new Set(lines.map((line) => line.itemId)),
    ]);
    let amount = 0;
    for (const { itemId, qty } of lines) {
      const cost = costs.get(itemId);
      if (cost === undefined) unpriced += 1;
      else amount += cost * qty;
    }
    const waits: number[] = [];
    for (const supplierId of new Set(asked.orders.map((order) => order.supplierId))) {
      waits.push(await daysToPay(db, scope.storeIds, supplierId));
    }
    spend = { kind: 'stock', amount, dueOn: addDays(today, Math.min(...waits)) };
  } else {
    spend = { kind: asked.kind, amount: asked.amount, dueOn: today };
  }
  const said = { amount: spend.amount, unpriced };
  if (spend.amount <= 0) return { ...said, warning: null };
  const { forecast, settings, afterSpending, body } = await countAhead(db, scope);
  const after = afterSpending(spend);
  const { lowest, short } = after;
  if (!after.ready || short === null || forecast.lowest.left - lowest.left < WORTH_WARNING) {
    return { ...said, warning: null };
  }
  const next = body.coming
    .filter((one) => one.dueOn <= lowest.day)
    .reduce<(typeof body.coming)[number] | null>(
      (most, one) => (most === null || one.amount > most.amount ? one : most),
      null,
    );
  return {
    ...said,
    warning: {
      kind: lowest.left < 0 ? 'empty' : 'safe',
      day: lowest.day,
      left: lowest.left,
      safe: scope.whole ? (settings.safe ?? 0) : 0,
      spare: forecast.spare,
      next:
        next === null
          ? null
          : { kind: next.kind, dueOn: next.dueOn, amount: next.amount, name: next.name },
    },
  };
}
