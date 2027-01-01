// The tools of Tanya AI that read "Riwayat perubahan" (who changed what and when) and Pelanggan
// (docs/ai.md, "What it can look up"), as those pages read them and for whom they open.
import { formatPhone, t, translateRejection } from '@bolusi/i18n';
import { salesModule } from '@bolusi/modules';
import {
  AUDIT_AREAS,
  AUDIT_SHOWS,
  auditChanges,
  auditFacts,
  auditTitle,
  kindsOf,
} from '@bolusi/modules/audit';
import { INVENTORY_ITEM_ENTITY } from '@bolusi/modules/inventory';
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { PURCHASING_BILL_ENTITY } from '@bolusi/modules/purchasing';
import {
  REPAIR_CUSTOMER_ENTITY,
  REPAIR_PERMISSION,
  REPAIR_TICKET_ENTITY,
} from '@bolusi/modules/repair';
import {
  SALES_BILLING_ENTITY,
  SALES_CUSTOMER_ENTITY,
  SALES_PERMISSION,
  SALES_PRICES_ENTITY,
  SALES_SALE_ENTITY,
} from '@bolusi/modules/sales';
import { ASK_RECORDS_MAX, type AuditEntry, type ChatCardRef } from '@bolusi/schemas';
import { z } from 'zod';

import { isTenantAdmin } from '../auth/permissions.js';
import { PERM, TENANT_ADMIN_PERMISSION } from '../identity/permissions.js';
import { changeEntries, changeRows, type ChangeRow } from '../oplog/change-log.js';
import { recordNames } from '../oplog/op-details.js';

import { appReads } from './app-reads.js';
import { entries, facts, figure, goods, said, storeNameOf, type EntryOf } from './entry-kit.js';
import { searchItems } from './records.js';
import {
  day,
  looks,
  namedSo,
  over,
  says,
  storeIds,
  storesFor,
  tool,
  ToolRefusal,
  wordsIn,
  type ToolRun,
} from './tool-kit.js';

const DAY_MS = 86_400_000;
/** The most changes gone through for one question. */
const CHANGES_MAX = 2_000;
/** The values listed for one change. */
const VALUES_MAX = 8;
/** The people and kinds of change counted for the model. */
const COUNTED_MAX = 15;

// ── who changed what ────────────────────────────────────────────────────────────────────────

/** Records called by a customer's name: a customer, their KTP, a booking. */
const CUSTOMER_RECORD = /customer|booking/;

/** The page a change's record opens, where it has one. */
const OPENS: Readonly<Record<string, ChatCardRef['kind']>> = {
  [REPAIR_TICKET_ENTITY]: 'repair.ticket',
  [REPAIR_CUSTOMER_ENTITY]: 'repair.customer',
  [SALES_CUSTOMER_ENTITY]: 'repair.customer',
  [SALES_BILLING_ENTITY]: 'repair.customer',
  [SALES_SALE_ENTITY]: 'sales.sale',
  [INVENTORY_ITEM_ENTITY]: 'inventory.item',
  [SALES_PRICES_ENTITY]: 'inventory.item',
  [PURCHASING_BILL_ENTITY]: 'purchasing.bill',
};

interface Named {
  readonly id: string;
  readonly name: string;
}

/** The people whose changes they may read: everyone for the main owner, else their stores' own. */
async function people(on: ToolRun, ids: readonly string[], everyone: boolean): Promise<Named[]> {
  return on.db
    .selectFrom('users')
    .select(['id', 'name'])
    .where('isSystem', '=', false)
    .$if(!everyone, (qb) =>
      qb.where('id', 'in', (eb) =>
        eb.selectFrom('userStores').select('userStores.userId').where('storeId', 'in', ids),
      ),
    )
    .orderBy('name')
    .orderBy('id')
    .execute();
}

/** A record the log may be read for. */
interface LogRecord extends Named {
  readonly kind: 'servisan' | 'sale' | 'customer' | 'item' | 'staff member';
  readonly storeId: string | null;
}

const LIKE_SPECIAL = /[\\%_]/g;
/** The most records of a kind looked at, and named to a model that has to choose. */
const RECORDS_MAX = 10;

/** The records words may mean, by number or name; items taken off the list too. */
async function recordsNamed(
  on: ToolRun,
  words: string,
  ids: readonly string[],
  staff: readonly Named[],
): Promise<LogRecord[]> {
  const { db } = on;
  const typed = words.trim();
  const number = typed.toUpperCase();
  const tickets = await db
    .selectFrom('repairTickets')
    .select(['id', 'ticketNumber as name', 'storeId'])
    .where('ticketNumber', '=', number)
    .where('storeId', 'in', ids)
    .execute();
  const sales = await db
    .selectFrom('salesSales')
    .select(['id', 'saleNumber as name', 'storeId'])
    .where('saleNumber', '=', number)
    .where('storeId', 'in', ids)
    .execute();
  if (tickets.length + sales.length > 0) {
    return [
      ...tickets.map((one) => ({ ...one, kind: 'servisan' as const })),
      ...sales.map((one) => ({ ...one, kind: 'sale' as const })),
    ];
  }
  const parts = wordsIn(typed).map((word) => `%${word.replace(LIKE_SPECIAL, '\\$&')}%`);
  if (parts.length === 0) return [];
  const customers = await db
    .selectFrom('repairCustomers')
    .select(['id', 'name', 'storeId'])
    .where('storeId', 'in', ids)
    .where('joinedInto', 'is', null)
    .where((eb) => eb.and(parts.map((part) => eb('name', 'ilike', part))))
    .orderBy('updatedAt', 'desc')
    .limit(RECORDS_MAX * 5)
    .execute();
  const items = await db
    .selectFrom('inventoryItems')
    .select(['id', 'name'])
    .where((eb) => eb.and(parts.map((part) => eb('name', 'ilike', part))))
    .orderBy('name')
    .limit(RECORDS_MAX * 5)
    .execute();
  const all: LogRecord[] = [
    ...namedSo(staff, typed).map((one) => ({
      ...one,
      kind: 'staff member' as const,
      storeId: null,
    })),
    ...namedSo(customers, typed).map((one) => ({ ...one, kind: 'customer' as const })),
    ...items.map((one) => ({ ...one, kind: 'item' as const, storeId: null })),
  ];
  // The one called exactly so is meant, whatever else only holds the words.
  const exact = all.filter((one) => wordsIn(one.name).join(' ') === wordsIn(typed).join(' '));
  return exact.length > 0 ? exact : all;
}

/** A record by its name for the model: a customer's is a mark. */
const calledFor = ({ names }: ToolRun, one: LogRecord): string =>
  `${one.kind} ${one.kind === 'customer' ? (names.mark(one.name) ?? '') : one.name}`;

/** The one record meant, by its id or its words; the model chooses when there are several. */
async function recordMeant(
  on: ToolRun,
  words: string,
  ids: readonly string[],
  staff: readonly Named[],
): Promise<LogRecord> {
  const [id, name] = words.split('|', 2) as [string, string | undefined];
  const found = await recordsNamed(on, name ?? words, ids, staff);
  const chosen = name === undefined ? undefined : found.find((one) => one.id === id.trim());
  if (chosen !== undefined) return chosen;
  if (found.length === 1) return found[0]!;
  const reads = [{ permission: PERM.auditView, storeIds: ids }];
  if (found.length > 1) {
    const some = found.slice(0, RECORDS_MAX).map((one) => {
      const store = one.storeId === null ? '' : ` in ${storeNameOf(on, one.storeId)}`;
      const called = one.kind === 'customer' ? on.names.mark(one.name) : one.name;
      return `"${one.id}|${called ?? ''}" = ${calledFor(on, one)}${store}`;
    });
    throw new ToolRefusal(
      `Several records go by that. Call again with one of these as "record": ${some.join('; ')}.`,
      reads,
    );
  }
  const near = (await searchItems(on.db, words, 3)).map((one) => one.name);
  throw new ToolRefusal(
    `No record goes by that.${near.length === 0 ? '' : ` Items with a name like it: ${near.join('; ')}.`} Try its number, other words, or leave "record" out.`,
    reads,
  );
}

/**
 * The customers of the servisan and sales that changes are about, as marks: a reason often names
 * them.
 */
export async function markCustomers(
  { db, names }: ToolRun,
  rows: readonly ChangeRow[],
): Promise<void> {
  const about = [
    ...new Set(
      rows.flatMap((row) => {
        const document = (row.payload['document'] as { readonly id?: unknown } | undefined)?.id;
        return [row.entityId, document].filter((id): id is string => typeof id === 'string');
      }),
    ),
  ];
  if (about.length === 0) return;
  const of = (table: 'repairTickets' | 'salesSales') =>
    db.selectFrom(table).select('customerId').where('id', 'in', about);
  const customers = await db
    .selectFrom('repairCustomers')
    .select(['name', 'phone'])
    .where((eb) =>
      eb.or([
        eb('id', 'in', about),
        eb('id', 'in', of('repairTickets')),
        eb('id', 'in', of('salesSales')),
      ]),
    )
    .execute();
  for (const { name, phone } of customers) {
    names.mark(name);
    if (phone !== null) {
      names.mark(phone);
      names.mark(formatPhone(phone));
    }
  }
}

/** Words that say only that something was done, in no title or in nearly every one. */
const ONLY_CHANGED =
  /^(?:(?:di|me|meng)?(?:ubah|ganti|atur|set)(?:kan)?|perubahan|yang|di|oleh|ke)$/;

/** How often each comes up, the most first. */
function tally(all: readonly string[]): [string, number][] {
  const times = new Map<string, number>();
  for (const one of all) times.set(one, (times.get(one) ?? 0) + 1);
  return [...times].sort((a, b) => b[1] - a[1]).slice(0, COUNTED_MAX);
}

/** A change as "Riwayat perubahan" words it: what was done to what, by whom, and the values it set. */
export function changeEntry(entry: AuditEntry): EntryOf {
  const kind = OPENS[entry.entityType];
  // A record called by its customer keeps the name apart, for the model to read as a mark.
  const customer = CUSTOMER_RECORD.test(entry.entityType) ? entry.subject : null;
  return {
    id: entry.id,
    storeId: entry.storeId ?? '',
    ...(entry.storeName === null ? {} : { storeName: entry.storeName }),
    title: facts(auditTitle(entry), customer === null ? entry.subject : null).join(': '),
    customerName: customer,
    at: entry.at,
    status: entry.refusal === null ? null : { text: t('auth.audit.chip.refused'), alert: true },
    facts: facts(
      // Apart from whom it is about: one owner raises another's salary.
      entry.userName === null ? null : `Oleh ${entry.userName}`,
      ...auditFacts(entry, entry.subject),
      entry.note === null ? null : `Catatan: ${entry.note}`,
      entry.refusal === null
        ? null
        : translateRejection(entry.refusal.code, entry.refusal.reason).replace(/\.$/, ''),
    ),
    lines: goods(
      auditChanges(entry).map((one) => `${one.label}: ${one.before} → ${one.after}`),
      VALUES_MAX,
      'perubahan lainnya',
    ),
    record: kind === undefined || entry.entityId === null ? null : { kind, id: entry.entityId },
  };
}

// ── customers ───────────────────────────────────────────────────────────────────────────────

const REPAIRS = 'Servisan';
const PURCHASES = 'Pembelian';
const OWED = 'Belum dibayar';
const DEPOSIT = 'Titipan';
const visits = (row: EntryOf): number =>
  (row.figures ?? [])
    .filter((one) => one.label === REPAIRS || one.label === PURCHASES)
    .reduce((sum, one) => sum + one.value, 0);

const digits = (text: string): string => text.replace(/\D/g, '').replace(/^(?:62|0)/, '');

export const RECORD_TOOLS = {
  find_changes: tool({
    description:
      'Read the log of who did or changed what and when (Riwayat perubahan), newest first, with values before and after: prices, stock counts, salaries, roles, settings, cancelled servisan, deleted things. Only owners may. "byPerson" and "byChange" count all that fit.',
    args: z.object({
      record: z
        .string()
        .optional()
        .describe(
          'only one record: a servisan or sale number, a customer, an item, or a staff member',
        ),
      done: z
        .string()
        .optional()
        .describe('one word of what it was about, in Indonesian: "batal", "harga", "gaji", "stok"'),
      by_person: z.string().optional().describe('who did it: name, or "me" for the person asking'),
      area: z.enum(AUDIT_AREAS).optional().describe('part of the app'),
      show: z
        .enum(AUDIT_SHOWS)
        .optional()
        .describe(
          'changes: only those made; refused: only those turned down; access: sign-ins and blocked tries',
        ),
      from: day.optional(),
      to: day.optional(),
      storeIds,
    }),
    private: true,
    look: (args) => looks('changes', args.record ?? args.done),
    async run(args, on) {
      const ids = await storesFor(on, PERM.auditView, args.storeIds);
      const app = appReads(on);
      for (const id of ids) app.holds(PERM.auditView, id);
      // The business's own changes (roles, settings) are its main owner's to read, as on the page.
      const mainOwner = await isTenantAdmin(on.db, on.person.tenantId, on.person.userId);
      const business = mainOwner && (args.storeIds ?? []).length === 0;
      if (business) for (const id of ids) app.holds(TENANT_ADMIN_PERMISSION, id);
      const staff = await people(on, ids, mainOwner);
      const asked = args.by_person?.trim() ?? '';
      const by =
        asked === ''
          ? undefined
          : asked.toLowerCase() === 'me'
            ? [on.person.userId]
            : namedSo(staff, asked).map((one) => one.id);
      if (by?.length === 0)
        throw new ToolRefusal('Nobody whose changes they may read is called so.');
      const wanted = args.record?.trim() ?? '';
      const record = wanted === '' ? undefined : await recordMeant(on, wanted, ids, staff);
      const during = over(args.from, args.to, on.now);
      const newest = await changeRows(
        on.db,
        {
          entityId: record?.id,
          userIds: by,
          areas: args.area === undefined ? undefined : [args.area],
          from: during?.fromMs,
          to: during?.beforeMs,
        },
        { storeIds: ids, business },
        kindsOf(args.show === undefined ? ['changes', 'refused'] : [args.show])!,
        CHANGES_MAX + 1,
      );
      const read = newest.slice(0, CHANGES_MAX);
      // "ubah harga" is "Harga jual diatur" to the log: only "harga" tells changes apart.
      const done = wordsIn(args.done ?? '')
        .filter((word) => !ONLY_CHANGED.test(word))
        .join(' ');
      const rows = read.filter((row) => says(auditTitle(row), done));
      const shown = rows.slice(0, ASK_RECORDS_MAX);
      await markCustomers(on, shown);
      const names = await recordNames(
        on.db,
        [...new Set(rows.map((row) => row.userId))].map((entityId) => ({
          entityType: 'user',
          entityId,
        })),
      );
      return entries(
        on,
        app,
        'changes',
        (await changeEntries(on.db, shown)).map(changeEntry),
        {
          ...(record === undefined ? {} : { record: calledFor(on, record) }),
          ...(newest.length <= CHANGES_MAX
            ? {}
            : { incomplete: 'Only the newest changes were gone through: ask for fewer days.' }),
          ...(business
            ? {}
            : {
                notIncluded: `Changes for the whole business (selling prices, roles, settings) are not among these${
                  mainOwner
                    ? ': leave storeIds out to read them'
                    : '; only the main owner may read them. Say so if they ask about one'
                }.`,
              }),
          // Two people of one name are two lines.
          byPerson: tally(rows.flatMap((row) => row.userId ?? [])).map(([id, times]) => ({
            name: names.get(`user:${id}`) ?? '',
            times,
          })),
          byChange: Object.fromEntries(tally(rows.map(auditTitle))),
          ...(rows.length > 0 || read.length === 0
            ? {}
            : { otherChanges: Object.fromEntries(tally(read.map(auditTitle))) }),
        },
        { found: rows.length, ...(record === undefined ? {} : { about: record.name }) },
      );
    },
  }),

  find_customers: tool({
    description:
      "List a store's customers (Pelanggan): phone number (the mark among the facts), servisan and purchases so far, last visit, what they owe and their deposit (titipan; the DP on a servisan is not one, find_repairs has it). Use it for a customer's number, who comes most often, and who has not come for long.",
    args: z.object({
      words: z.string().optional().describe('customer name or phone number'),
      order: z
        .enum(['latest', 'most_visits', 'longest_away'])
        .optional()
        .describe('leave out for the latest first'),
      away_days: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('only those who have not come for at least this many days'),
      with_deposit: z.boolean().optional().describe('only those with a deposit left'),
      storeIds,
    }),
    look: (args) => looks('customers', args.words),
    async run(args, on) {
      const ids = await storesFor(on, REPAIR_PERMISSION.read, args.storeIds);
      const app = appReads(on);
      const words = args.words ?? '';
      const number = digits(words);
      const rows: EntryOf[] = [];
      let totalOwed = 0;
      const noMoney: string[] = [];
      for (const id of ids) {
        const page = await app.read(salesModule.queries.customers, id, {});
        // A phone holds the sales and the money of a store only for who may read them.
        const sales = app.holds(SALES_PERMISSION.read, id);
        const money = app.holds(MONEY_PERMISSION.read, id);
        if (!money) noMoney.push(storeNameOf(on, id));
        if (args.with_deposit === true && !money) continue;
        const lastAt = (row: (typeof page.rows)[number]) => (sales ? row.lastAt : row.lastRepairAt);
        for (const row of page.rows) {
          const records = [row, ...row.joined];
          const fits =
            records.some((one) => says(one.name, words)) ||
            (number.length >= 4 && records.some((one) => digits(one.phone ?? '').includes(number)));
          if (!fits) continue;
          if (args.with_deposit === true && row.deposit <= 0) continue;
          if (args.away_days !== undefined && lastAt(row) > on.now - args.away_days * DAY_MS) {
            continue;
          }
          totalOwed += money ? row.owed : 0;
          rows.push({
            id: row.id,
            storeId: id,
            title: row.name,
            customerName: row.name,
            at: lastAt(row),
            facts: facts(row.phone === null ? null : formatPhone(row.phone)),
            figures: said(
              figure(REPAIRS, row.repairs, 'count'),
              ...(sales ? [figure(PURCHASES, row.purchases, 'count')] : []),
              ...(money ? [figure(OWED, row.owed), figure(DEPOSIT, row.deposit)] : []),
            ),
            record: { kind: 'repair.customer', id: row.id },
          });
        }
      }
      if (args.with_deposit === true && noMoney.length === ids.length) {
        throw new ToolRefusal('This person is not allowed to read deposits.');
      }
      const last = (row: EntryOf): number => row.at ?? 0;
      rows.sort(
        args.order === 'most_visits'
          ? (a, b) => visits(b) - visits(a) || last(b) - last(a)
          : args.order === 'longest_away'
            ? (a, b) => last(a) - last(b)
            : (a, b) => last(b) - last(a),
      );
      for (const row of rows.slice(0, ASK_RECORDS_MAX)) {
        on.names.mark(row.title);
        for (const phone of row.facts ?? []) on.names.mark(phone);
      }
      return entries(on, app, 'customers', rows, {
        ...(noMoney.length === ids.length ? {} : { totalOwedRp: totalOwed }),
        ...(noMoney.length === 0 ? {} : { owedAndDepositNotAllowedIn: noMoney }),
        ...(rows.length === 0 && words !== '' ? { hint: 'Try fewer or other words.' } : {}),
      });
    },
  }),
};
