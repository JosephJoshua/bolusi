// A made-up business of a year and what its people record in it, for the tests of the weekly check:
// busy and small stores, slow Sundays, holidays, staff who come and go, and each store's own habits.
// `plant` changes some of it as a test needs. No real store's data is in here.
import { factsOf, type EarlierOp, type Facts, type RecordedOp } from './facts.js';
import {
  casesOfType,
  HISTORY_DAYS,
  HISTORY_WEEKS,
  silentCases,
  volumeCases,
  type Case,
  type Counted,
  type CountedDay,
} from './find.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** Monday 28 December 2026, 00.00 WIT: the week before it is looked at. */
export const END = Date.UTC(2026, 11, 27, 15);

export function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export interface MadeUpOp {
  readonly type: string;
  readonly at: number;
  readonly storeId: string;
  readonly userId: string;
  readonly entityId: string;
  readonly payload: Record<string, unknown>;
}

export interface Shop {
  readonly id: string;
  /** Servisan on a usual day. */
  readonly daily: number;
  readonly people: readonly string[];
}

/** Ids as the app makes them, so a field that holds one reads as a record. */
export const idOf = (n: number): string =>
  `01920000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

export const SHOPS: readonly Shop[] = [
  { id: idOf(1), daily: 30, people: [idOf(11), idOf(12), idOf(13)] },
  { id: idOf(2), daily: 14, people: [idOf(21), idOf(22)] },
  { id: idOf(3), daily: 9, people: [idOf(31), idOf(32)] },
  { id: idOf(4), daily: 4, people: [idOf(41)] },
];

const PHONES = [
  ['Samsung', 'Galaxy A15', 1],
  ['Samsung', 'Galaxy A55', 1.6],
  ['Apple', 'iPhone 11', 1.9],
  ['Xiaomi', 'Redmi Note 13', 1.1],
  ['Vivo', 'Y21', 0.9],
  ['Oppo', 'A58', 1],
] as const;
const WORK = [
  ['screen', 550_000, 0.45],
  ['battery', 230_000, 0.25],
  ['charging_port', 150_000, 0.2],
  ['software', 100_000, 0.1],
] as const;
const REASONS = ['pelanggan batal', 'harga terlalu mahal', 'part kosong', 'lama menunggu'] as const;
/** Days before the end when every store is shut or quiet. */
const HOLIDAYS: ReadonlyMap<number, number> = new Map([
  [2, 0.15],
  [3, 0.3],
  [130, 0.4],
  [280, 0],
  [281, 0],
  [282, 0.2],
]);

export type Plant = (op: MadeUpOp, ago: number, random: () => number) => readonly MadeUpOp[];

/** A year of one business, oldest first. */
export function madeUpYear(seed: number, plant: Plant = (op) => [op], shops = SHOPS): MadeUpOp[] {
  const random = seeded(seed);
  const normal = (): number =>
    Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const out: MadeUpOp[] = [];
  let ids = 1_000_000;
  const id = (): string => idOf((ids += 1));
  const put = (ago: number, op: MadeUpOp): void => {
    if (op.at < END) out.push(...plant(op, ago, random));
  };
  for (const [at, shop] of shops.entries()) {
    let number = 0;
    // Weeks go up and down more than chance alone takes them.
    let mood = 0;
    // Each store's own ways: how often a DP is taken, and how often a reason is written.
    const takesDp = 0.2 + at * 0.1;
    const writes = 0.9 - at * 0.15;
    for (let ago = HISTORY_DAYS; ago > 0; ago -= 1) {
      const start = END - ago * DAY;
      const weekday = (HISTORY_DAYS - ago) % 7;
      if (weekday === 0) mood = mood * 0.5 + normal() * 0.1;
      const sunday = weekday === 6 ? 0.35 : 1;
      const mean =
        shop.daily * sunday * (HOLIDAYS.get(ago - 1) ?? 1) * Math.exp(mood + normal() * 0.15);
      const count = Math.max(0, Math.round(mean + normal() * Math.sqrt(mean)));
      // The newest person started five months ago.
      const people = ago > 150 && shop.people.length > 1 ? shop.people.slice(0, -1) : shop.people;
      for (let i = 0; i < count; i += 1) {
        number += 1;
        const opened = start + 9 * HOUR + random() * 10 * HOUR;
        const [brand, model, dear] = pick(PHONES);
        const first = random();
        let sum = 0;
        const work = WORK.find(([, , share]) => (sum += share) > first)!;
        const two = random() < 0.12 && work[0] !== 'battery';
        // Prices went up a little during the year, and two repairs together cost less.
        const list = (base: number): number => base * dear * (1 + (HISTORY_DAYS - ago) / 4_000);
        const usual = list(work[1]) + (two ? list(WORK[1][1]) - 65_000 : 0);
        const price = Math.round((usual * Math.exp(normal() * 0.06)) / 10_000) * 10_000;
        const ticket = id();
        const by = pick(people);
        const works = [work[0], ...(two ? ['battery'] : [])];
        const op = (
          type: string,
          when: number,
          payload: MadeUpOp['payload'],
          entityId = ticket,
          userId = by,
        ): void => put(ago, { type, at: when, storeId: shop.id, userId, entityId, payload });
        op('repair.ticket_opened', opened, {
          ticketNumber: `S${String(at)}-${String(number)}`,
          customerId: id(),
          device: {
            brand,
            model,
            color: pick(['Hitam', 'Biru', 'Putih']),
            imei: null,
            passcode: random() < 0.5 ? '1234' : null,
          },
          complaint: pick([
            'layar pecah',
            'mati total',
            'tidak bisa cas',
            'baterai cepat habis',
            `rusak ${String(number)}`,
          ]),
          intakeNotes: random() < 0.3 ? 'ada goresan di belakang' : '',
          quoteLines: [{ id: id(), amount: price, description: 'Servis' }],
          repairTypes: works.map((item) => ({ item, label: null, warrantyDays: 30 })),
          claimOf: random() < 0.03 ? id() : null,
        });
        const document = {
          kind: 'repair_ticket',
          id: ticket,
          label: `S${String(at)}-${String(number)}`,
        };
        const paid = random() < takesDp;
        const account = pick(['drawer', 'drawer', 'bank']);
        if (paid)
          op(
            'money.payment_received',
            opened + 5 * 60_000,
            { amount: 100_000, account, document },
            id(),
          );
        const worker = pick(people);
        const worked = opened + (0.1 + random() * 2) * DAY;
        if (random() < 0.06) {
          op(
            'repair.ticket_cancelled',
            worked,
            { reason: random() < writes ? pick(REASONS) : '', fee: random() < 0.3 ? 25_000 : 0 },
            ticket,
            pick(people),
          );
          continue;
        }
        if (work[0] !== 'software') {
          const itemId = idOf(
            500 + PHONES.findIndex((one) => one[1] === model) * 10 + WORK.indexOf(work),
          );
          op('inventory.item_taken', worked, { itemId, qty: 1, use: document }, id(), worker);
        }
        const back = worked + (0.1 + random() * 3) * DAY;
        op(
          'money.payment_received',
          back,
          {
            amount: price - (paid ? 100_000 : 0),
            account: pick(['drawer', 'bank', 'qris']),
            document,
          },
          id(),
        );
        op('repair.device_returned', back + 60_000, {
          note: '',
          receivedBy: random() < 0.1 ? 'keluarga' : null,
        });
      }
      if (count > 0) {
        put(ago, {
          type: 'money.cash_counted',
          at: start + 21 * HOUR,
          storeId: shop.id,
          userId: people[0]!,
          entityId: id(),
          payload: {
            amount: 1_000_000 + Math.round(random() * 400) * 10_000,
            difference: random() < 0.9 ? 0 : -5_000,
          },
        });
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** The cases in a made-up year, found as the server does over its log. */
export async function casesIn(ops: readonly MadeUpOp[]): Promise<Case[]> {
  const before = new Map<string, EarlierOp[]>();
  const byType = new Map<string, Facts[]>();
  const counts = new Map<string, Counted>();
  const days = new Map<string, CountedDay>();
  for (const [at, op] of ops.entries()) {
    const document = (op.payload['document'] as { id: string } | undefined)?.id;
    const key = document ?? op.entityId;
    const earlier = before.get(key) ?? [];
    const recorded: RecordedOp = {
      ...op,
      id: `op-${String(at)}`,
      receivedAt: op.at,
      before: [...earlier],
    };
    const of = byType.get(op.type);
    if (of === undefined) byType.set(op.type, [factsOf(recorded)]);
    else of.push(factsOf(recorded));
    const { type, at: when, userId } = op;
    earlier.push({
      type,
      at: when,
      userId,
      amount: (op.payload['amount'] as number | undefined) ?? null,
    });
    before.set(key, earlier);
    const ago = Math.floor((END - 1 - when) / DAY);
    const week = HISTORY_WEEKS - 1 - Math.floor(ago / 7);
    if (week < 0) continue;
    const { storeId } = op;
    const inWeek = `${type}|${storeId}|${userId}|${String(week)}`;
    counts.set(inWeek, {
      type,
      storeId,
      userId,
      week,
      count: (counts.get(inWeek)?.count ?? 0) + 1,
    });
    const onDay = `${type}|${storeId}|${String(ago)}`;
    days.set(onDay, { type, storeId, ago, count: (days.get(onDay)?.count ?? 0) + 1 });
  }
  const found: Case[] = [];
  for (const [type, facts] of byType) found.push(...(await casesOfType(type, facts, END)));
  return [
    ...found,
    ...volumeCases([...counts.values()]),
    ...silentCases([...days.values()], new Map()),
  ];
}
