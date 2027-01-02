// The tools of Tanya AI that read the parts of a store beside its servisan, sales and pay (docs/ai.md,
// "What it can look up"): the money of its bank, QRIS and card accounts, repairs done outside, what
// stores ask each other for, opening hours and the staff's weeks. Each result says what it does not
// hold, so nothing left out is taken for nothing recorded.
import { formatMoney, formatNumber, t } from '@bolusi/i18n';
import { inventoryModule, moneyModule, payModule } from '@bolusi/modules';
import { INVENTORY_PERMISSION, ti } from '@bolusi/modules/inventory';
import {
  accountVisibleTo,
  centralStoreIds,
  FEE_KINDS,
  MONEY_PERMISSION,
} from '@bolusi/modules/money';
import {
  otherStartsText,
  PAY_PERMISSION,
  storeStarts,
  tpay,
  WEEKDAYS,
  ownStart,
  weekNow,
  changedDays,
  endOf,
  type WorkDay,
} from '@bolusi/modules/pay';
import {
  currentHours,
  outsideJobsMoney,
  REPAIR_PERMISSION,
  repairModule,
  tn,
  type OutsideJobMoney,
} from '@bolusi/modules/repair';
import type { TenantDb } from '@bolusi/db-server';
import { storeDayOf, storeDaysSince } from '@bolusi/schemas';
import { z } from 'zod';

import { appReads, staffOf } from './app-reads.js';
import { everyStore, shortDay } from './app-tools.js';
import { accountNames, dayStart } from './catalog.js';
import {
  entries,
  facts,
  figure,
  goods,
  newestFirst,
  pieces,
  said,
  within,
  type EntryOf,
} from './entry-kit.js';
import {
  day,
  looks,
  over,
  says,
  storeIds,
  storesFor,
  tool,
  ToolRefusal,
  wordsIn,
  type AskPerson,
} from './tool-kit.js';

const DAY_MS = 86_400_000;
/** The days of card settlements, moves and requests read when none are asked. */
const RECENT_DAYS = 31;
/** The goods of a request are read while no more than this many are listed. */
const DETAILED_MAX = 5;

/** Where in Bolusi an outside repair is paid, by the app's own words. */
export function payOutsideAt(): string {
  return `Menu Servisan, buka servisannya, bagian "${tn('repair.outside.cost.title')}", tombol "${tn('repair.outside.pay')}"`;
}

/** Repairs done outside that are not settled: no cost said yet, some still to pay, or paid too much. */
export async function openOutsideJobs(
  db: TenantDb,
  scope: { readonly tenantId: string; readonly storeId: string },
): Promise<OutsideJobMoney[]> {
  return (await outsideJobsMoney(db as never, scope)).filter((job) => job.stage !== 'settled');
}

/** Paying for work, rather than buying something on the way there. */
const PAYS =
  /^(?:(?:di)?bayar\w*|lunas\w*|utang\w*|hutang\w*|upah\w*|ongkos\w*|jasa|servis\w*|perbaik\w*)$/;
/** What stands right before the name of who is paid: "bayar pak Hengky", "servis LCD ke Hengky". */
const PAID_TO = new Set('ke kepada sama buat untuk teknisi tukang luar dp sisa cicilan'.split(' '));
/** Going there or bringing something: the fuel or the driver is paid, not who lives there. */
const ERRAND =
  /^(?:bensin|bbm|solar|ojek|ojol|gojek|grab|maxim|taksi|angkot|kurir|ongkir|parkir|transport\w*|rumah|tempat|antar\w*|jemput\w*)$/;

/** Words of a repair shop's name that a cost may say of anything. */
const SHOP_NAMES = new Set(['toko', 'servis', 'service', 'jasa', 'counter', 'cell', 'phone']);

/** Whether a cost said so pays this person: they are who the money goes to, not only named in it. */
function paysThem(said: readonly string[], name: string): boolean {
  const theirs = new Set(wordsIn(name).filter((word) => word.length > 2 && !SHOP_NAMES.has(word)));
  return said.some((word, at) => {
    if (!theirs.has(word)) return false;
    const rest = said.slice(0, at).filter((one) => !theirs.has(one));
    const before = rest.at(-1);
    const after = said.slice(at + 1).find((one) => !theirs.has(one));
    return (
      (before !== undefined && (PAYS.test(before) || PAID_TO.has(before))) ||
      (after !== undefined && /^(?:di)?bayar/.test(after))
    );
  });
}

/**
 * The outside technician a cost would pay for a repair of this store: one still to be settled, or
 * who has a phone now. `said`: the cost in each of its wordings. Null when none of them is paid, and
 * for whoever may not read that they repair for the store.
 */
export async function outsidePaid(
  db: TenantDb,
  { tenantId, storeId, holds }: Pick<AskPerson, 'tenantId' | 'storeId' | 'holds'>,
  said: readonly string[],
): Promise<string | null> {
  const wordings = said.map(wordsIn);
  const words = wordings.flat();
  if (!words.some((word) => PAYS.test(word)) || words.some((word) => ERRAND.test(word)))
    return null;
  if (!holds(REPAIR_PERMISSION.read, storeId) || !holds(MONEY_PERMISSION.read, storeId)) {
    return null;
  }
  const out = await db
    .selectFrom('repairTickets')
    .select('outTo')
    .where('storeId', '=', storeId)
    .where('outAt', 'is not', null)
    .where('outTo', 'is not', null)
    .execute();
  // A phone is also out at another store of the business, which is no technician.
  const stores = new Set(
    (await db.selectFrom('stores').select('name').execute()).map((one) =>
      one.name.trim().toLowerCase(),
    ),
  );
  const names = [
    ...(await openOutsideJobs(db, { tenantId, storeId })).map((job) => job.technician),
    ...out.map((row) => row.outTo!),
  ].filter((name) => !stores.has(name.trim().toLowerCase()));
  return names.find((name) => wordings.some((one) => paysThem(one, name))) ?? null;
}

/** What a total of bank fees up to today leaves out. */
export const FEES_TONIGHT =
  "What the bank kept of today's payments is counted tonight, so it is not in here yet: say so when they ask about today.";

/** Monday first: "Senin". */
const weekdays = (): string[] => WEEKDAYS.map((day) => t(`auth.overview.weekday.${day}`));

/** "08.30". */
const clockSaid = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}.${String(minutes % 60).padStart(2, '0')}`;

/** "08.00 pulang 15.00": the hours someone's own day says; empty where it goes by the store's. */
function dayHoursSaid(day: WorkDay): string {
  const start = ownStart(day);
  const end = endOf(day);
  return [
    ...(start === null ? [] : [clockSaid(start)]),
    ...(end === null ? [] : [tpay('pay.schedule.endAt', { time: clockSaid(end) })]),
  ].join(' ');
}

/** What someone outside did for a servisan, and what it cost. */
function jobEntry(
  job: OutsideJobMoney,
  { storeId, customerName, now }: { storeId: string; customerName: string; now: number },
): EntryOf {
  const left = job.price === null ? 0 : job.price - job.paid;
  return {
    id: job.id,
    storeId,
    title: job.technician,
    customerName,
    at: job.backAt,
    status: {
      text:
        job.stage === 'unpriced'
          ? tn('repair.outside.unpriced')
          : job.stage === 'overpaid'
            ? tn('repair.outside.overpaid', { amount: formatMoney(-left) })
            : job.stage === 'settled'
              ? tn('repair.outside.paid')
              : tn('repair.outside.unpaid'),
      alert: job.stage !== 'settled',
      ...(job.stage === 'settled' ? { good: true as const } : {}),
    },
    facts: facts(
      `Servisan ${job.ticketNumber}`,
      `${job.deviceBrand} ${job.deviceModel}`.trim(),
      `${job.lost ? 'Diserahkan' : 'HP kembali'} ${shortDay(job.backAt, now)}`,
    ),
    figures: [
      ...(job.price === null ? [] : [figure('Biaya', job.price)]),
      ...said(figure('Sudah dibayar', job.paid), figure('Belum dibayar', Math.max(0, left))),
    ],
    record: { kind: 'repair.ticket', id: job.ticketId },
  };
}

export const SHOP_TOOLS = {
  account_money: tool({
    description:
      'Read the money of bank, QRIS and card (EDC) accounts one by one, newest first. moves: money the owner moved between accounts or into a drawer, with the bank charge. fees: what the bank kept each day (potongan bank); for a total use count money.bankFees. card_machine: each EDC settlement slip against what Bolusi has, and payments not settled yet. rates: the fee set for each account now. Only owners see moves, fees and rates. Without days, the last month.',
    args: z.object({
      what: z.enum(['moves', 'fees', 'card_machine', 'rates']),
      from: day.optional(),
      to: day.optional(),
      storeIds,
    }),
    look: () => looks('accountMoney'),
    async run(args, on) {
      const permission =
        args.what === 'card_machine'
          ? MONEY_PERMISSION.checkPayments
          : MONEY_PERMISSION.recordAccountMoney;
      const ids = await storesFor(on, permission, args.storeIds);
      const app = appReads(on);
      const names = await accountNames(on.db, ids);
      const nameOf = (account: string | null): string =>
        account === 'cash' ? 'Laci' : (names.get(account ?? '') ?? 'Rekening');
      const during =
        over(args.from, args.to, on.now) ??
        ({ fromMs: on.now - RECENT_DAYS * DAY_MS, beforeMs: on.now + 1 } as const);
      const days = {
        from: storeDayOf(during.fromMs),
        to: storeDayOf(Math.min(during.beforeMs - 1, on.now)),
      };
      const rows: EntryOf[] = [];
      if (args.what === 'rates') {
        const without: string[] = [];
        for (const id of ids) {
          const { rows: rates } = await app.read(moneyModule.queries.methodFees, id, {});
          // Those a fee can be set for, as the account's own form offers it.
          const accounts = (
            await on.db
              .selectFrom('moneyAccounts')
              .select(['id', 'name', 'storeId', 'storeIdsJson'])
              .where('kind', 'in', [...FEE_KINDS])
              .where('active', '=', 1)
              .orderBy('name')
              .execute()
          ).filter((one) =>
            accountVisibleTo(
              { storeId: one.storeId, storeIds: centralStoreIds(one.storeIdsJson) },
              id,
            ),
          );
          for (const account of accounts) {
            const rate = rates.find((one) => one.accountId === account.id);
            if (rate === undefined) without.push(account.name);
            rows.push({
              id: `${id}:${account.id}`,
              storeId: id,
              title: account.name,
              facts: facts(
                rate === undefined
                  ? 'Biaya bank belum diatur'
                  : `Potongan ${(rate.percent / 100).toLocaleString('id-ID')}% dari setiap pembayaran`,
                rate === undefined || rate.freeUpTo === 0
                  ? null
                  : `Tanpa potongan sampai ${formatMoney(rate.freeUpTo)}`,
              ),
            });
          }
        }
        return entries(on, app, 'accountMoney', rows, {
          ...(without.length === 0 ? {} : { noFeeSetFor: [...new Set(without)] }),
        });
      }
      if (args.what === 'card_machine') {
        for (const id of ids) {
          const read = await app.read(moneyModule.queries.cardSettlements, id, {
            matchedSince: during.fromMs,
          });
          for (const row of read.rows) {
            if (row.entry !== null && !within(row.entry.createdAt, during)) continue;
            const { entry, difference } = row;
            rows.push({
              id: entry?.id ?? `${id}:${row.account}`,
              storeId: id,
              title: row.name,
              at: entry?.createdAt ?? on.now,
              status:
                entry === null
                  ? { text: 'Belum tutup EDC', alert: true }
                  : difference === 0
                    ? { text: 'Sama dengan Bolusi', alert: false, good: true }
                    : { text: 'Berbeda dari Bolusi', alert: true },
              facts: facts(
                entry === null ? null : `Settlement ${shortDay(entry.createdAt, on.now)}`,
                `${formatNumber(row.totals.payments)} pembayaran`,
              ),
              figures: [
                ...(entry === null ? [] : [figure('Total di struk', entry.amount)]),
                figure('Menurut Bolusi', row.totals.expected),
                ...(difference === null ? [] : said(figure('Selisih', difference))),
              ],
            });
          }
        }
        return entries(on, app, 'accountMoney', rows.sort(newestFirst), {
          ...days,
          holds: 'EDC settlements of these days, and payments still waiting for one',
        });
      }
      for (const id of ids) app.holds(MONEY_PERMISSION.recordAccountMoney, id);
      const book = await on.db
        .selectFrom('moneyOwnerEntries')
        .select(['id', 'storeId', 'kind', 'account', 'toAccount', 'amount', 'createdAt', 'name'])
        .where('storeId', 'in', [...ids])
        .where('kind', 'in', args.what === 'fees' ? ['bank_fee', 'bank_charged'] : ['bank_moved'])
        .where('voidedAt', 'is', null)
        .where('createdAt', '>=', String(during.fromMs))
        .where('createdAt', '<', String(during.beforeMs))
        .execute();
      // Money out of a bank into a drawer is the drawer's record; a shop's deposit is one the other way.
      const drawers =
        args.what === 'fees'
          ? []
          : await on.db
              .selectFrom('moneyEntries')
              .select(['id', 'storeId', 'account', 'amount', 'createdAt'])
              .select(['subKind', 'reason'])
              .where('storeId', 'in', [...ids])
              .where('kind', '=', 'cash_moved')
              .where('subKind', 'in', ['from_bank', 'deposit'])
              .where('voidedAt', 'is', null)
              .where('createdAt', '>=', String(during.fromMs))
              .where('createdAt', '<', String(during.beforeMs))
              .execute();
      const charges = new Map(
        args.what === 'fees'
          ? []
          : (
              await on.db
                .selectFrom('moneyOwnerEntries')
                .select(['moveId', 'amount'])
                .where('storeId', 'in', [...ids])
                .where('kind', '=', 'bank_charged')
                .where('voidedAt', 'is', null)
                .where('moveId', 'is not', null)
                .execute()
            ).map((row) => [row.moveId, Number(row.amount)] as const),
      );
      rows.push(
        ...book.map((row): EntryOf => ({
          id: row.id,
          storeId: row.storeId,
          title:
            row.kind === 'bank_moved'
              ? `${nameOf(row.account)} ke ${nameOf(row.toAccount)}`
              : `Biaya bank ${nameOf(row.account)}`,
          at: Number(row.createdAt),
          value: { value: Number(row.amount), unit: 'rp' },
          facts: facts(shortDay(Number(row.createdAt), on.now), row.name),
          figures: said(figure('Biaya bank', charges.get(row.id) ?? 0)),
        })),
        ...drawers.map((row): EntryOf => ({
          id: row.id,
          storeId: row.storeId,
          title:
            row.subKind === 'deposit'
              ? `Setor ke bank, ${nameOf(row.account)}`
              : `${nameOf(row.account)} ke laci`,
          at: Number(row.createdAt),
          value: { value: Number(row.amount), unit: 'rp' },
          facts: facts(shortDay(Number(row.createdAt), on.now), row.reason),
          figures: said(figure('Biaya bank', charges.get(row.id) ?? 0)),
        })),
      );
      return entries(on, app, 'accountMoney', rows.sort(newestFirst), {
        ...days,
        totalRp: rows.reduce((sum, row) => sum + (row.value?.value ?? 0), 0),
        ...(args.what === 'fees'
          ? {
              note: `Counted by Bolusi every night. Never advise recording them as Biaya toko: they would count twice.${
                during.beforeMs > dayStart(storeDayOf(on.now)) ? ` ${FEES_TONIGHT}` : ''
              }`,
            }
          : {}),
      });
    },
  }),

  outside_repairs: tool({
    description:
      'Read repairs done outside this store (Servis di luar): phones now with an outside technician or another store of the business, since when, and what is still owed to outside technicians for finished ones. Use it for "HP mana yang di teknisi luar", "utang ke pak Hengky", "bayar teknisi luar". An outside technician is no supplier and no customer.',
    args: z.object({
      who: z.string().optional().describe('the outside technician or store they named'),
      which: z.enum(['open', 'all']).describe('open: still outside or still to pay; all: paid too'),
      storeIds,
    }),
    look: (args) => looks('outsideJobs', args.who),
    async run(args, on) {
      const ids = await storesFor(on, REPAIR_PERMISSION.read, args.storeIds);
      const app = appReads(on);
      const { tenantId } = on.person;
      const stores = await everyStore(on);
      const rows: EntryOf[] = [];
      const owed: Record<string, number> = {};
      const noMoney: string[] = [];
      for (const id of ids) {
        app.holds(REPAIR_PERMISSION.read, id);
        const out = await on.db
          .selectFrom('repairTickets as r')
          .innerJoin('repairCustomers as c', 'c.id', 'r.customerId')
          .select([
            'r.id',
            'r.ticketNumber',
            'r.deviceBrand',
            'r.deviceModel',
            'r.outTo',
            'r.outAt',
          ])
          .select('c.name')
          .where('r.storeId', '=', id)
          .where('r.location', '=', 'in_store')
          .where('r.outAt', 'is not', null)
          .orderBy('r.outAt')
          .execute();
        rows.push(
          ...out.map((one): EntryOf => ({
            id: one.id,
            storeId: id,
            title: one.outTo ?? '',
            customerName: one.name,
            at: Number(one.outAt),
            status: { text: 'HP masih di sana', alert: false },
            facts: facts(
              `Servisan ${one.ticketNumber}`,
              `${one.deviceBrand} ${one.deviceModel}`.trim(),
              `Dikirim ${shortDay(Number(one.outAt), on.now)}`,
              `${formatNumber(storeDaysSince(Number(one.outAt), storeDayOf(on.now)))} hari`,
            ),
            record: { kind: 'repair.ticket', id: one.id },
          })),
        );
        if (!app.holds(MONEY_PERMISSION.read, id)) {
          noMoney.push(stores.get(id) ?? '');
          continue;
        }
        const scope = { tenantId, storeId: id };
        const jobs =
          args.which === 'open'
            ? await openOutsideJobs(on.db, scope)
            : await outsideJobsMoney(on.db as never, scope);
        const owner = new Map(
          (jobs.length === 0
            ? []
            : await on.db
                .selectFrom('repairTickets as r')
                .innerJoin('repairCustomers as c', 'c.id', 'r.customerId')
                .select(['r.id', 'c.name'])
                .where(
                  'r.id',
                  'in',
                  jobs.map((job) => job.ticketId),
                )
                .execute()
          ).map((row) => [row.id, row.name] as const),
        );
        for (const job of jobs) {
          if (!says(job.technician, args.who)) continue;
          rows.push(
            jobEntry(job, {
              storeId: id,
              customerName: owner.get(job.ticketId) ?? '',
              now: on.now,
            }),
          );
          const left = Math.max(0, (job.price ?? 0) - job.paid);
          if (left > 0) owed[job.technician] = (owed[job.technician] ?? 0) + left;
        }
      }
      // The other way: phones of a sister store being repaired here.
      const here = await on.db
        .selectFrom('repairStoreJobs')
        .select(['id', 'storeId', 'toStoreId', 'ticketNumber', 'deviceBrand', 'deviceModel'])
        .select(['sentAt', 'takenAt', 'takenTicketId'])
        .where('toStoreId', 'in', [...ids])
        .where('sentAt', 'is not', null)
        .where('returnedAt', 'is', null)
        .where('closedAt', 'is', null)
        .execute();
      rows.push(
        ...here.map((job): EntryOf => ({
          id: `in:${job.id}`,
          storeId: job.toStoreId,
          title: `HP dari toko ${stores.get(job.storeId) ?? ''}`,
          at: Number(job.sentAt),
          status:
            job.takenAt === null
              ? { text: 'Belum diterima', alert: true }
              : { text: 'Diperbaiki di sini', alert: false },
          facts: facts(
            job.ticketNumber === null ? null : `Servisan ${job.ticketNumber} di toko itu`,
            `${job.deviceBrand ?? ''} ${job.deviceModel ?? ''}`.trim(),
            `Dikirim ${shortDay(Number(job.sentAt), on.now)}`,
          ),
          record:
            job.takenTicketId === null ? null : { kind: 'repair.ticket', id: job.takenTicketId },
        })),
      );
      const listed = rows.filter((row) => says(row.title, args.who));
      return entries(on, app, 'outsideJobs', listed, {
        stillOwedRp: owed,
        ...(Object.keys(owed).length === 0 ? {} : { paidInBolusiAt: payOutsideAt() }),
        ...(noMoney.length === 0 ? {} : { amountsNotAllowedIn: noMoney }),
        ...(listed.length === 0 && args.who !== undefined
          ? { hint: 'Nobody outside goes by that name here: try without a name.' }
          : {}),
      });
    },
  }),

  stock_requests: tool({
    description:
      'List what stores asked each other for (Permintaan barang, "Minta barang"): who asked whom, for which goods, and whether it was sent, declined or still waits. The goods sent for one are find_transfers.',
    args: z.object({
      which: z.enum(['waiting', 'all']).describe('all: the answered ones of the last weeks too'),
      words: z.string().optional().describe('a store name or goods'),
      storeIds,
    }),
    look: (args) => looks('stockRequests', args.words),
    async run(args, on) {
      const ids = await storesFor(on, INVENTORY_PERMISSION.read, args.storeIds);
      const app = appReads(on);
      const stores = await everyStore(on);
      const seen = new Map<string, EntryOf>();
      for (const id of ids) {
        const page = await app.read(inventoryModule.queries.listStockRequests, id, { now: on.now });
        const wanted = page.rows.filter(
          (row) => !seen.has(row.id) && (args.which === 'all' || row.closedAs === null),
        );
        for (const row of wanted) {
          const lines =
            wanted.length > DETAILED_MAX && args.words === undefined
              ? []
              : ((
                  await app.read(inventoryModule.queries.getStockRequest, id, { requestId: row.id })
                ).rows[0]?.lines ?? []);
          seen.set(row.id, {
            id: row.id,
            storeId: id,
            title: `${stores.get(row.storeId) ?? '?'} minta ke ${stores.get(row.fromStoreId) ?? '?'}`,
            at: row.createdAt,
            value: { value: row.qty, unit: 'pieces' },
            status: {
              text: ti(
                `inventory.request.state.${row.closedAs ?? (row.direction === 'in' ? 'toSend' : 'waiting')}`,
              ),
              alert: row.closedAs === null,
              ...(row.closedAs === 'sent' ? { good: true as const } : {}),
            },
            facts: facts(
              `Diminta ${shortDay(row.createdAt, on.now)}`,
              row.createdByName === null ? null : `oleh ${row.createdByName}`,
              row.note,
              row.closeReason === null ? null : `Alasan: ${row.closeReason}`,
            ),
            lines: goods(lines.map((line) => `${pieces(line.qty)} ${line.name}`)),
          });
        }
      }
      const rows = [...seen.values()]
        .filter((row) => says([row.title, ...(row.lines ?? [])].join(' '), args.words))
        .sort(newestFirst);
      return entries(on, app, 'stockRequests', rows, {
        holds:
          args.which === 'waiting'
            ? 'only requests still waiting for an answer'
            : 'every request waiting, and those answered lately',
      });
    },
  }),

  store_hours: tool({
    description:
      'Read when stores are open (Jam buka toko): the hours of each weekday, and the dates a store is closed (tanggal tutup).',
    args: z.object({ storeIds }),
    look: () => looks('storeHours'),
    async run(args, on) {
      const ids = await storesFor(on, REPAIR_PERMISSION.read, args.storeIds);
      const app = appReads(on);
      const today = storeDayOf(on.now);
      const rows: EntryOf[] = [];
      for (const id of ids) {
        const record = (await app.read(repairModule.queries.storeHours, id, {})).rows[0]!;
        const { week } = currentHours(record);
        rows.push({
          id,
          storeId: id,
          title: `Jam buka ${(await everyStore(on)).get(id) ?? ''}`,
          facts: facts(
            record.weeks.length === 0 ? 'Belum pernah diatur: ini jam bawaan Bolusi' : null,
          ),
          lines: weekdays().map((name, index) => {
            const open = week[index] ?? null;
            return open === null
              ? `${name}: tutup`
              : `${name}: ${clockSaid(open.open)} sampai ${clockSaid(open.close)}`;
          }),
        });
        for (const closed of record.closures.filter((one) => one.toDay >= today)) {
          const [from, to] = [closed.fromDay, closed.toDay].map((one) =>
            shortDay(dayStart(one), on.now),
          );
          rows.push({
            id: closed.id,
            storeId: id,
            title: from === to ? `Tutup ${from ?? ''}` : `Tutup ${from ?? ''} sampai ${to ?? ''}`,
            at: dayStart(closed.fromDay),
            facts: facts(closed.note),
          });
        }
      }
      return entries(on, app, 'storeHours', rows, {
        closedDates: 'only those from today on; none listed means none is recorded',
      });
    },
  }),

  staff_schedule: tool({
    description:
      "Read the staff's schedule (Jadwal): each person's weekly days off (hari libur), start time (jam masuk) and, in a store on shifts, end time (jam pulang), the dates from today on that differ from their week, and the store's start time. Who came on a day is attendance.",
    args: z.object({
      name: z.string().optional().describe("a staff member's name"),
      storeIds,
    }),
    private: true,
    look: (args) => looks('schedules', args.name),
    async run(args, on) {
      const ids = await storesFor(on, PAY_PERMISSION.attendance, args.storeIds);
      const app = appReads(on);
      const names = weekdays();
      const rows: EntryOf[] = [];
      const storeStart: Record<string, string> = {};
      const stores = await everyStore(on);
      for (const id of ids) {
        const read = (
          await app.read(payModule.queries.attendance, id, {
            from: dayStart(storeDayOf(on.now)),
            to: dayStart(storeDayOf(on.now)) + DAY_MS,
          })
        ).rows[0]!;
        const start = read.starts.at(-1)?.startMinutes ?? null;
        const others = otherStartsText(storeStarts(start, read.hours));
        const ofDays = start === null ? '' : [clockSaid(start), others ?? []].flat().join(', ');
        storeStart[stores.get(id) ?? ''] = start === null ? 'not set' : ofDays;
        for (const one of await staffOf(on.db, id)) {
          if (!says(one.name, args.name)) continue;
          const week = weekNow(read.schedules, one.id);
          const off = names.filter((_, index) => week[index] === 'off');
          const own = names.flatMap((name, index) => {
            const said = dayHoursSaid(week[index] ?? null);
            return said === '' ? [] : [`${name} ${said}`];
          });
          const ofStore =
            start === null ? tpay('pay.schedule.noStoreStart') : `ikut jam toko, ${ofDays}`;
          rows.push({
            id: `${id}:${one.id}`,
            storeId: id,
            title: one.name,
            facts: facts(
              off.length === 0
                ? tpay('pay.schedule.noOff')
                : tpay('pay.schedule.offOn', { days: off.join(', ') }),
              own.length === 0
                ? start === null
                  ? tpay('pay.schedule.noStoreStart')
                  : `Masuk ${ofDays}, ikut jam toko`
                : `Masuk ${own.join(', ')}`,
              own.length > 0 && own.length + off.length < names.length
                ? `Hari lain: ${ofStore}`
                : null,
              ...changedDays(read.schedules, one.id, storeDayOf(on.now)).map(
                ({ day, work }) =>
                  `Khusus ${shortDay(dayStart(day), on.now)}: ${
                    work === 'off'
                      ? 'libur'
                      : ['masuk', dayHoursSaid(work)].filter((part) => part !== '').join(' ')
                  }`,
              ),
            ),
          });
        }
      }
      if (rows.length === 0 && args.name !== undefined) {
        throw new ToolRefusal('No staff member of these stores goes by that name.');
      }
      return entries(on, app, 'schedules', rows, { storeStartTime: storeStart });
    },
  }),
};
