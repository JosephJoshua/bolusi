// The business's monthly AI budget in Rupiah (docs/ai.md), set by the main owner. Before each model call the gateway reserves its
// worst-case cost under a per-business lock, so two calls at once cannot both take the last rupiah;
// after the call it settles the real cost. Scans keep a share of the business limit that the other
// features cannot spend, and every feature switches to its cheaper models once most of what it may
// spend is gone.
import { AI_SCAN_FEATURES, STORE_UTC_OFFSET_MS, type AiFeature } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { sql } from 'kysely';

import type { AiAccount } from './models.js';

/** A business with no limit of its own gets this much a month (Joseph, 2026-11-28). */
export const DEFAULT_LIMIT_RP = 500_000;
/** The share of the business limit kept for scans. */
export const SCAN_SHARE = 0.2;
/** Past this share of what it may spend, a feature uses its cheaper models. */
export const ECONOMY_AT = 0.8;
/** A reservation older than this was left by a call that never settled (a crash) and no longer counts. */
export const STALE_RESERVATION_MS = 15 * 60_000;

/** The stores' clock, Waktu Indonesia Timur (UTC+9): months start at midnight there. */
const WIT_OFFSET_MS = STORE_UTC_OFFSET_MS;

export function monthOf(at: number): { readonly label: string; readonly start: number } {
  const wit = new Date(at + WIT_OFFSET_MS);
  const year = wit.getUTCFullYear();
  const month = wit.getUTCMonth();
  return {
    label: `${year}-${String(month + 1).padStart(2, '0')}`,
    start: Date.UTC(year, month, 1) - WIT_OFFSET_MS,
  };
}

export interface AiCaller {
  readonly tenantId: string;
  readonly storeId: string | null;
  readonly userId: string | null;
}

/** The call would pass the business's limit for the month. */
export class AiBudgetError extends Error {
  constructor() {
    super('AI budget used up');
    this.name = 'AiBudgetError';
  }
}

const isScan = (feature: string): boolean =>
  (AI_SCAN_FEATURES as readonly string[]).includes(feature);

export interface Spend {
  /** Thousandths of a Rupiah. */
  readonly all: number;
  readonly scans: number;
  /** Null: what no single store asked for. */
  readonly byStore: ReadonlyMap<string | null, number>;
  /** Null: what ran by itself. */
  readonly byUser: ReadonlyMap<string | null, number>;
  readonly byFeature: ReadonlyMap<string, number>;
}

/** What this month's calls cost so far: settled costs, plus reservations still in flight. */
export async function monthSpend(db: TenantDb, now: number): Promise<Spend> {
  const rows = await db
    .selectFrom('aiCalls')
    .select(['storeId', 'userId', 'feature'])
    .select(
      sql<string>`sum(CASE WHEN status = 'settled' THEN cost_mrp
        WHEN status = 'reserved' AND created_at > ${now - STALE_RESERVATION_MS} THEN reserved_mrp
        ELSE 0 END)`.as('milli'),
    )
    .where('createdAt', '>=', String(monthOf(now).start))
    .groupBy(['storeId', 'userId', 'feature'])
    .execute();
  let all = 0;
  let scans = 0;
  const byStore = new Map<string | null, number>();
  const byUser = new Map<string | null, number>();
  const byFeature = new Map<string, number>();
  const add = <K>(map: Map<K, number>, key: K, value: number) =>
    map.set(key, (map.get(key) ?? 0) + value);
  for (const row of rows) {
    const milli = Number(row.milli);
    all += milli;
    if (isScan(row.feature)) scans += milli;
    add(byStore, row.storeId, milli);
    add(byUser, row.userId, milli);
    add(byFeature, row.feature, milli);
  }
  return { all, scans, byStore, byUser, byFeature };
}

/** The business's monthly limit, in rupiah. */
export async function monthlyLimit(db: TenantDb): Promise<number> {
  const row = await db.selectFrom('aiLimits').select('monthlyRp').executeTakeFirst();
  return row === undefined ? DEFAULT_LIMIT_RP : Number(row.monthlyRp);
}

/** What a feature may spend of the month, and what is already spent; thousandths of a Rupiah. */
async function headroom(
  db: TenantDb,
  feature: AiFeature,
  now: number,
): Promise<{ readonly limit: number; readonly spent: number }> {
  const limit = (await monthlyLimit(db)) * 1000;
  const spend = await monthSpend(db, now);
  // Scans may use the whole limit; the others leave scans' unspent share alone.
  const keptForScans = isScan(feature) ? 0 : Math.max(0, limit * SCAN_SHARE - spend.scans);
  return { limit: limit - keptForScans, spent: spend.all };
}

/** Whether this call uses the feature's usual or cheaper models. Throws AiBudgetError with none left. */
export async function chooseTier(
  db: TenantDb,
  feature: AiFeature,
  now: number,
): Promise<'usual' | 'economy'> {
  const { limit, spent } = await headroom(db, feature, now);
  if (spent >= limit) throw new AiBudgetError();
  return spent >= limit * ECONOMY_AT ? 'economy' : 'usual';
}

/**
 * Reserve a call's worst-case cost, under the business's lock, and record the call. Throws
 * AiBudgetError, recording nothing, when the reservation would pass the limit.
 */
export async function reserveCall(
  db: TenantDb,
  call: {
    readonly id: string;
    readonly caller: AiCaller;
    readonly feature: AiFeature;
    readonly model: string;
    /** Which of the provider's keys it goes out on; a free key's call reserves nothing. */
    readonly account: AiAccount;
    readonly worstMilliRp: number;
    readonly now: number;
  },
): Promise<void> {
  // One business's reservations queue here; other businesses do not wait.
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`ai:${call.caller.tenantId}`}, 0))`.execute(
    db,
  );
  const { limit, spent } = await headroom(db, call.feature, call.now);
  if (spent + call.worstMilliRp > limit) throw new AiBudgetError();
  await db
    .insertInto('aiCalls')
    .values({
      id: call.id,
      tenantId: call.caller.tenantId,
      storeId: call.caller.storeId,
      userId: call.caller.userId,
      feature: call.feature,
      model: call.model,
      account: call.account,
      status: 'reserved',
      reservedMrp: String(call.worstMilliRp),
      createdAt: String(call.now),
    })
    .execute();
}

export async function settleCall(
  db: TenantDb,
  id: string,
  outcome: {
    /** What the business pays: nothing on a free key. */
    readonly costMilliRp: number;
    /** What it would have cost at the listed price. */
    readonly listMilliRp: number;
    readonly tokens: {
      readonly input: number;
      readonly cachedInput: number;
      readonly output: number;
    };
    readonly latencyMs: number;
    /** Set when the call failed; a failed call that was billed still settles at its cost. */
    readonly error?: string;
    readonly now: number;
  },
): Promise<void> {
  await db
    .updateTable('aiCalls')
    .set({
      status: outcome.error === undefined || outcome.costMilliRp > 0 ? 'settled' : 'failed',
      costMrp: String(outcome.costMilliRp),
      listMrp: String(outcome.listMilliRp),
      inputTokens: outcome.tokens.input,
      cachedTokens: outcome.tokens.cachedInput,
      outputTokens: outcome.tokens.output,
      latencyMs: outcome.latencyMs,
      error: outcome.error ?? null,
      settledAt: String(outcome.now),
    })
    .where('id', '=', id)
    .execute();
}
