// The server's check of every store cost's nota (docs/ai.md, "Checking every Biaya toko nota",
// Joseph 2026-12-01). A Kasir records a cost with a photo of its nota; once both the cost and the
// photo have reached the server, the server reads the photo once (the same receipt reading the Kas
// form uses, kept in `ai_reads`) and compares it with what was recorded. A cost larger than the
// nota's total, a nota dated well before the cost, or a nota that could not be read clearly (no
// total read for sure: "Nota tidak terbaca") is flagged for the owner in Perlu dicek as a
// significant conflict that carries what the nota says. Nothing is refused or changed: the owner
// looks and decides.
//
// It runs after the tenant's own uploads complete and after a push brings a cost, never on a timer,
// so a business with no new costs pays nothing. Each run takes a few unchecked costs, those not yet
// tried first; one no model could be asked about (no key, the budget spent, an outage) stays
// unchecked for a later run, and one a model answered for without a reading is tried three times,
// then flagged as a nota that could not be read. The calls are charged to the cost's store and the business, never to a person, so
// no person's limit can switch the check off.
import { PLATFORM_ENTITY, PLATFORM_OP } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import { MONEY_CONFLICT_KEY, MONEY_OP, NOTA_OLD_DAYS } from '@bolusi/modules/money';
import {
  ReadReceiptRes,
  STORE_UTC_OFFSET_MS,
  storeDayOf,
  type ReceiptReading,
} from '@bolusi/schemas';
import { sql } from 'kysely';

import { streamToBytes, type BlobStore } from '../media/blob-store.js';
import { announceChange, type AnnounceDeps } from '../realtime/announce.js';
import { loadSystemIdentity, type SystemKeyStore } from '../sync/conflict-wiring.js';
import { writeAsServer, type ServerWriteDeps } from '../sync/server-writes.js';

import { AiBudgetError } from './budget.js';
import { AiUnavailableError, type AiGateway } from './gateway.js';
import { checkReceipt, receiptRequest } from './receipt.js';

/** Costs recorded longer ago than this are not read: the check starts from when it shipped. */
export const NOTA_CHECK_WINDOW_MS = 14 * 86_400_000;
/** At most this many notas are read per run, so one run stays short. */
const BATCH = 10;
/** How often a nota is asked about when the answers are no reading. */
const TRIES = 3;
/** How long such a nota waits before it is asked about again. */
const AGAIN_AFTER_MS = 10 * 60_000;
/** A claim older than this was dropped mid-read (a restart); the cost is read again. */
const STALE_CLAIM_MS = 10 * 60_000;
const STORE_OFFSET_MS = STORE_UTC_OFFSET_MS;
const DAY_MS = 86_400_000;
const READABLE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface CostNotaCheckDeps extends AnnounceDeps, ServerWriteDeps {
  readonly ai?: AiGateway | undefined;
  readonly blobStore: BlobStore;
}

/** What the owner is shown of a nota: its total and its date, each null where it was not read. */
export interface NotaFacts {
  readonly totalRp: number | null;
  readonly date: string | null;
}

/**
 * What a nota says against the cost it was attached to; null when it backs the cost. A total the
 * model was unsure of is not passed on as the nota's.
 */
export function notaMismatch(
  reading: ReceiptReading,
  cost: { readonly amount: number; readonly createdAt: number },
): NotaFacts | null {
  // A total the model could not read clearly says nothing about the amount.
  const total = reading.sure ? reading.totalRp : null;
  const over = total !== null && cost.amount > total;
  const old =
    reading.date !== null &&
    storeDayNumber(cost.createdAt) - dayNumber(reading.date) > NOTA_OLD_DAYS;
  return over || old ? { totalRp: total, date: reading.date } : null;
}

/**
 * Whether the owner looks at a cost's nota, and what it says: one that does not back the cost, and
 * one that could not be read (no reading, or no total read for sure), which then shows the owner
 * "Nota tidak terbaca" with no total. Null only for a nota read clearly that backs the cost.
 */
export function notaFlag(
  reading: ReceiptReading | null,
  cost: { readonly amount: number; readonly createdAt: number },
): NotaFacts | null {
  if (reading === null) return { totalRp: null, date: null };
  const mismatch = notaMismatch(reading, cost);
  if (mismatch !== null) return mismatch;
  return reading.sure && reading.totalRp !== null ? null : { totalRp: null, date: reading.date };
}

function dayNumber(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

function storeDayNumber(at: number): number {
  return Math.floor((at + STORE_OFFSET_MS) / DAY_MS);
}

interface Candidate {
  readonly entryId: string;
  readonly storeId: string;
  readonly amount: number;
  readonly createdAt: number;
  readonly createdBy: string;
  readonly mediaId: string;
  /** A photo the model can take; any other is flagged unread without asking it. */
  readonly readable: boolean;
  /** Times a model answered for it and gave no reading. */
  readonly tries: number;
}

/**
 * Read the unchecked notas of one tenant's recent store costs and flag the ones that do not back
 * their cost. Never throws for one nota: its trouble is logged and it is tried on a later run.
 */
export async function checkCostNotas(deps: CostNotaCheckDeps, tenantId: string): Promise<void> {
  const ai = deps.ai;
  const keyStore = deps.systemKeyStore;
  // Without AI there is nothing to read with; without the system key a flag cannot be signed.
  if (ai === undefined || keyStore === undefined) return;
  const now = deps.now();
  const claimed = await deps.forTenant(tenantId, (db) => claim(db, tenantId, now));
  for (const cost of claimed) {
    try {
      await checkOne(deps, ai, keyStore, tenantId, cost);
    } catch (error) {
      const answered = error instanceof AiUnavailableError && error.answered;
      if (!(error instanceof AiBudgetError) && !(error instanceof AiUnavailableError)) {
        console.error('cost nota check failed', { tenantId, entryId: cost.entryId, error });
      }
      // Not read: a later run tries again.
      await deps
        .forTenant(tenantId, (db) => giveBack(db, cost, answered ? deps.now() : null))
        .catch(() => undefined);
    }
  }
}

/** The claim given back; `failedAt` counts a try that was answered and came to nothing. */
async function giveBack(db: TenantDb, cost: Candidate, failedAt: number | null): Promise<void> {
  await db
    .updateTable('costNotaChecks')
    .set({
      outcome: 'again',
      tries: failedAt === null ? cost.tries : cost.tries + 1,
      checkedAt: String(failedAt ?? 0),
    })
    .where('entryId', '=', cost.entryId)
    .where('outcome', '=', 'reading')
    .execute();
}

/**
 * Claim up to {@link BATCH} store costs whose nota has uploaded and that no run has checked, so two
 * runs at once never read (or flag) the same nota twice.
 */
async function claim(db: TenantDb, tenantId: string, now: number): Promise<readonly Candidate[]> {
  await db
    .updateTable('costNotaChecks')
    .set({ outcome: 'again', checkedAt: '0' })
    .where('outcome', '=', 'reading')
    .where('checkedAt', '<', String(now - STALE_CLAIM_MS))
    .execute();
  const rows = await db
    .selectFrom('moneyEntries as e')
    // The photo the cost carries (its mediaRef, kept as JSON on the entry).
    .innerJoin('media as m', (join) =>
      join.on(sql<boolean>`m.id = (e.receipt_json::jsonb ->> 'mediaId')::uuid`),
    )
    .leftJoin('costNotaChecks as k', 'k.entryId', 'e.id')
    .select([
      'e.id as entryId',
      'e.storeId as storeId',
      'e.amount as amount',
      'e.createdAt as createdAt',
      'e.createdBy as createdBy',
      'm.id as mediaId',
      'm.mimeType as mimeType',
    ])
    .where('e.kind', '=', 'cash_moved')
    .where('e.subKind', '=', 'expense')
    .where('e.voidedAt', 'is', null)
    // By when it was written down: a cost entered late is checked as any other.
    .where(
      sql<boolean>`COALESCE(e.recorded_at, e.created_at) >= ${String(now - NOTA_CHECK_WINDOW_MS)}::bigint`,
    )
    .where('m.status', '=', 'complete')
    .where((eb) =>
      eb.or([
        eb('k.entryId', 'is', null),
        eb.and([
          eb('k.outcome', '=', 'again'),
          eb('k.checkedAt', '<', String(now - AGAIN_AFTER_MS)),
        ]),
      ]),
    )
    // Those tried before come last, so a photo no model can read never holds up the rest.
    .orderBy(sql`coalesce(k.tries, 0)`)
    .orderBy('e.createdAt')
    .limit(BATCH)
    .execute();
  if (rows.length === 0) return [];
  const taken = await db
    .insertInto('costNotaChecks')
    .values(
      rows.map((row) => ({
        tenantId,
        entryId: row.entryId,
        mediaId: row.mediaId,
        outcome: 'reading',
        checkedAt: String(now),
      })),
    )
    .onConflict((oc) =>
      oc
        .columns(['tenantId', 'entryId'])
        .doUpdateSet({ outcome: 'reading', checkedAt: String(now) })
        .where('costNotaChecks.outcome', '=', 'again'),
    )
    .returning(['entryId', 'tries'])
    .execute();
  const mine = new Map(taken.map((row) => [row.entryId, row.tries]));
  return rows
    .filter((row) => mine.has(row.entryId))
    .map((row) => ({
      entryId: row.entryId,
      storeId: row.storeId,
      amount: Number(row.amount),
      createdAt: Number(row.createdAt),
      createdBy: row.createdBy,
      mediaId: row.mediaId,
      readable: READABLE_MIME.has(row.mimeType),
      tries: mine.get(row.entryId)!,
    }));
}

async function checkOne(
  deps: CostNotaCheckDeps,
  ai: AiGateway,
  keyStore: SystemKeyStore,
  tenantId: string,
  cost: Candidate,
): Promise<void> {
  const reading = await readNota(deps, ai, keyStore, tenantId, cost).catch((error: unknown) => {
    // The last try, answered and still no reading: the owner looks at the photo instead.
    const last = cost.tries + 1 >= TRIES;
    if (last && error instanceof AiUnavailableError && error.answered) return null;
    throw error;
  });
  const nota = notaFlag(reading, cost);
  if (nota === null) {
    await deps.forTenant(tenantId, (db) => settle(db, cost.entryId, 'matches', deps.now()));
    return;
  }

  // The flag: a significant conflict on the cost, signed by the system device like any other.
  const flagged = await writeAsServer(deps, tenantId, async (db, record) => {
    const entry = await db
      .selectFrom('moneyEntries')
      .select('voidedAt')
      .where('id', '=', cost.entryId)
      .executeTakeFirst();
    const recorded = await db
      .selectFrom('operations')
      .select('id')
      .where('entityId', '=', cost.entryId)
      .where('type', '=', MONEY_OP.cashMoved)
      .executeTakeFirst();
    // Voided while the nota was read: nothing is left to look at.
    if (entry === undefined || entry.voidedAt !== null || recorded === undefined) {
      await settle(db, cost.entryId, 'matches', deps.now());
      return false;
    }
    // One op carries one flag: an owner already has this cost to look at.
    const flagged = await db
      .selectFrom('conflicts')
      .select('id')
      .where('opAId', '=', recorded.id)
      .where('opBId', '=', recorded.id)
      .executeTakeFirst();
    if (flagged !== undefined) {
      await settle(db, cost.entryId, 'flagged', deps.now());
      return false;
    }
    await record(
      {
        storeId: cost.storeId,
        type: PLATFORM_OP.conflictDetected,
        entityType: PLATFORM_ENTITY.conflict,
        entityId: deps.newOpLogId(),
        schemaVersion: 4,
        payload: {
          entityType: 'money.entry',
          entityId: cost.entryId,
          conflictKey: MONEY_CONFLICT_KEY.notaMismatch,
          severity: 'significant',
          opAId: recorded.id,
          opBId: recorded.id,
          authors: [cost.createdBy],
          nota,
          deviceSyncedAt: null,
        },
      },
      'unjudged',
    );
    await settle(db, cost.entryId, 'flagged', deps.now());
    return true;
  });
  if (!flagged) return;
  announceChange(deps, [{ tenantId, storeId: cost.storeId }]);
}

/** The nota as the receipt reader reads it, kept so it is never paid for twice; null if unreadable. */
async function readNota(
  deps: CostNotaCheckDeps,
  ai: AiGateway,
  keyStore: SystemKeyStore,
  tenantId: string,
  cost: Candidate,
): Promise<ReceiptReading | null> {
  // A photo the model cannot take (not an image it reads) is unread, at no cost.
  if (!cost.readable) return null;
  const found = await deps.forTenant(tenantId, async (db) => {
    const kept = await db
      .selectFrom('aiReads')
      .select('result')
      .where('mediaId', '=', cost.mediaId)
      .where('kind', '=', 'receipt')
      .executeTakeFirst();
    const media = await db
      .selectFrom('media')
      .select(['mimeType', 'storageKey'])
      .where('id', '=', cost.mediaId)
      .executeTakeFirst();
    const identity = kept === undefined ? await loadSystemIdentity(db, tenantId, keyStore) : null;
    return { kept: kept?.result, media, systemUserId: identity?.systemUserId ?? null };
  });
  if (found.kept !== undefined) {
    const parsed = ReadReceiptRes.safeParse(found.kept);
    return parsed.success ? parsed.data.reading : null;
  }
  if (found.media?.storageKey == null || found.systemUserId === null) return null;
  const bytes = await streamToBytes(await deps.blobStore.getStream(found.media.storageKey));
  const result = await ai.run(
    // The store and the business pay; no person's limit may switch the check off.
    { tenantId, storeId: cost.storeId, userId: null },
    'scan',
    receiptRequest(
      {
        kind: 'image',
        mimeType: found.media.mimeType,
        base64: Buffer.from(bytes).toString('base64'),
      },
      [],
      storeDayOf(deps.now()),
    ),
  );
  const body = checkReceipt(result.value, []);
  await deps.forTenant(tenantId, (db) =>
    db
      .insertInto('aiReads')
      .values({
        tenantId,
        mediaId: cost.mediaId,
        kind: 'receipt',
        result: JSON.stringify(body),
        model: result.model,
        costMrp: String(result.costMilliRp),
        readBy: found.systemUserId!,
        createdAt: String(deps.now()),
      })
      .onConflict((oc) => oc.columns(['tenantId', 'mediaId', 'kind']).doNothing())
      .execute(),
  );
  return body.reading;
}

async function settle(
  db: TenantDb,
  entryId: string,
  outcome: 'matches' | 'flagged',
  now: number,
): Promise<void> {
  await db
    .updateTable('costNotaChecks')
    .set({ outcome, checkedAt: String(now) })
    .where('entryId', '=', entryId)
    .execute();
}

/** Starts a run in the background; one run per tenant at a time, a request arriving mid-run reruns. */
export function costNotaChecker(deps: CostNotaCheckDeps): (tenantId: string) => void {
  const running = new Map<string, boolean>();
  const start = (tenantId: string): void => {
    if (running.has(tenantId)) {
      running.set(tenantId, true);
      return;
    }
    running.set(tenantId, false);
    void checkCostNotas(deps, tenantId)
      .catch((error: unknown) => console.error('cost nota check failed', { tenantId, error }))
      .finally(() => {
        const again = running.get(tenantId) === true;
        running.delete(tenantId);
        if (again) start(tenantId);
      });
  };
  return start;
}
