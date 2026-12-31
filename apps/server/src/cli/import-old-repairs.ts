// Loads a store's servisan from the system it used before Bolusi (docs/production.md, "Old
// servisan"). It shows what the file holds and saves nothing without --save. What it prints never
// names a customer.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import type { ForTenant } from '@bolusi/db-server';
import { addStoreDays, storeDayOf } from '@bolusi/schemas';

import { firstDayStart, readOldFile, type OldFile, type OldRepair } from '../old-repairs/file.js';
import { replaceOldRepairs } from '../old-repairs/store.js';

const USAGE = `usage: import-old-repairs <file.jsonl> --tenant-id ID --store-name S --until YYYY-MM-DD [--save]
       import-old-repairs --remove --tenant-id ID --store-name S
`;
const MONTHS_SHOWN = 13;
const DAYS_SHOWN = 90;
/** Words not matched are shown only when this many servisan have them: no single one is told. */
const COMMON_FROM = 5;
const COMMON_MAX = 15;

export interface ImportArgs {
  readonly tenantId: string;
  readonly storeName: string;
  /** Null takes the store's old servisan away. */
  readonly file: { readonly text: string; readonly until: string } | null;
  readonly save: boolean;
}

const share = (part: number, all: number): string =>
  `${String(part)} (${String(all === 0 ? 0 : Math.round((part / all) * 100))}%)`;

function common(repairs: readonly OldRepair[], wordOf: (one: OldRepair) => string | null): string {
  const times = new Map<string, number>();
  for (const one of repairs) {
    const word = wordOf(one)?.toUpperCase().replace(/\s+/g, ' ');
    if (word) times.set(word, (times.get(word) ?? 0) + 1);
  }
  return [...times]
    .filter(([, count]) => count >= COMMON_FROM)
    .sort((a, b) => b[1] - a[1])
    .slice(0, COMMON_MAX)
    .map(([word, count]) => `${word} (${String(count)})`)
    .join(', ');
}

/** What a file holds, for whoever decides to save it. */
export function describeOldFile({ repairs, after }: OldFile, until: string): string[] {
  const real = repairs.filter((one) => !one.enteredTwice);
  const priced = real.filter((one) => one.status === 'done' && one.price > 0);
  const usable = priced.filter((one) => one.model !== null && one.repairTypes !== null);
  const days = new Map<string, number>();
  const months = new Map<string, OldRepair[]>();
  for (const one of real) {
    const day = storeDayOf(one.enteredAt);
    days.set(day, (days.get(day) ?? 0) + 1);
    const month = months.get(day.slice(0, 7)) ?? [];
    month.push(one);
    months.set(day.slice(0, 7), month);
  }
  const empty = Array.from({ length: DAYS_SHOWN }, (_, ago) => addStoreDays(until, -1 - ago))
    .filter((day) => !days.has(day))
    .reverse();
  return [
    `${String(repairs.length)} servisan before ${until}, ${String(after)} from then on left out`,
    `entered twice by mistake: ${String(repairs.length - real.length)}`,
    `prices that can be compared: ${share(usable.length, priced.length)} of the repaired ones`,
    `phones not matched: ${common(priced, (one) => (one.model === null ? one.device : null))}`,
    `repairs not matched: ${common(priced, (one) => (one.repairTypes === null ? one.repair : null))}`,
    `the last ${String(MONTHS_SHOWN)} months, servisan and how many were cancelled:`,
    ...[...months]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-MONTHS_SHOWN)
      .map(([month, of]) => {
        const cancelled = of.filter((one) => one.status === 'cancelled').length;
        return `  ${month}  ${String(of.length)}, cancelled ${share(cancelled, of.length)}`;
      }),
    `days without any in the last ${String(DAYS_SHOWN)}: ${empty.length === 0 ? 'none' : empty.join(', ')}`,
  ];
}

/** Reads, shows and, when asked, saves a store's old servisan, all of it or nothing. */
export async function importOldRepairs(
  forTenant: ForTenant,
  { tenantId, storeName, file, save }: ImportArgs,
  say: (line: string) => void,
): Promise<void> {
  await forTenant(tenantId, async (db) => {
    const stores = await db
      .selectFrom('stores')
      .select('id')
      .where('name', '=', storeName)
      .where('kind', '=', 'store')
      .where('closedAt', 'is', null)
      .execute();
    if (stores.length !== 1) {
      throw new Error(`${String(stores.length)} open stores have that name in this business`);
    }
    const storeId = stores[0]!.id;
    const { count } = await db
      .selectFrom('oldRepairs')
      .select((eb) => eb.fn.countAll().as('count'))
      .where('storeId', '=', storeId)
      .executeTakeFirstOrThrow();
    let repairs: readonly OldRepair[] = [];
    if (file !== null) {
      const catalog = await db
        .selectFrom('phoneModels')
        .select(['brand', 'name as model'])
        .execute();
      if (catalog.length === 0) say('the phone catalog is not loaded, so no price can be compared');
      const read = readOldFile(file.text, file.until, catalog);
      ({ repairs } = read);
      if (repairs.length === 0) throw new Error('the file holds no servisan before that day');
      for (const line of describeOldFile(read, file.until)) say(line);
      const early = await db
        .selectFrom('repairTickets')
        .select((eb) => eb.fn.countAll().as('count'))
        .where('storeId', '=', storeId)
        .where('createdAt', '<', String(firstDayStart(file.until)))
        .executeTakeFirstOrThrow();
      if (Number(early.count) > 0) {
        say(
          `careful: ${String(early.count)} servisan in Bolusi are from before ${file.until} and would count beside the old ones`,
        );
      }
    }
    say(`saved for this store until now: ${String(count)}`);
    if (!save) {
      say('nothing was saved: run it again with --save');
      return;
    }
    await replaceOldRepairs(db, { tenantId, storeId }, repairs);
    say(`saved: ${String(repairs.length)}`);
  });
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    allowPositionals: true,
    options: {
      'tenant-id': { type: 'string' },
      'store-name': { type: 'string' },
      until: { type: 'string' },
      save: { type: 'boolean', default: false },
      remove: { type: 'boolean', default: false },
    },
  });
  const { 'tenant-id': tenantId, 'store-name': storeName, until, remove } = values;
  const [path] = positionals;
  const wellFormed = remove
    ? positionals.length === 0
    : positionals.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(until ?? '');
  if (!tenantId || !storeName || !wellFormed) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const { forTenant } = await import('@bolusi/db-server');
  await importOldRepairs(
    forTenant,
    {
      tenantId,
      storeName,
      file: remove ? null : { text: readFileSync(path!, 'utf8'), until: until! },
      save: values.save || remove,
    },
    (line) => process.stdout.write(`${line}\n`),
  );
  process.exit(0);
}

if (/import-old-repairs\.[jt]s$/.test(process.argv[1] ?? '')) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
