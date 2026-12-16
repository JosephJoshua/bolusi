// Times Beranda and Laporan as the main owner opens them, over a business loaded by
// `load-busy-year.ts` with FOLD=1:
//
//   DATABASE_URL=postgres://bolusi_app:...@127.0.0.1:5432/bolusi \
//     pnpm --filter @bolusi/server exec tsx scripts/time-reports.ts --tenant <id>
//
// Each read runs cold once, then the median of RUNS warm runs (3 by default), straight against the database (no
// HTTP), so the numbers are the server's own counting time. ONLY=balance times just those reads.
import { parseArgs } from 'node:util';

import { PLATFORM_PERMISSION } from '@bolusi/core';
import { forTenant, type TenantDb } from '@bolusi/db-server';
import { OVERVIEW_PERIODS, REPORTS } from '@bolusi/schemas';

import { storeDay } from '../src/ai/ask.js';
import { overviewCards } from '../src/ai/overview.js';
import { daySummary } from '../src/ai/summary.js';
import { storesGranting } from '../src/auth/permissions.js';
import { runReport } from '../src/reports/reports.js';

const DAY_MS = 86_400_000;

/** ONLY=balance: time just the reads whose label holds this. */
const only = process.env['ONLY'];

/** RUNS=7: warm runs per read, for a steadier median on a busy machine. */
const warmRuns = Math.max(1, Number(process.env['RUNS'] ?? 3));

async function timed(label: string, read: () => Promise<unknown>): Promise<string> {
  if (only !== undefined && !label.includes(only)) return '';
  const runs: number[] = [];
  for (let i = 0; i <= warmRuns; i += 1) {
    const at = performance.now();
    await read();
    runs.push(performance.now() - at);
  }
  const warm = runs.slice(1).sort((a, b) => a - b)[Math.floor(warmRuns / 2)]!;
  return `${runs[0]!.toFixed(0).padStart(7)} ms cold ${warm.toFixed(0).padStart(7)} ms warm  ${label}`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { tenant: { type: 'string' } } });
  const tenantId = values.tenant;
  if (tenantId === undefined) throw new Error('usage: time-reports --tenant <id>');
  const now = Date.now();
  const today = storeDay(now);
  const owner = await forTenant(tenantId, (db: TenantDb) =>
    db
      .selectFrom('users')
      .select('id')
      .where('loginIdentifier', 'is not', null)
      .where('isSystem', '=', false)
      .orderBy('createdAt')
      .executeTakeFirstOrThrow(),
  );
  const readableIn = (db: TenantDb) => async (permissionId: string) =>
    (await storesGranting(db, { userId: owner.id, tenantId, permissionId })).storeIds;
  const storeIds = await forTenant(tenantId, (db: TenantDb) =>
    readableIn(db)(PLATFORM_PERMISSION.viewOverview),
  );
  // Each read in a transaction of its own, as each request to the server is.
  const request = (read: (db: TenantDb) => Promise<unknown>) => () => forTenant(tenantId, read);
  const lines: string[] = [];
  for (const period of OVERVIEW_PERIODS) {
    lines.push(
      await timed(
        `Beranda ${period}`,
        request((db) =>
          overviewCards(db, { period, storeId: undefined, today, now } as never, readableIn(db)),
        ),
      ),
    );
  }
  lines.push(
    await timed(
      'Beranda summary (yesterday)',
      request((db) => daySummary(db, storeDay(now - DAY_MS), readableIn(db), now)),
    ),
  );
  for (const [span, days] of [
    ['month', 30],
    ['year', 365],
  ] as const) {
    for (const report of REPORTS) {
      lines.push(
        await timed(
          `Laporan ${report} (${span})`,
          request((db) =>
            runReport(
              db,
              { report, from: storeDay(now - (days - 1) * DAY_MS), to: today } as never,
              storeIds,
              readableIn(db),
              now,
              today,
            ),
          ),
        ),
      );
    }
  }
  process.stdout.write(`${lines.filter((line) => line !== '').join('\n')}\n`);
  process.exit(0);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
