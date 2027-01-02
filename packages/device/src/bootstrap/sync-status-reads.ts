/**
 * The Sync Status screen's DERIVED READS (01-domain-model §5.2; design-system §8.4 items 2/4/5).
 *
 * ── WHY THIS FILE EXISTS (task 130) ─────────────────────────────────────────────────────────────
 * `shell-inputs.ts` handed the screen `pendingOperationCount: 0`, `rejected: []` and `media: []` as
 * LITERALS, with a comment promising they "become real reads alongside the notes module (task 25)
 * that first produces ops to count". Notes landed (96/119) and this did not, so the shipping app has
 * a Sync Status screen whose §8.4 item 4 (rejected list) and item 5 (media queue) CANNOT RENDER — not
 * because the device has nothing to show, but because the input says it has nothing to show.
 *
 * That is what made `onOpenRejected` / `onRetryMedia` unfalsifiable as well as unwired: a composed
 * test cannot press a row that no input can produce, so wiring the callbacks alone would have
 * shipped two more controls whose green proves nothing (CLAUDE.md §2.11). The rows had to become
 * real before the controls could be watched working.
 *
 * ── NODE-SAFE ───────────────────────────────────────────────────────────────────────────────────
 * Kysely + generated types only. No native import, so the composed test lane runs it against the
 * same better-sqlite3 client DB the app runs against op-sqlite.
 */
import {
  markRejectionsHandled as markHandled,
  readOwnedStores,
  pendingMediaCount,
  pendingOperationCount,
  SIGN_IN_OP_TYPES,
} from '@bolusi/core';
import type { ClientDatabase, ClientDb } from '@bolusi/db-client';
import { REPAIR_TICKET_ENTITY } from '@bolusi/modules/repair';
import { HELD_FOR_OWNER_REASON } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

import { refillsWhole } from './refused-work.js';
import {
  refusedOps,
  type ColleagueRefusals,
  type MediaRow,
  type MediaUploadStatus,
  type QuarantinedOpRow,
  type RejectedOpRow,
} from '../models/sync-status/model.js';

/**
 * Cap on the rejected list. §8.4 item 4 renders one `ListRow` per rejected op, and 05 §8 makes a
 * rejection permanent — a device that spent a week rejecting would otherwise read its whole history
 * into memory. Newest first, so the cap drops the oldest rather than hiding what just happened.
 */
export const REJECTED_LIST_LIMIT = 500;

/**
 * Cap on the media queue, for the reason the rejected list has one.
 *
 * Oldest FIRST, because the drain is oldest-evidence-first (06 §5.1) — so the head of this list is
 * the work the device is about to do next, and the cap drops the tail rather than the next item.
 */
export const MEDIA_LIST_LIMIT = 50;

/** What a refused change was about, and the refused op it is redone with, if any. */
export interface RejectedSubject {
  readonly text: string;
  /** The op that began the record (an intake); the change is listed as part of it. */
  readonly under: string;
}

/**
 * Per entity type, the words for what a refused change was about ("Servisan K7Q-0042"), read in
 * one query for every refused op of that type. A module with screens supplies its own; an entity
 * it cannot name (a record the refusal removed) is simply absent.
 */
export type RejectedSubjectReaders = Readonly<
  Record<
    string,
    (
      db: Kysely<ClientDatabase>,
      entityIds: readonly string[],
    ) => Promise<ReadonlyMap<string, string | RejectedSubject>>
  >
>;

/** What the screen reads from the database, as one round trip's worth of answers. */
export interface SyncStatusReads {
  readonly pendingOperationCount: number;
  readonly pendingMediaCount: number;
  readonly rejected: readonly RejectedOpRow[];
  readonly colleagueRefusals: readonly ColleagueRefusals[];
  readonly media: readonly MediaRow[];
  readonly quarantined: readonly QuarantinedOpRow[];
}

/** A device with nothing read yet — the honest pre-first-read value, never a fabricated zero state. */
export const NO_SYNC_STATUS_READS: SyncStatusReads = {
  pendingOperationCount: 0,
  pendingMediaCount: 0,
  rejected: [],
  colleagueRefusals: [],
  media: [],
  quarantined: [],
};

/**
 * Read the values §8.4 renders, from the op log, the media queue, and the quarantine table.
 *
 * DERIVED, NEVER STORED (01 §5.2): every number below is a `COUNT`/`SELECT` at read time. There is
 * no counter column to drift, which is the property that doc is protecting.
 *
 * THE COUNTERS ARE CORE'S. `pendingOperationCount`/`pendingMediaCount` are imported, not re-derived
 * — the media formula is CANONICAL (06 §4, 01 §5.2) and getting it wrong here lies to the user (see
 * the call site). The two LIST queries are this file's, because core has no list reader, only counts.
 *
 * THE MEDIA LIST IS DELIBERATELY NOT "EVERY ROW". `media_items` keeps an `uploaded` row FOREVER (06
 * §7: "the row is kept forever with `localPath = null`") and keeps ORPHAN rows for 24 h, so both are
 * filtered in the SQL to exactly the queue the counter counts. `mediaQueue`'s own `uploaded` filter
 * (model.ts) stays where it is — it is the screen's guarantee against an input that forgot, not a
 * duplicate of this.
 */
export async function readSyncStatusRows(
  db: Kysely<ClientDatabase>,
  subjects: RejectedSubjectReaders,
  /**
   * Whose refused changes to list: only the person who made a change can redo it, so a colleague
   * signed in on the same device reads only whose changes were refused and how many. Null (nobody
   * signed in) reads neither.
   */
  userId: string | null,
): Promise<SyncStatusReads> {
  const [operationCount, mediaCount, mediaRows, rejected, colleagueRefusals, quarantinedRows] =
    await Promise.all([
      // ── THE COUNTERS ARE CORE'S, NOT THIS FILE'S (CLAUDE.md §2.8) ────────────────────────────────
      // 06 §4 calls `pendingMediaCount`'s predicate CANONICAL and 01 §5.2 restates it verbatim, and
      // core already implements both (`packages/core/src/sync/state.ts:143,155`). This file re-derived
      // them once and got the media one WRONG in the direction that lies to the user: it counted every
      // non-`uploaded` row, so ORPHANS — captures whose command was abandoned, `attachedToOperationId`
      // still null — were reported as pending work. 06 §4: "Orphans do not count."
      //
      // That was not a theoretical drift, because THIS TASK is the orphan factory: `CaptureHost`'s
      // `onRetake` deliberately leaves the discarded row for the 24 h pruning pass. A user who retook
      // twice before keeping a shot would have seen the header chip read "Foto Belum Terkirim" on every
      // screen for up to 24 h on a device where everything was sent (`sync-status/model.ts` branches
      // the chip AND the headline on `pendingMediaCount > 0`). Telling someone work is queued when it
      // is debris is precisely the class this task exists to remove.
      pendingOperationCount(db),
      pendingMediaCount(db),
      db
        .selectFrom('mediaItems')
        .select(['id', 'uploadStatus'])
        // THE SAME PREDICATE AS THE COUNTER, so the list and the number can never disagree — a queue
        // showing rows the counter does not count is its own kind of lie. An unattached row is an
        // abandoned capture, which the drain never touches, or a photo a form is having read before
        // it is saved, which the form itself speaks of. The partial index `idx_media_items_queue`
        // serves this, so the clause costs nothing.
        .where('attachedToOperationId', 'is not', null)
        .where('uploadStatus', '!=', 'uploaded')
        .orderBy('capturedAt', 'asc')
        .limit(MEDIA_LIST_LIMIT)
        .execute(),
      userId === null ? [] : readRejected(db, subjects, userId),
      userId === null ? [] : readColleagueRefusals(db, subjects, userId),
      // ── THE QUARANTINE LIST (api/01-sync §4.2; §8.4 quarantine section) ──────────────────────────
      // A held-out pull batch: an op whose signer is unknown or whose signature is bad, inserted into
      // `quarantined_ops` by the pull phase (`packages/core/src/sync/pull.ts` → `insertQuarantinedOp`)
      // and NEVER applied to a projection. Because it writes no projection, the count is not derivable
      // any other way — reading this table is the only honest source for the section.
      //
      // ONLY `id, deviceId` — the two non-payload identifiers `QuarantinedOpRow` is built from — NOT
      // core's `readQuarantinedOps`, which decrypts `signed_core_jcs` back into the full forged op. The
      // section surfaces only THAT a batch was held out: §8.4 renders a fixed title/body gated on the
      // count and shows no per-op detail (neither id nor device reaches the UI). So decrypting the
      // payload into a read path would reconstruct attacker-controlled bytes for nothing (§2.5) and drag
      // an aead port into this Node-safe file for data the screen never renders.
      //
      // UNCAPPED, unlike the two lists above. Those cap because they grow in normal operation;
      // quarantine is exceptional (a bad-signature / unknown-signer op is an attack or a bug), the two
      // columns are tiny, and the model derives its count from `.length` — so a `LIMIT` here would
      // silently under-report the exact thing the section exists to surface loudly.
      db
        .selectFrom('quarantinedOps')
        .select(['id', 'deviceId'])
        .orderBy('serverSeq', 'asc')
        .execute(),
    ]);

  const media: MediaRow[] = [];
  for (const row of mediaRows) {
    if (row.id === null) continue; // A PK is never null in practice; the generated type says it can be.
    media.push({
      mediaId: row.id,
      uploadStatus: row.uploadStatus as MediaUploadStatus,
      // 06 §5.1 (`ai-docs/06-media-pipeline.md:126`) makes the SERVER the ground truth for received
      // chunks — "local progress is display-only" — and this client persists no received-count
      // column at all (`packages/db-client/src/generated/db.ts:64-85` has `chunkSize`/`chunksTotal`
      // and nothing counting arrivals), so there is no honest percentage to render. `null` is the model's
      // "no progress to show" and the screen omits the secondary line — a fabricated percentage on
      // an evidence upload is exactly the plausible-looking number T-19 forbids.
      progressPercent: null,
    });
  }

  const quarantined: QuarantinedOpRow[] = [];
  for (const row of quarantinedRows) {
    if (row.id === null) continue; // A PK is never null in practice; the generated type says it can be.
    quarantined.push({ opId: row.id, deviceId: row.deviceId });
  }

  return {
    // NOT `media.length` — that was the same bug one layer up. The list is CAPPED
    // (`MEDIA_LIST_LIMIT`) and the counter is not, so a device with 60 queued photos must report 60
    // and render 50. Deriving the count from the rendered array would silently cap the truth at the
    // page size, which is the reporting equivalent of the orphan bug: a number the user believes,
    // that is not the number.
    pendingOperationCount: operationCount,
    pendingMediaCount: mediaCount,
    rejected,
    colleagueRefusals,
    media,
    quarantined,
  };
}

/** Refused changes their maker has not marked checked yet (`markRejectionsHandled`), newest first. */
function openRejections(db: Kysely<ClientDatabase>) {
  return (
    db
      .selectFrom('operations')
      .select([
        'id',
        'type',
        'entityType',
        'entityId',
        'userId',
        'storeId',
        'timestampMs',
        'rejectionCode',
        'rejectionReason',
        'seq',
      ])
      .where('syncStatus', '=', 'rejected')
      // Who signed in and out is no work of theirs: there is nothing to redo.
      .where('type', 'not in', SIGN_IN_OP_TYPES)
      .where('rejectionHandledAt', 'is', null)
      .orderBy('timestampMs', 'desc')
  );
}

type OpenRejection = Awaited<ReturnType<ReturnType<typeof openRejections>['execute']>>[number];

/** One person's refused changes. */
async function readRejected(
  db: Kysely<ClientDatabase>,
  subjects: RejectedSubjectReaders,
  userId: string,
): Promise<readonly RejectedOpRow[]> {
  const rows = await openRejections(db)
    .where('userId', '=', userId)
    .limit(REJECTED_LIST_LIMIT)
    .execute();
  return listRejected(rows, await readRejectedSubjects(db, subjects, rows));
}

/** One person's refused changes as they are listed: each with what fell with it. */
function listRejected(
  rejectedRows: readonly OpenRejection[],
  subjectOf: ReadonlyMap<string, string | RejectedSubject>,
): readonly RejectedOpRow[] {
  const byOp = new Map(rejectedRows.map((row) => [row.id, row]));
  /** The refused op this one is listed under: itself, unless its record's first op is here too. */
  const leadOf = (row: (typeof rejectedRows)[number]): string | null => {
    const subject = subjectOf.get(`${row.entityType}:${row.entityId}`);
    const lead = typeof subject === 'object' ? byOp.get(subject.under) : undefined;
    // Held for the owner and refused are two lists.
    return lead !== undefined && isHeld(lead) === isHeld(row) ? lead.id : row.id;
  };
  const rejected: RejectedOpRow[] = [];
  const byLead = new Map<string | null, (typeof rejectedRows)[number][]>();
  for (const row of rejectedRows) {
    const lead = leadOf(row);
    const under = byLead.get(lead);
    if (under === undefined) byLead.set(lead, [row]);
    else under.push(row);
  }
  for (const row of rejectedRows) {
    if (row.id === null || leadOf(row) !== row.id) continue;
    const together = byLead.get(row.id) ?? [];
    // Why the first of them was refused: the rest fell with it.
    const first = together.reduce((a, b) => (b.seq < a.seq ? b : a));
    const subject = subjectOf.get(`${row.entityType}:${row.entityId}`);
    const step = rejectedRows.filter((other) => other.timestampMs === row.timestampMs);
    rejected.push({
      ...(refillsWhole(
        row.type,
        step.map(({ type }) => type),
      ) && !isHeld(row)
        ? { refill: true }
        : {}),
      opId: row.id,
      with: together.flatMap(({ id }) => (id === null || id === row.id ? [] : [id])),
      type: row.type,
      at: row.timestampMs,
      // 05 §8's closed set. A rejected op with no code is a server that broke its own contract; the
      // screen keys `core.rejection.<CODE>` off this and `translateRejectionCode` already falls back
      // to `core.errors.UNEXPECTED` for an unknown one, so `UNEXPECTED` here is the SAME answer by
      // the same path rather than a second, private fallback (§2.8).
      rejectionCode: first.rejectionCode ?? 'UNEXPECTED',
      rejectionReason: first.rejectionReason,
      subject: (typeof subject === 'object' ? subject.text : subject) ?? null,
      // A servisan whose intake was refused is not here to open: it is named by that intake.
      ...(row.entityType === REPAIR_TICKET_ENTITY && typeof subject === 'string'
        ? { ticketId: row.entityId }
        : {}),
    });
  }
  return rejected;
}

/**
 * Whose work was refused besides `userId`'s, and how much, counted as its maker sees it listed. What
 * it was stays with its maker, or once they have left, with this store's owners. Work held for the
 * owner is not refused, so it does not count.
 */
async function readColleagueRefusals(
  db: Kysely<ClientDatabase>,
  subjects: RejectedSubjectReaders,
  userId: string,
): Promise<readonly ColleagueRefusals[]> {
  const byMaker = new Map<string, OpenRejection[]>();
  for (const row of await openRejections(db).where('userId', '!=', userId).execute()) {
    const rows = byMaker.get(row.userId);
    if (rows === undefined) byMaker.set(row.userId, [row]);
    else if (rows.length < REJECTED_LIST_LIMIT) rows.push(row);
  }
  if (byMaker.size === 0) return [];
  const makers = [...byMaker.keys()];
  const [subjectOf, people, checkable] = await Promise.all([
    readRejectedSubjects(db, subjects, [...byMaker.values()].flat()),
    db.selectFrom('usersDirectory').select(['id', 'name']).where('id', 'in', makers).execute(),
    readCheckableLeavers(db, userId, [...byMaker.values()].flat()),
  ]);
  const nameOf = new Map(people.map(({ id, name }) => [id, name]));
  const counted = [...byMaker].map(([maker, rows]) => {
    const refused = refusedOps({ rejected: listRejected(rows, subjectOf) });
    return {
      userId: maker,
      name: nameOf.get(maker) ?? null,
      count: refused.length,
      toCheck: checkable.has(maker) ? refused : null,
    };
  });
  return counted
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count || (a.name ?? '').localeCompare(b.name ?? ''));
}

/**
 * Whose of these refused changes this person may read and mark checked for them: those of whoever no
 * longer works here and so cannot sign in to do it, for an owner of every store they were made in.
 */
async function readCheckableLeavers(
  db: Kysely<ClientDatabase>,
  userId: string,
  refused: readonly { readonly userId: string; readonly storeId: string | null }[],
): Promise<ReadonlySet<string>> {
  if (refused.length === 0) return new Set();
  const owns = await readOwnedStores(db, userId);
  const makers = new Set(refused.map((row) => row.userId));
  for (const row of refused) if (!owns(row.storeId)) makers.delete(row.userId);
  if (makers.size === 0) return makers;
  const here = await db
    .selectFrom('usersDirectory')
    .select('id')
    .where('id', 'in', [...makers])
    .where('status', '=', 'active')
    .execute();
  for (const { id } of here) if (id !== null) makers.delete(id);
  return makers;
}

/**
 * The person says they have dealt with these refused changes, so they stop asking for attention: their
 * own, or for an owner those of someone who left. Only ones still refused: the ids are the rows they
 * were shown, so a refusal that arrived after they looked stays until they have seen it.
 */
export async function markRejectionsHandled(
  db: Pick<ClientDb, 'db' | 'transaction'>,
  userId: string,
  opIds: readonly string[],
  now: number,
): Promise<void> {
  // In its own transaction: a bare write on the one connection would land inside an open command.
  await db.transaction(async () => {
    if (opIds.length === 0) return;
    const others = await db.db
      .selectFrom('operations')
      .select(['userId', 'storeId'])
      .distinct()
      .where('id', 'in', [...opIds])
      .where('userId', '!=', userId)
      .execute();
    const leavers = await readCheckableLeavers(db.db, userId, others);
    // The client schema is a superset of the columns core writes, as for `markSyncResult`.
    await markHandled(db.db as unknown as Parameters<typeof markHandled>[0], {
      makers: [userId, ...leavers],
      opIds,
      at: now,
    });
  });
}

const isHeld = (row: { readonly rejectionReason: string | null }): boolean =>
  row.rejectionReason === HELD_FOR_OWNER_REASON;

/** Each refused op's subject, keyed `entityType:entityId`, one read per entity type. */
async function readRejectedSubjects(
  db: Kysely<ClientDatabase>,
  readers: RejectedSubjectReaders,
  rows: readonly { readonly entityType: string; readonly entityId: string }[],
): Promise<Map<string, string | RejectedSubject>> {
  const idsByType = new Map<string, Set<string>>();
  for (const row of rows) {
    if (readers[row.entityType] === undefined) continue;
    let ids = idsByType.get(row.entityType);
    if (ids === undefined) idsByType.set(row.entityType, (ids = new Set()));
    ids.add(row.entityId);
  }
  const out = new Map<string, string | RejectedSubject>();
  for (const [entityType, ids] of idsByType) {
    for (const [id, subject] of await readers[entityType]!(db, [...ids])) {
      out.set(`${entityType}:${id}`, subject);
    }
  }
  return out;
}

/** Device time of the oldest op held, for a new device's first-sync progress; `null` when empty. */
export async function readOldestOpAt(db: Kysely<ClientDatabase>): Promise<number | null> {
  const row = await db
    .selectFrom('operations')
    .select((eb) => eb.fn.min('timestampMs').as('oldest'))
    .executeTakeFirst();
  return row?.oldest === undefined || row.oldest === null ? null : Number(row.oldest);
}
