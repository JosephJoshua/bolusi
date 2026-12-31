// When the weekly check runs and who reads it (docs/ai.md, "Weekly check"): every Monday morning,
// once per business, before the main owner is told. It is shown with the summary of the Sunday it
// ends on, to the main owner alone.
import type { ForTenant, TenantDb } from '@bolusi/db-server';
import { addStoreDays, storeDayOf, type AiFindingVerdict, type WeekCheck } from '@bolusi/schemas';
import { sql } from 'kysely';

import type { AuthDirectory } from '../auth/directory.js';
import { isTenantAdmin } from '../auth/permissions.js';
import { sendWeekReady, type PushDeliveryDeps } from '../push/fanout.js';
import { mondayOf } from '../unusual/read.js';
import { uuidv7 } from '../uuidv7.js';

import type { AiGateway } from './gateway.js';
import { asShown, checkWeek, KeptFindings } from './weekly-check.js';

const LOOK_EVERY_MS = 60_000;
const HOUR_MS = 3_600_000;
/** Told on Monday from this hour (WIT), before the stores are busy; a late start still tells until night. */
const FROM_HOUR = 7;
const UNTIL_HOUR = 21;
/** How long a check is taken for: past it unfinished, it is tried again. */
const TAKEN_MS = 30 * 60_000;
const TRIES_MAX = 3;

export interface WeeklyRunDeps {
  readonly authDirectory: Pick<AuthDirectory, 'findEveningTenants'>;
  readonly ai?: AiGateway | undefined;
  readonly forTenant: ForTenant;
  readonly pushDelivery: PushDeliveryDeps;
  readonly now: () => number;
}

/** The end of the week whose check is due at `now`: this Monday's 00.00, or null on other hours. */
export function weekDue(now: number): number | null {
  const monday = mondayOf(now);
  const hours = (now - monday) / HOUR_MS;
  return hours >= FROM_HOUR && hours < UNTIL_HOUR ? monday : null;
}

/** Takes the week's check for this server; false when it is done, taken or given up. */
async function take(db: TenantDb, tenantId: string, week: string, now: number): Promise<boolean> {
  const taken = await db
    .insertInto('aiWeekChecks')
    .values({ tenantId, week, claimedAt: now, tries: 1 })
    .onConflict((oc) =>
      oc
        .columns(['tenantId', 'week'])
        .doUpdateSet((eb) => ({ claimedAt: now, tries: eb('aiWeekChecks.tries', '+', 1) }))
        .where('aiWeekChecks.doneAt', 'is', null)
        .where('aiWeekChecks.claimedAt', '<=', String(now - TAKEN_MS))
        .where('aiWeekChecks.tries', '<', TRIES_MAX),
    )
    .returning('week')
    .executeTakeFirst();
  return taken !== undefined;
}

/** Checks the week of every business that is due, and tells its main owner; one's trouble stops no other. */
export async function runDueWeekChecks(deps: WeeklyRunDeps): Promise<void> {
  const { ai } = deps;
  const end = weekDue(deps.now());
  if (end === null || ai?.paidKeyFor?.('weeklyCheck') !== true) return;
  const week = storeDayOf(end - 1);
  for (const tenantId of await deps.authDirectory.findEveningTenants()) {
    try {
      if (!(await deps.forTenant(tenantId, (db) => take(db, tenantId, week, deps.now())))) continue;
      const done = await checkWeek(
        { ai, forTenant: deps.forTenant, now: deps.now, newId: uuidv7 },
        tenantId,
        end,
      );
      await deps.forTenant(tenantId, (db) =>
        db
          .updateTable('aiWeekChecks')
          .set({
            doneAt: String(deps.now()),
            model: done?.model ?? null,
            findings: done === null ? null : JSON.stringify(done.findings),
            looked: JSON.stringify(done?.looked ?? []),
          })
          .where('week', '=', week)
          .execute(),
      );
      if (done === null) continue;
      await sendWeekReady(deps.pushDelivery, {
        tenantId,
        day: week,
        found: done.findings.length > 0 || done.looked.some((one) => one.why === ''),
      });
    } catch (error) {
      console.error('weekly check failed', { tenantId, week, error });
    }
  }
}

/** Looks every minute until stopped; one look at a time. */
export function startWeekChecks(deps: WeeklyRunDeps, everyMs = LOOK_EVERY_MS): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    runDueWeekChecks(deps)
      .catch((error: unknown) => console.error('weekly check failed', error))
      .finally(() => {
        running = false;
      });
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** The person a week's check is shown to. */
export interface WeekReader {
  readonly tenantId: string;
  readonly userId: string;
}

/** The check of the week that ended on `day`, for the main owner; null for anyone else or without one. */
export async function visibleWeek(
  db: TenantDb,
  day: string,
  { tenantId, userId }: WeekReader,
): Promise<WeekCheck | null> {
  const row = await db
    .selectFrom('aiWeekChecks')
    .select('findings')
    // The cases nobody has an answer to; counted here, for each carries the changes behind it.
    .select(
      sql<number>`jsonb_array_length(jsonb_path_query_array(looked, '$[*] ? (@.why == "")'))`.as(
        'unchecked',
      ),
    )
    .where('week', '=', day)
    .where('doneAt', 'is not', null)
    .executeTakeFirst();
  if (row === undefined || row.findings === null) return null;
  if (!(await isTenantAdmin(db, tenantId, userId))) return null;
  return {
    from: addStoreDays(day, -6),
    to: day,
    findings: KeptFindings.parse(row.findings).map(asShown),
    unchecked: row.unchecked,
  };
}

/** The main owner's word on a finding of the weekly check; false when there is none such for them. */
export async function judgeWeekFinding(
  db: TenantDb,
  args: {
    readonly id: string;
    readonly reader: WeekReader;
    readonly verdict: AiFindingVerdict | null;
    readonly now: number;
  },
): Promise<boolean> {
  const { id, reader, verdict, now } = args;
  if (!(await isTenantAdmin(db, reader.tenantId, reader.userId))) return false;
  const row = await db
    .selectFrom('aiWeekChecks')
    .select(['week', 'findings'])
    .where((eb) => eb('findings', '@>', JSON.stringify([{ id }])))
    .forUpdate()
    .executeTakeFirst();
  if (row === undefined) return false;
  const findings = KeptFindings.parse(row.findings).map((one) =>
    one.id === id ? { ...one, verdict, verdictAt: verdict === null ? null : now } : one,
  );
  await db
    .updateTable('aiWeekChecks')
    .set({ findings: JSON.stringify(findings) })
    .where('week', '=', row.week)
    .execute();
  return true;
}
