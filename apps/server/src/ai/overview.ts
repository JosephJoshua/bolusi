// Beranda's built-in cards (docs/ai.md, "Beranda"): fixed figures of the business catalog, counted
// as the person on each open, with the period before for comparison. No model, no cost. A card the
// person may not read in any store asked is left out, never shown as 0.
import type {
  AiBreakdown,
  AiMeasure,
  MeasureReq,
  MeasureRes,
  OverviewCard,
  OverviewCardId,
  OverviewPeriod,
  OverviewRes,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';

import { ApiError } from '../errors.js';
import { dayStart, measurePermission, measureRows, runMeasure } from './catalog.js';

interface CardDef {
  readonly id: OverviewCardId;
  readonly measure: AiMeasure;
  /** How the card's chart splits the figure over a period. */
  readonly by: (period: OverviewPeriod) => AiBreakdown;
  /** How it splits when it covers a single store, which a card by store shows as one row. */
  readonly oneStoreBy?: AiBreakdown;
  /** Whether the period before is counted beside it. */
  readonly compares: boolean;
  /** A second figure the card states beside the first. */
  readonly aside?: AiMeasure;
  /** How the second figure splits, when its rows are what to act on (the parts to price). */
  readonly asideBy?: AiBreakdown;
  /**
   * A card counted by the month whatever the period: this month so far, beside the whole of last
   * month (Laba rugi: a store's month is what an owner judges it by).
   */
  readonly monthly?: true;
  /** A card left out while its figure is nothing: what stores owe a Gudang, in a business without one. */
  readonly onlyWhenSome?: true;
  /**
   * What the card counts for someone who reads nothing of its own measure: what the stores owe the
   * Gudang, as its Manajer reads it from the Gudang's side.
   */
  readonly otherwise?: AiMeasure;
}

/** Money and work over days draw a line per day; today alone splits by store. */
const overDays = (period: OverviewPeriod): AiBreakdown => (period === 'today' ? 'store' : 'day');

const CARDS: readonly CardDef[] = [
  // What came in before any was given back, which is said beside it by the same rules: real money
  // only (no Titipan moved, no goods swapped), cancelled refunds left out.
  {
    id: 'payments',
    measure: 'money.payments',
    by: overDays,
    compares: true,
    aside: 'money.refunds',
  },
  {
    id: 'open',
    measure: 'repair.open',
    by: () => 'technician',
    compares: false,
    aside: 'repair.late',
  },
  {
    id: 'received',
    measure: 'repair.received',
    by: overDays,
    compares: true,
    aside: 'repair.returned',
  },
  { id: 'cash', measure: 'money.cash', by: () => 'account', compares: false },
  { id: 'costs', measure: 'money.costs', by: () => 'category', compares: true },
  {
    id: 'used',
    measure: 'inventory.used',
    by: () => 'item',
    compares: false,
    aside: 'inventory.low',
  },
  {
    id: 'owed',
    measure: 'purchasing.owed',
    by: () => 'supplier',
    compares: false,
    aside: 'purchasing.overdue',
  },
  // What each store still owes the Gudang for Kiriman at harga kirim, beside the suppliers' bills.
  {
    id: 'gudang',
    measure: 'purchasing.gudangOwed',
    by: () => 'store',
    compares: false,
    onlyWhenSome: true,
    otherwise: 'inventory.owedToGudang',
  },
  // Each store's month line by line once it is the only one, with the parts still unpriced.
  {
    id: 'profit',
    measure: 'money.profit',
    by: () => 'store',
    oneStoreBy: 'line',
    compares: true,
    aside: 'inventory.unpriced',
    asideBy: 'item',
    monthly: true,
  },
];

const DAY_MS = 86_400_000;

/** The store day `days` after `day` (negative goes back). */
function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The days a period covers up to `today`, and the same stretch before it. */
export function overviewDays(
  period: OverviewPeriod,
  today: string,
): { from: string; to: string; before: { from: string; to: string } } {
  switch (period) {
    case 'today':
      // The same weekday last week: a Monday is compared with a Monday.
      return {
        from: today,
        to: today,
        before: { from: shiftDay(today, -7), to: shiftDay(today, -7) },
      };
    case 'week': {
      const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
      const from = shiftDay(today, -((weekday + 6) % 7));
      return {
        from,
        to: today,
        before: { from: shiftDay(from, -7), to: shiftDay(today, -7) },
      };
    }
    case 'month': {
      const from = `${today.slice(0, 8)}01`;
      // Last month up to the same day, or its last day when it is shorter.
      const lastMonthEnd = shiftDay(from, -1);
      const lastFrom = `${lastMonthEnd.slice(0, 8)}01`;
      const sameDay = `${lastMonthEnd.slice(0, 8)}${today.slice(8)}`;
      return {
        from,
        to: today,
        before: { from: lastFrom, to: sameDay < lastMonthEnd ? sameDay : lastMonthEnd },
      };
    }
  }
}

/** This month up to `today`, beside the whole of last month. */
export function monthDays(today: string): ReturnType<typeof overviewDays> {
  const from = `${today.slice(0, 8)}01`;
  const lastMonthEnd = shiftDay(from, -1);
  return {
    from,
    to: today,
    before: { from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd },
  };
}

type Asked = { period: OverviewPeriod; storeId?: string | undefined; today: string };

/** How a card splits its figure for what is asked, and the days it counts. */
async function shapeOf(
  card: CardDef,
  input: Asked,
  readable: (permission: string) => Promise<readonly string[]>,
): Promise<{ readonly by: AiBreakdown; readonly days: ReturnType<typeof overviewDays> }> {
  const oneStore =
    card.oneStoreBy !== undefined &&
    (input.storeId !== undefined || (await readable(measurePermission(card.measure))).length === 1);
  return {
    by: oneStore ? card.oneStoreBy! : card.by(input.period),
    days: card.monthly === true ? monthDays(input.today) : overviewDays(input.period, input.today),
  };
}

/** What one card counts for what is asked, to list the records behind it (overview-records.ts). */
export async function overviewCard(
  db: TenantDb,
  input: Asked & { readonly card: OverviewCardId; readonly now: number },
  readable: (permission: string) => Promise<readonly string[]>,
): Promise<{
  readonly measure: AiMeasure;
  readonly aside: AiMeasure | undefined;
  readonly by: AiBreakdown;
  readonly from: string;
  readonly to: string;
}> {
  const card = CARDS.find((one) => one.id === input.card)!;
  const { by, days } = await shapeOf(card, input, readable);
  let measure = card.measure;
  if (card.otherwise !== undefined) {
    // The card counts its other side where nothing is read, or owed, on its own.
    const allowed = await readable(measurePermission(measure));
    const storeIds =
      input.storeId === undefined ? allowed : allowed.filter((id) => id === input.storeId);
    const rows = await measureRows(db, measure, {
      storeIds,
      fromMs: dayStart(days.from),
      beforeMs: dayStart(days.to) + DAY_MS,
      by,
      readable,
      now: input.now,
    });
    if (rows.length === 0) measure = card.otherwise;
  }
  return { measure, aside: card.aside, by, from: days.from, to: days.to };
}

/** Every card the person may read for the period, in Beranda's order. */
export async function overviewCards(
  db: TenantDb,
  input: { period: OverviewPeriod; storeId?: string | undefined; today: string; now: number },
  readable: (permission: string) => Promise<readonly string[]>,
): Promise<Pick<OverviewRes, 'from' | 'to' | 'cards' | 'behind'>> {
  const days = overviewDays(input.period, input.today);
  const stores = input.storeId === undefined ? {} : { storeIds: [input.storeId] };
  // A store the person may not read the figure in leaves the card out.
  const count = async (query: MeasureReq): Promise<MeasureRes | null> => {
    try {
      const result = await runMeasure(db, query, readable, input.now);
      return result.stores.length === 0 ? null : result;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'PERMISSION_DENIED') return null;
      throw error;
    }
  };
  const cards: OverviewCard[] = [];
  for (const card of CARDS) {
    const { by, days: cardDays } = await shapeOf(card, input, readable);
    const countFor = (measure: AiMeasure) =>
      count({ measure, by, from: cardDays.from, to: cardDays.to, ...stores });
    const empty = (result: MeasureRes | null) =>
      result === null || (card.onlyWhenSome === true && result.rows.length === 0);
    let measure = card.measure;
    let current = await countFor(measure);
    if (empty(current) && card.otherwise !== undefined) {
      measure = card.otherwise;
      current = await countFor(measure);
    }
    if (current === null || empty(current)) continue;
    const previous = card.compares
      ? await count({ measure, by, ...cardDays.before, ...stores })
      : null;
    const aside =
      card.aside === undefined
        ? null
        : await count({
            measure: card.aside,
            by: card.asideBy ?? 'total',
            from: cardDays.from,
            to: cardDays.to,
            ...stores,
          });
    // Which stores an aside listed by item is counted in: its rows name items, not stores.
    const asideIn =
      card.aside === undefined || card.asideBy !== 'item' || input.storeId !== undefined
        ? null
        : await count({ measure: card.aside, by: 'store', from: cardDays.from, to: cardDays.to });
    cards.push({
      id: card.id,
      current,
      previous,
      aside,
      ...(asideIn === null
        ? {}
        : { asideStoreIds: asideIn.rows.filter((row) => row.value !== 0).map((row) => row.key) }),
    });
  }
  const shown = new Map(
    cards.flatMap((card) => card.current.stores.map((store) => [store.id, store.name] as const)),
  );
  return { from: days.from, to: days.to, cards, behind: await storesBehind(db, shown, input.now) };
}

/** An open app reports every minute; a phone put down between customers is no news. */
const BEHIND_MS = 3_600_000;

/**
 * Of these stores, the ones none of whose shop devices reported lately. A person's own phone says
 * nothing of its store: they may be at home with it.
 */
export async function storesBehind(
  db: TenantDb,
  stores: ReadonlyMap<string, string>,
  now: number,
  behindMs = BEHIND_MS,
): Promise<{ id: string; name: string; at: number }[]> {
  if (stores.size === 0) return [];
  const devices = await db
    .selectFrom('devices')
    .select(['storeId', 'lastSeenAt', 'lastSyncAt'])
    .where('storeId', 'in', [...stores.keys()])
    .where('status', '=', 'active')
    .where('personalUserId', 'is', null)
    .execute();
  const heard = new Map<string, number>();
  for (const { storeId, lastSeenAt, lastSyncAt } of devices) {
    const at = Math.max(Number(lastSeenAt), Number(lastSyncAt));
    if (storeId !== null && at > (heard.get(storeId) ?? 0)) heard.set(storeId, at);
  }
  return [...heard]
    .filter(([, at]) => at < now - behindMs)
    .sort(([, a], [, b]) => a - b)
    .map(([id, at]) => ({ id, name: stores.get(id)!, at }));
}
