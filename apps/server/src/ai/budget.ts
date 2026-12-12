// Monthly AI budgets in Rupiah (docs/ai.md). The owner sets a limit for the business and, if they
// like, for a store, a person or a feature. Before each model call the gateway reserves its
// worst-case cost under a per-business lock, so two calls at once cannot both take the last rupiah;
// after the call it settles the real cost. Scans keep a share of the business limit that the other
// features cannot spend, and every feature switches to its cheaper models once most of what it may
// spend is gone.
import {
  AI_SCAN_FEATURES,
  STORE_UTC_OFFSET_MS,
  type AiFeature,
  type AiLimitScope,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { sql } from 'kysely';

import type { AiAccount } from './models.js';

/** A business with no limit of its own gets this much a month (Joseph, 2026-11-28). */
export const DEFAULT_BUSINESS_LIMIT_RP = 500_000;
/** The share of the business limit kept for scans. */
export const SCAN_SHARE = 0.2;
/** Past this share of any limit that applies, a feature uses its cheaper models. */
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

/** A limit the call would pass; which one, so the owner is told what to raise. */
export class AiBudgetError extends Error {
  constructor(
    readonly scope: AiLimitScope,
    readonly scopeId: string,
  ) {
    super(`AI budget used up: ${scope} ${scopeId}`);
    this.name = 'AiBudgetError';
  }
}

const isScan = (feature: string): boolean =>
  (AI_SCAN_FEATURES as readonly string[]).includes(feature);

export interface Spend {
  /** Thousandths of a Rupiah. */
  readonly all: number;
  readonly scans: number;
  readonly byStore: ReadonlyMap<string, number>;
  readonly byUser: ReadonlyMap<string, number>;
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
  const byStore = new Map<string, number>();
  const byUser = new Map<string, number>();
  const byFeature = new Map<string, number>();
  const add = (map: Map<string, number>, key: string | null, value: number) => {
    if (key !== null) map.set(key, (map.get(key) ?? 0) + value);
  };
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

export type Limits = ReadonlyMap<string, number>;

export const limitKey = (scope: AiLimitScope, scopeId: string): string => `${scope}:${scopeId}`;

/** The business's limits, in rupiah, keyed by `limitKey`. The business's own is always present. */
export async function loadLimits(db: TenantDb): Promise<Limits> {
  const rows = await db.selectFrom('aiLimits').select(['scope', 'scopeId', 'monthlyRp']).execute();
  const limits = new Map(
    rows.map((r) => [limitKey(r.scope as AiLimitScope, r.scopeId), Number(r.monthlyRp)]),
  );
  if (!limits.has(limitKey('business', ''))) {
    limits.set(limitKey('business', ''), DEFAULT_BUSINESS_LIMIT_RP);
  }
  return limits;
}

interface Headroom {
  readonly scope: AiLimitScope;
  readonly scopeId: string;
  /** Thousandths of a Rupiah. */
  readonly limit: number;
  readonly spent: number;
}

/** Every limit this call counts against, with what is already spent under it. */
function headrooms(limits: Limits, spend: Spend, caller: AiCaller, feature: AiFeature): Headroom[] {
  const business = (limits.get(limitKey('business', '')) ?? DEFAULT_BUSINESS_LIMIT_RP) * 1000;
  // Scans may use the whole business limit; the others leave scans' unspent share alone.
  const keptForScans = isScan(feature) ? 0 : Math.max(0, business * SCAN_SHARE - spend.scans);
  const out: Headroom[] = [
    { scope: 'business', scopeId: '', limit: business - keptForScans, spent: spend.all },
  ];
  const own = (scope: AiLimitScope, id: string | null, spent: ReadonlyMap<string, number>) => {
    if (id === null) return;
    const rp = limits.get(limitKey(scope, id));
    if (rp !== undefined)
      out.push({ scope, scopeId: id, limit: rp * 1000, spent: spent.get(id) ?? 0 });
  };
  own('store', caller.storeId, spend.byStore);
  own('user', caller.userId, spend.byUser);
  own('feature', feature, spend.byFeature);
  return out;
}

/**
 * Whether this call uses the feature's usual or cheaper models. Throws AiBudgetError when a limit
 * that applies is already used up.
 */
export async function chooseTier(
  db: TenantDb,
  caller: AiCaller,
  feature: AiFeature,
  now: number,
): Promise<'usual' | 'economy'> {
  const rooms = headrooms(await loadLimits(db), await monthSpend(db, now), caller, feature);
  let economy = false;
  for (const room of rooms) {
    if (room.spent >= room.limit) throw new AiBudgetError(room.scope, room.scopeId);
    if (room.spent >= room.limit * ECONOMY_AT) economy = true;
  }
  return economy ? 'economy' : 'usual';
}

/**
 * Reserve a call's worst-case cost, under the business's lock, and record the call. Throws
 * AiBudgetError, recording nothing, when the reservation would pass a limit.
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
  const rooms = headrooms(
    await loadLimits(db),
    await monthSpend(db, call.now),
    call.caller,
    call.feature,
  );
  for (const room of rooms) {
    if (room.spent + call.worstMilliRp > room.limit) {
      throw new AiBudgetError(room.scope, room.scopeId);
    }
  }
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
