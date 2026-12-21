// Read benchmark: every query a screen can open with no record picked (lists, reports, Beranda,
// Perlu dicek), timed on a device holding a store's whole history.
//
//   pnpm --filter @bolusi/modules bench:reads              # one year, 50 servisan and 120 sales a day
//   DAYS=30 pnpm --filter @bolusi/modules bench:reads      # a month, for a quick look
//   SLOW_MS=50 ...                                          # list only queries slower than this
//   SAVE=/tmp/year.db ...                                   # also keep the device database as a file
//
// The history is written through the real commands (store-history.ts) on the writer's own device
// database, which is what a counter that took the year in holds. Each query runs as the owner, who
// reads the most, with its default input (`{}`); one that needs a record picked is skipped. The first
// run is cold, then the median of five warm runs. These are Node numbers on this machine: a 4 GB
// counter PC is roughly 3-5x slower, a cheap phone on Hermes roughly 8-10x (sync-performance notes).
import type { AnyModuleDefinition } from '@bolusi/core';
import { sql } from 'kysely';

import { ALL_MODULES } from '../src/index.js';
import { writeStoreHistory } from './store-history.js';

const DAY_MS = 86_400_000;

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1]!;

async function main(): Promise<void> {
  const days = Number(process.env['DAYS'] ?? 365);
  const slowMs = Number(process.env['SLOW_MS'] ?? 0);
  const started = performance.now();
  const history = await writeStoreHistory({
    days,
    ticketsPerDay: Number(process.env['TICKETS_PER_DAY'] ?? 50),
    salesPerDay: Number(process.env['SALES_PER_DAY'] ?? 120),
    catalogItems: Number(process.env['CATALOG_ITEMS'] ?? 5_000),
    openTickets: 120,
    seed: 1,
    onDay: (day) => {
      if (day % 30 === 0) process.stderr.write(`  wrote day ${day}/${days}\n`);
    },
  });
  const h = history.writer;
  const save = process.env['SAVE'];
  if (save !== undefined) {
    await sql`VACUUM INTO ${sql.lit(save)}`.execute(h.db);
  }
  process.stderr.write(
    `History: ${days} days, ${history.tickets} servisan, ${history.sales} sales, ${history.ops.length} ops, written in ${((performance.now() - started) / 1000).toFixed(0)} s\n`,
  );
  const now = h.now();
  const month = { from: now - 30 * DAY_MS, to: now };
  const staff = [h.cashierId, h.technicianId, h.technician2Id, h.ownerId];
  // What a screen passes when it opens: the last month, today, the staff, a typed search.
  const inputs: Readonly<Record<string, unknown>> = {
    'repair.searchTickets': { text: 'samsung a14' },
    'repair.searchCustomers': { text: 'yohanis' },
    'repair.priceGaps': { since: now - 90 * DAY_MS },
    'repair.priceMargins': { since: now - 90 * DAY_MS },
    'inventory.listStockRequests': { now },
    'money.moneyPositions': month,
    'money.moneyEntries': month,
    'money.moneyEntries:year': { from: now - 365 * DAY_MS, to: now },
    'pay.payPeople': { userIds: staff, at: now },
    'pay.kasbonBalances': { userIds: staff },
    'pay.attendanceToday': { at: now },
    'pay.attendance': month,
    'sales.bonOverdue': { now },
    'sales.lostCarts': { paidBefore: now },
    'sales.daySales': { from: now - DAY_MS, to: now },
    'sales.daySales:month': month,
    'sales.findSales': { text: 'charger samsung' },
    'sales.saleCustomers': { text: 'yohanis' },
  };
  const context = {
    tenantId: h.tenantId,
    storeId: h.storeId,
    userId: h.ownerId,
    deviceId: h.deviceId,
  };
  // TRACE=a,b: the SQL statements those queries run, each with its time, to find the slow one.
  const traced = new Set(
    (process.env['TRACE'] ?? '').split(',').filter((name: string) => name !== ''),
  );
  let tracing = false;
  await h.db.getExecutor().provideConnection(async (connection) => {
    const run = connection.executeQuery.bind(connection);
    (connection as unknown as { executeQuery: typeof run }).executeQuery = (async (
      query: Parameters<typeof run>[0],
    ) => {
      const at = performance.now();
      const out = await run(query);
      const ms = performance.now() - at;
      if (tracing && ms >= 2)
        process.stdout.write(`    ${ms.toFixed(1)} ms  ${query.sql.slice(0, 600)}\n`);
      return out;
    }) as typeof run;
  });
  const results: { name: string; cold: number; warm: number; rows: number }[] = [];
  const skipped: string[] = [];
  for (const module of ALL_MODULES as unknown as readonly AnyModuleDefinition<never>[]) {
    const named = Object.entries(module.queries ?? {}).flatMap(([name, query]) => [
      [name, query, inputs[`${module.id}.${name}`] ?? {}] as const,
      ...Object.entries(inputs)
        .filter(([key]) => key.startsWith(`${module.id}.${name}:`))
        .map(([key, input]) => [key.slice(module.id.length + 1), query, input] as const),
    ]);
    for (const [name, query, input] of named) {
      const run = async (): Promise<{ ms: number; rows: number }> => {
        const at = performance.now();
        const out = (await h.runtime.queries.execute(query as never, input as never, context)) as {
          rows?: readonly unknown[];
        };
        return { ms: performance.now() - at, rows: out?.rows?.length ?? 0 };
      };
      if (traced.size > 0 && !traced.has(`${module.id}.${name}`)) continue;
      try {
        tracing = traced.has(`${module.id}.${name}`);
        if (tracing) process.stdout.write(`${module.id}.${name}\n`);
        const cold = await run();
        tracing = false;
        const warm: number[] = [];
        for (let i = 0; i < 5; i += 1) warm.push((await run()).ms);
        results.push({
          name: `${module.id}.${name}`,
          cold: cold.ms,
          warm: median(warm),
          rows: cold.rows,
        });
      } catch (error) {
        skipped.push(
          `${module.id}.${name} (${(error as { code?: string }).code ?? (error as Error).message.slice(0, 40)})`,
        );
      }
    }
  }
  results.sort((a, b) => b.cold - a.cold);
  const lines = results
    .filter((r) => r.cold >= slowMs)
    .map(
      (r) =>
        `${r.cold.toFixed(1).padStart(9)} ms cold ${r.warm.toFixed(1).padStart(9)} ms warm ${String(r.rows).padStart(5)} rows  ${r.name}`,
    );
  process.stdout.write(
    `${lines.join('\n')}\n\nTimed ${results.length}; skipped ${skipped.length}: ${skipped.join(', ')}\n`,
  );
  await h.close();
}

await main();
