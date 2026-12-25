// The server's look at every handover photo (docs/ai.md, "Handover photo check", Joseph
// 2026-12-16). A phone is handed back with a photo; once the handover and its photo have reached
// the server, the photo is held against the servisan's intake photo once (`handover-photo.ts`,
// the look kept in `ai_reads`). Another phone than the one left, or damage intake did not show, is
// flagged for the owner in Perlu dicek as a significant conflict on the servisan. Nothing is
// refused or changed: the owner looks at the two photos and decides.
//
// It runs after the tenant's own uploads complete and after a push brings a handover, never on a
// timer. A pair the AI could not look at now (no key, the budget spent, every model failing) stays
// unchecked and is tried on a later run. The calls are charged to the servisan's store and the
// business, never to a person, so no person's limit can switch the check off.
import {
  PLATFORM_ENTITY,
  PLATFORM_OP,
  type CryptoPort,
  type ProjectionRegistry,
} from '@bolusi/core';
import {
  createServerProjectionEngine,
  type DB,
  type ForTenant,
  type TenantDb,
} from '@bolusi/db-server';
import { REPAIR_CONFLICT_KEY, REPAIR_OP, REPAIR_TICKET_ENTITY } from '@bolusi/modules/repair';
import { CheckHandoverPhotoRes, type HandoverPhotoVerdict } from '@bolusi/schemas';

import { streamToBytes, type BlobStore } from '../media/blob-store.js';
import { lockTenantCounter } from '../oplog/server-seq.js';
import { appendSystemOp } from '../oplog/system-op.js';
import { announceChange, type AnnounceDeps } from '../realtime/announce.js';
import type { SurfacedConflict } from '../sync/conflict-detection.js';
import { loadSystemIdentity, type SystemKeyStore } from '../sync/conflict-wiring.js';
import type { TenantQueue } from '../sync/tenant-queue.js';

import { AiBudgetError, type AiCaller } from './budget.js';
import { AiUnavailableError, type AiGateway } from './gateway.js';
import { handoverPhotoRequest, handoverPhotoVerdict } from './handover-photo.js';

/** Handovers longer ago than this are not looked at: the check starts from when it shipped. */
export const HANDOVER_CHECK_WINDOW_MS = 14 * 86_400_000;
/** At most this many handovers are looked at per run, so one run stays short. */
const BATCH = 10;
/** A claim older than this was dropped mid-look (a restart); the handover is looked at again. */
const STALE_CLAIM_MS = 10 * 60_000;
const READABLE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
/** The intake photo held against the handover's: the front, else the first other one there is. */
const INTAKE_SLOT_ORDER = ['front', 'back', 'left', 'right', 'top', 'bottom'];

export interface HandoverPhotoCheckDeps extends AnnounceDeps {
  readonly forTenant: ForTenant;
  readonly tenantPushQueue: TenantQueue;
  readonly now: () => number;
  readonly serverCrypto: CryptoPort;
  readonly newOpLogId: () => string;
  readonly projections: ProjectionRegistry<DB>;
  readonly ai?: AiGateway | undefined;
  readonly systemKeyStore?: SystemKeyStore | undefined;
  readonly onConflictSurfaced?: ((conflict: SurfacedConflict) => Promise<void>) | undefined;
  readonly blobStore: BlobStore;
}

/** A photo as the look needs it: where its bytes are and what they are. */
export interface PhotoToLookAt {
  readonly mediaId: string;
  readonly mimeType: string;
  readonly storageKey: string;
}

/**
 * The intake photo a servisan's handover photo is held against; null while none has uploaded
 * whole, or none is a picture the model takes.
 */
export async function intakePhotoOf(db: TenantDb, ticketId: string): Promise<PhotoToLookAt | null> {
  const rows = await db
    .selectFrom('repairTicketPhotos as p')
    .innerJoin('media as m', 'm.id', 'p.mediaId')
    .select(['p.slot as slot', 'm.id as mediaId', 'm.mimeType as mimeType', 'm.storageKey as key'])
    .where('p.ticketId', '=', ticketId)
    .where('p.slot', 'in', INTAKE_SLOT_ORDER)
    .where('m.status', '=', 'complete')
    .execute();
  const usable = rows
    .filter((row) => row.key !== null && READABLE_MIME.has(row.mimeType))
    .sort((a, b) => INTAKE_SLOT_ORDER.indexOf(a.slot) - INTAKE_SLOT_ORDER.indexOf(b.slot));
  const first = usable[0];
  return first === undefined
    ? null
    : { mediaId: first.mediaId, mimeType: first.mimeType, storageKey: first.key! };
}

/**
 * The look at one handover photo beside an intake photo: the kept one when there is one, else one
 * model call, kept by the handover photo so it is never paid for twice. Throws what the gateway
 * throws (no key, a spent limit).
 */
export async function lookAtHandoverPhoto(
  deps: Pick<HandoverPhotoCheckDeps, 'forTenant' | 'now' | 'blobStore'>,
  ai: AiGateway,
  caller: AiCaller,
  readBy: string,
  intake: PhotoToLookAt,
  handover: PhotoToLookAt,
): Promise<CheckHandoverPhotoRes> {
  const kept = await deps.forTenant(caller.tenantId, (db) =>
    db
      .selectFrom('aiReads')
      .select('result')
      .where('mediaId', '=', handover.mediaId)
      .where('kind', '=', 'handoverCheck')
      .executeTakeFirst(),
  );
  const parsed = kept === undefined ? null : CheckHandoverPhotoRes.safeParse(kept.result);
  if (parsed?.success === true) return parsed.data;

  const image = async (photo: PhotoToLookAt) =>
    ({
      kind: 'image',
      mimeType: photo.mimeType,
      base64: Buffer.from(
        await streamToBytes(await deps.blobStore.getStream(photo.storageKey)),
      ).toString('base64'),
    }) as const;
  const result = await ai.run(
    caller,
    'scan',
    handoverPhotoRequest(await image(intake), await image(handover)),
  );
  const body: CheckHandoverPhotoRes = {
    verdict: handoverPhotoVerdict(result.value),
    intakeMediaId: intake.mediaId,
  };
  await deps.forTenant(caller.tenantId, (db) =>
    db
      .insertInto('aiReads')
      .values({
        tenantId: caller.tenantId,
        mediaId: handover.mediaId,
        kind: 'handoverCheck',
        result: JSON.stringify(body),
        model: result.model,
        costMrp: String(result.costMilliRp),
        readBy,
        createdAt: String(deps.now()),
      })
      .onConflict((oc) => oc.columns(['tenantId', 'mediaId', 'kind']).doNothing())
      .execute(),
  );
  return body;
}

interface Candidate {
  readonly ticketId: string;
  readonly storeId: string;
  readonly handover: PhotoToLookAt;
  readonly returnedBy: string | null;
}

/**
 * Look at the unchecked handover photos of one tenant's recent handovers and flag the ones that
 * show another phone or new damage. Never throws for one handover: its trouble is logged and it
 * is tried on a later run.
 */
export async function checkHandoverPhotos(
  deps: HandoverPhotoCheckDeps,
  tenantId: string,
): Promise<void> {
  const ai = deps.ai;
  const keyStore = deps.systemKeyStore;
  // Without AI there is nothing to look with; without the system key a flag cannot be signed.
  if (ai === undefined || keyStore === undefined) return;
  const now = deps.now();
  const claimed = await deps.forTenant(tenantId, (db) => claim(db, tenantId, now));
  for (const one of claimed) {
    try {
      await checkOne(deps, ai, keyStore, tenantId, one);
    } catch (error) {
      // Not looked at: give the claim back so a later run tries again.
      await deps
        .forTenant(tenantId, (db) =>
          db
            .deleteFrom('handoverPhotoChecks')
            .where('ticketId', '=', one.ticketId)
            .where('mediaId', '=', one.handover.mediaId)
            .where('outcome', '=', 'reading')
            .execute(),
        )
        .catch(() => undefined);
      if (!(error instanceof AiBudgetError) && !(error instanceof AiUnavailableError)) {
        console.error('handover photo check failed', { tenantId, ticketId: one.ticketId, error });
      }
    }
  }
}

/**
 * Claim up to {@link BATCH} handovers whose photo has uploaded and that no run has looked at, so
 * two runs at once never look at (or flag) the same handover twice.
 */
async function claim(db: TenantDb, tenantId: string, now: number): Promise<readonly Candidate[]> {
  await db
    .deleteFrom('handoverPhotoChecks')
    .where('outcome', '=', 'reading')
    .where('checkedAt', '<', String(now - STALE_CLAIM_MS))
    .execute();
  const rows = await db
    .selectFrom('repairTicketPhotos as p')
    .innerJoin('repairTickets as t', 't.id', 'p.ticketId')
    .innerJoin('media as m', 'm.id', 'p.mediaId')
    .leftJoin('handoverPhotoChecks as k', (join) =>
      join.onRef('k.ticketId', '=', 'p.ticketId').onRef('k.mediaId', '=', 'p.mediaId'),
    )
    .select([
      'p.ticketId as ticketId',
      'p.storeId as storeId',
      'm.id as mediaId',
      'm.mimeType as mimeType',
      'm.storageKey as storageKey',
      't.returnedBy as returnedBy',
    ])
    .where('p.slot', '=', 'handover')
    .where('p.addedAt', '>=', String(now - HANDOVER_CHECK_WINDOW_MS))
    .where('t.returnedAt', 'is not', null)
    .where('m.status', '=', 'complete')
    .where('k.ticketId', 'is', null)
    .orderBy('p.addedAt')
    .limit(BATCH)
    .execute();
  const lookable = rows.filter((row) => row.storageKey !== null && READABLE_MIME.has(row.mimeType));
  if (lookable.length === 0) return [];
  const taken = await db
    .insertInto('handoverPhotoChecks')
    .values(
      lookable.map((row) => ({
        tenantId,
        ticketId: row.ticketId,
        mediaId: row.mediaId,
        outcome: 'reading',
        checkedAt: String(now),
      })),
    )
    .onConflict((oc) => oc.columns(['tenantId', 'ticketId', 'mediaId']).doNothing())
    .returning(['ticketId', 'mediaId'])
    .execute();
  const mine = new Set(taken.map((row) => `${row.ticketId}|${row.mediaId}`));
  return lookable
    .filter((row) => mine.has(`${row.ticketId}|${row.mediaId}`))
    .map((row) => ({
      ticketId: row.ticketId,
      storeId: row.storeId,
      handover: { mediaId: row.mediaId, mimeType: row.mimeType, storageKey: row.storageKey! },
      returnedBy: row.returnedBy,
    }));
}

const FLAG_KEY: Readonly<Record<Exclude<HandoverPhotoVerdict, 'fine'>, string>> = {
  otherPhone: REPAIR_CONFLICT_KEY.handoverOtherPhone,
  newDamage: REPAIR_CONFLICT_KEY.handoverNewDamage,
};

async function checkOne(
  deps: HandoverPhotoCheckDeps,
  ai: AiGateway,
  keyStore: SystemKeyStore,
  tenantId: string,
  one: Candidate,
): Promise<void> {
  const found = await deps.forTenant(tenantId, async (db) => ({
    intake: await intakePhotoOf(db, one.ticketId),
    systemUserId: (await loadSystemIdentity(db, tenantId, keyStore)).systemUserId,
  }));
  const settleAs = (outcome: 'fine' | 'flagged' | 'unread'): Promise<void> =>
    deps.forTenant(tenantId, (db) => settle(db, one, outcome, deps.now()));
  // No intake photo to hold it against (none uploaded, or a servisan from before photos).
  if (found.intake === null) return settleAs('unread');
  const look = await lookAtHandoverPhoto(
    deps,
    ai,
    // The store and the business pay; no person's limit may switch the check off.
    { tenantId, storeId: one.storeId, userId: null },
    found.systemUserId,
    found.intake,
    one.handover,
  );
  if (look.verdict === 'fine') return settleAs('fine');
  const conflictKey = FLAG_KEY[look.verdict];

  // The flag: a significant conflict on the servisan, signed by the system device like any other.
  const conflictId = await deps.tenantPushQueue(tenantId, () =>
    deps.forTenant(tenantId, async (db) => {
      // The push pipeline's lock order: the tenant counter, then the system chain (system-op.ts).
      await lockTenantCounter(db, tenantId);
      const still = await db
        .selectFrom('repairTicketPhotos')
        .select('mediaId')
        .where('ticketId', '=', one.ticketId)
        .where('slot', '=', 'handover')
        .where('mediaId', '=', one.handover.mediaId)
        .executeTakeFirst();
      const recorded = await db
        .selectFrom('operations')
        .select('id')
        .where('entityId', '=', one.ticketId)
        .where('type', '=', REPAIR_OP.deviceReturned)
        .orderBy('serverSeq', 'desc')
        .executeTakeFirst();
      // The handover was taken back while the photos were looked at: nothing is left to check.
      if (still === undefined || recorded === undefined) {
        await settle(db, one, 'fine', deps.now());
        return null;
      }
      const identity = await loadSystemIdentity(db, tenantId, keyStore);
      const { op } = await appendSystemOp(
        db,
        { crypto: deps.serverCrypto, now: deps.now, newId: deps.newOpLogId },
        {
          tenantId,
          ...identity,
          storeId: one.storeId,
          otherStoreId: null,
          type: PLATFORM_OP.conflictDetected,
          entityType: PLATFORM_ENTITY.conflict,
          entityId: deps.newOpLogId(),
          schemaVersion: 4,
          payload: {
            entityType: REPAIR_TICKET_ENTITY,
            entityId: one.ticketId,
            conflictKey,
            severity: 'significant',
            opAId: recorded.id,
            opBId: recorded.id,
            authors: one.returnedBy === null ? [] : [one.returnedBy],
            nota: null,
            deviceSyncedAt: null,
          },
          timestamp: deps.now(),
        },
      );
      const engine = createServerProjectionEngine<DB>(db, tenantId, deps.projections, {
        batchWatermarks: true,
      });
      await engine.applyPulledOp(op);
      await engine.advancePulledWatermarks();
      await settle(db, one, 'flagged', deps.now());
      return op.entityId;
    }),
  );
  if (conflictId === null) return;
  announceChange(deps, [{ tenantId, storeId: one.storeId }]);
  await deps.onConflictSurfaced?.({
    conflictId,
    tenantId,
    storeId: one.storeId,
    category: 'conflict',
  });
}

async function settle(
  db: TenantDb,
  one: Candidate,
  outcome: 'fine' | 'flagged' | 'unread',
  now: number,
): Promise<void> {
  await db
    .updateTable('handoverPhotoChecks')
    .set({ outcome, checkedAt: String(now) })
    .where('ticketId', '=', one.ticketId)
    .where('mediaId', '=', one.handover.mediaId)
    .execute();
}

/** Starts a run in the background; one run per tenant at a time, a request arriving mid-run reruns. */
export function handoverPhotoChecker(deps: HandoverPhotoCheckDeps): (tenantId: string) => void {
  const running = new Map<string, boolean>();
  const start = (tenantId: string): void => {
    if (running.has(tenantId)) {
      running.set(tenantId, true);
      return;
    }
    running.set(tenantId, false);
    void checkHandoverPhotos(deps, tenantId)
      .catch((error: unknown) => console.error('handover photo check failed', { tenantId, error }))
      .finally(() => {
        const again = running.get(tenantId) === true;
        running.delete(tenantId);
        if (again) start(tenantId);
      });
  };
  return start;
}
