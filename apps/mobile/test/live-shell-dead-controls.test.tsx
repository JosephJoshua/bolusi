/**
 * THE COMPOSED-APP TEST for task 130 — when a user presses these controls on a real device, does
 * anything run?
 *
 * ── WHY A COMPONENT TEST WOULD PROVE NOTHING HERE, STATED FIRST ─────────────────────────────────
 * Every one of these controls already had a green component test. `SyncStatusScreen.test.tsx` passes
 * `onRetryMedia={vi.fn()}`, presses the chip, and asserts the mock fired. That test passes IDENTICALLY
 * whether the composition root supplies `MediaClient.requestManual` or `noop` — which is exactly what
 * it did, for five controls, for the whole of v0. The mock is the thing under test and the wiring is
 * the thing that was broken, so the assertion and the defect never met.
 *
 * So every test in this file mounts the REAL `Root` with the REAL production factories, navigates by
 * TAPPING, and asserts on a PRODUCER — the media client's own method, the database's own rows, the
 * capture pipeline's own call. The only fakes are the things that cannot exist under Node: the
 * camera, the filesystem, the wire.
 *
 * ── AND WHY THE ROWS HAD TO BECOME REAL FIRST ───────────────────────────────────────────────────
 * `shell-inputs.ts` handed the screen `rejected: []` and `media: []` as literals. A composed test
 * cannot press a row that no input can produce, so "wire the callback" alone would have produced
 * another green that proves nothing. The rows are read from the database now
 * (`bootstrap/sync-status-reads.ts`) and these tests seed them through the SAME writers production
 * uses — core's `markSyncResult` (the one sanctioned op-bookkeeping mutation, 05 §2.3) and core's
 * `markFailed` (the drain's own failure writer).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

/** The native modules `Root`'s import graph reaches — doubled exactly as `live-shell-notes` does. */
vi.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  setItemAsync: vi.fn(async () => undefined),
  getItemAsync: vi.fn(async () => null),
  deleteItemAsync: vi.fn(async () => undefined),
}));

vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));

vi.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2, MIN: 1 },
  setNotificationChannelAsync: vi.fn(async () => undefined),
  getNotificationChannelsAsync: vi.fn(async () => []),
}));

vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  getForegroundPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  watchPositionAsync: vi.fn(async () => ({ remove: () => undefined })),
}));

import {
  IDLE_LOCK_DEFAULT_SECONDS,
  markFailed,
  operationFromSignedCoreJcs,
  type StorageBand,
} from '@bolusi/core';
import { noblePort } from '@bolusi/test-support';
import type {
  MediaRef,
  PullRequest,
  PullResponse,
  PushRequest,
  PushResponse,
  SignedOperation,
} from '@bolusi/schemas';
import { sql } from 'kysely';
import { act, useEffect } from 'react';
import { View } from 'react-native';

import type { CameraCapturePort, CameraShot } from '@bolusi/device/media/capture';
import type { CapturePlatform } from '../src/media/CaptureHost.js';
import type { MediaClient, MediaStartReport } from '@bolusi/device/media/client';
import {
  createSyncClient,
  knowsOp,
  readScopeOf,
  type SyncClient,
} from '@bolusi/device/bootstrap/sync-client';
import type { NetInfoPort } from '@bolusi/device/bootstrap/triggers';
import type { RootProps } from '../src/bootstrap/Root.js';
import {
  bootFixture,
  enrolledDevice,
  fireCreateNote,
  fireOn,
  mountRoot,
  seedDirectory,
  settle,
  submitPin,
  TEST_PIN,
  advanceableClock,
  fakeAppState,
  manualTimer,
  seedTwoUsers,
  SECOND_USER_ID,
  virtualTimer,
  waitUntil,
  type Fixture,
  type VirtualTimer,
} from './live-shell-support.js';
import { fire, textsIn, type RenderResult } from '../../../packages/ui/test/render.js';
import type { PushResponse as PushTap } from '../src/push/router.js';
import { __emitHardwareBack } from './doubles/react-native.js';

const MEDIA_ID = '01920000-0000-7000-8000-0000000130a1';

/**
 * A `MediaClient` double that RECORDS rather than simulates.
 *
 * Deliberately not the real client: the real one binds a drain loop, a background task and a
 * filesystem, none of which this file is about. What every test here asks is "did the shell reach the
 * client at all", and the honest oracle for that is the client's own method being entered. The type
 * is the REAL `MediaClient` interface, so a signature change reds this file rather than letting the
 * double drift away from what `Root` actually holds.
 */
interface RecordingMediaClient extends MediaClient {
  /** Every `requestManual()` the shell made — the media-retry oracle. */
  readonly manualRequests: number[];
  /** Every `capturePhoto(identity, camera)` the shell made — the shutter oracle. */
  readonly captureCalls: { readonly identity: { readonly userId: string } }[];
}

/** Where the fake media client says a decrypted copy of the scripted shot can be rendered from. */
const RENDERED_SHOT_URI = 'file:///cache/media-render/shot.jpg';

function fakeMediaClient(
  options: { readonly band?: StorageBand; readonly shot?: MediaRef } = {},
): RecordingMediaClient {
  const manualRequests: number[] = [];
  const captureCalls: { readonly identity: { readonly userId: string } }[] = [];
  return {
    start: () =>
      Promise.resolve({
        recovered: null,
        background: null,
        prune: null,
      } satisfies MediaStartReport),
    startForBackgroundPass: () => Promise.resolve(),
    requestBackground: () => undefined,
    pause: () => undefined,
    stop: () => undefined,
    // RECORDS FIRST, ALWAYS. An earlier version of this double let a per-test override REPLACE this
    // method, so the scripted outcome silently stopped recording and `captureCalls` stayed empty
    // while the shutter worked perfectly — a false RED, which is the same class of "the oracle was
    // wrong, not the code" this whole task is about. The outcome is a parameter now; the recording
    // is not overridable.
    capturePhoto: (identity) => {
      captureCalls.push({ identity });
      const ref = options.shot;
      if (ref === undefined) return Promise.reject(new Error('no shot scripted for this test'));
      return Promise.resolve({ kind: 'captured', ref, localPath: '/docs/x.jpg', passes: 1 });
    },
    captureSignature: () => Promise.reject(new Error('not used')),
    keepPaperSignature: () => Promise.reject(new Error('not used')),
    importImage: () => Promise.reject(new Error('not used')),
    importVideo: () => Promise.reject(new Error('not used')),
    importAudio: () => Promise.reject(new Error('not used')),
    keepVoice: () => Promise.reject(new Error('not used')),
    keepSavedVideo: () => Promise.reject(new Error('not used')),
    keepPickedDocument: () => Promise.reject(new Error('not used')),
    keepDocument: () => Promise.reject(new Error('not used')),
    hasLocal: () => Promise.resolve(true),
    sendForReading: () => Promise.resolve(),
    attach: () => Promise.resolve(),
    // The captured file is encrypted at rest; rendering it goes through a decrypted copy.
    loadForRender: (ref) =>
      Promise.resolve(
        ref.mediaId === options.shot?.mediaId
          ? { kind: 'local', uri: RENDERED_SHOT_URI }
          : { kind: 'unavailable', code: null },
      ),
    loadLocalForRender: () => Promise.resolve({ kind: 'unavailable', code: null }),
    notifyAttached: () => undefined,
    requestManual: () => {
      manualRequests.push(Date.now());
    },
    prune: () => Promise.resolve(null),
    storageBand: () => options.band ?? 'normal',
    surfacings: () => [],
    settle: () => Promise.resolve(),
    manualRequests,
    captureCalls,
  };
}

let fixture: Fixture;
let dir: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bolusi-130-'));
  fixture = await bootFixture();
  await enrolledDevice(fixture);
  await seedDirectory(fixture);
});

afterEach(async () => {
  await fixture.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Sign in with the real PIN and land on the shell — the precondition for every surface below. */
async function signIn(screen: RenderResult): Promise<void> {
  fireOn(screen, `switcher-user-${fixture.userId}`);
  await settle();
  const opened = await submitPin(screen, TEST_PIN);
  expect(opened).toBe(true);
}

/** Navigate to §8.4 the way a user does: the always-present header sync chip. */
async function openSyncStatus(screen: RenderResult): Promise<void> {
  fire(screen.get('ui.syncChip'), 'onPress');
  await settle();
  await waitUntil(() => screen.query('sync-status-screen') !== null);
  await settle();
}

describe('media retry (06 §5.2 (e)) — the row, and the producer behind it', () => {
  test('a failed media row renders a retry chip whose press reaches MediaClient.requestManual()', async () => {
    // Seed one FAILED media row through the drain's own writers. `mediaItems` is written by
    // `insertMediaItem` at capture and moved to `failed` by core's `markFailed` — the same two
    // statements a real drain failure executes, so what the screen reads is a row a device produces.
    await sql`
      INSERT INTO media_items (
        id, tenant_id, store_id, captured_by_user_id, device_id, type, mime_type,
        byte_size, sha256, captured_at, location, local_path, upload_status, attached_to_operation_id
      ) VALUES (
        ${MEDIA_ID}, ${fixture.tenantId}, ${fixture.storeId}, ${fixture.userId}, ${fixture.deviceId},
        'image', 'image/jpeg', 1024, ${'a'.repeat(64)}, 1, NULL, '/tmp/x.jpg', 'pending', 'op-1'
      )
    `.execute(fixture.app.db.db);
    await markFailed(fixture.app.db.db, MEDIA_ID, {
      code: 'NETWORK',
      message: null,
      nextAttemptAt: null,
    });

    const media = fakeMediaClient();
    const screen = await mountRoot(fixture, { createMedia: () => media });
    await signIn(screen);
    await openSyncStatus(screen);

    // The section itself is the first half of the finding: before this task the media queue was fed
    // the literal `[]`, so this node could not exist on any device in any state.
    expect(screen.query('sync-media-section')).not.toBeNull();
    expect(media.manualRequests).toHaveLength(0);

    fireOn(screen, 'sync-media-retry');
    await settle();

    // THE ASSERTION THAT A COMPONENT TEST CANNOT MAKE: the real client the composition root built
    // was entered. `noop` here — the shipping value until this task — leaves this at 0.
    expect(media.manualRequests).toHaveLength(1);
  });

  test('an ORPHAN capture counts as zero pending and never lists (06 §4 canonical formula)', async () => {
    // Two rows: one ATTACHED-pending (real queued work) and one ORPHAN — captured, command abandoned,
    // `attached_to_operation_id` still NULL. This is not a hypothetical: `CaptureHost.onRetake` leaves
    // exactly such a row for the 24 h pruning pass, so a user who retakes produces orphans on a device
    // where everything is sent. 06 §4: "Orphans do not count. This formula is canonical." The first
    // implementation of this read counted every non-`uploaded` row and reported the orphan as pending,
    // which lit the header chip "Foto Belum Terkirim" on every screen — the exact lie this task removes.
    const ATTACHED = '01920000-0000-7000-8000-0000000130e1';
    const ORPHAN = '01920000-0000-7000-8000-0000000130e2';
    const insert = (id: string, attachedTo: string | null): Promise<unknown> =>
      sql`
      INSERT INTO media_items (
        id, tenant_id, store_id, captured_by_user_id, device_id, type, mime_type,
        byte_size, sha256, captured_at, location, local_path, upload_status, attached_to_operation_id
      ) VALUES (
        ${id}, ${fixture.tenantId}, ${fixture.storeId}, ${fixture.userId}, ${fixture.deviceId},
        'image', 'image/jpeg', 1024, ${'a'.repeat(64)}, 1, NULL, '/tmp/x.jpg', 'pending', ${attachedTo}
      )
    `.execute(fixture.app.db.db);
    await insert(ATTACHED, 'op-attached');
    await insert(ORPHAN, null);

    const screen = await mountRoot(fixture, { createMedia: () => fakeMediaClient() });
    await signIn(screen);
    await openSyncStatus(screen);

    // The counter is core's `pendingMediaCount` (`SELECT … WHERE attached_to_operation_id IS NOT
    // NULL`): exactly ONE, the attached row. Reading the rendered text, not the input, so this is the
    // number a shop owner actually sees. `media.length` (the pre-fix value) would read 2.
    expect(textsIn(screen.get('sync-counter-media')).join(' ')).toContain('1');
    expect(textsIn(screen.get('sync-counter-media')).join(' ')).not.toContain('2');
  });
});

/**
 * A server that REJECTS every op it is pushed (05 §8's `SCOPE_VIOLATION`).
 *
 * The rejection reaches the database through the REAL push leg — `markSyncResult`, the one sanctioned
 * op-bookkeeping mutation (05 §2.3) — rather than through a hand-written UPDATE in this file. That
 * matters twice: the row the screen reads is one a real server interaction produces, and the loop's
 * own subscriber is what tells the shell to re-read, which is the production refresh path.
 */
class RejectingTransport {
  static readonly CODE = 'SCOPE_VIOLATION';
  static readonly REASON = 'op store does not match device store';

  push(request: PushRequest): Promise<PushResponse> {
    return Promise.resolve({
      results: request.ops.map((op) => ({
        id: op.id,
        status: 'rejected' as const,
        // The WIRE names are `code`/`reason` (api/01 §3, `zPushResult`) — not the column names.
        // Writing `rejectionCode`/`rejectionReason` here made the push leg fall back to its
        // `?? 'UNKNOWN'` / `?? ''` defaults, and the screen dutifully rendered them: the composed
        // path caught the fake, which is the direction that check is supposed to run in.
        code: RejectingTransport.CODE,
        reason: RejectingTransport.REASON,
      })),
      serverTime: SERVER_TIME,
    });
  }

  pull(request: PullRequest): Promise<PullResponse> {
    return Promise.resolve({
      ops: [],
      nextCursor: request.cursor,
      hasMore: false,
      serverTime: SERVER_TIME,
    });
  }
}

const SERVER_TIME = 1_726_000_000_000;

/** Offline NetInfo: the loop still runs when triggered, but connectivity drives no cycle of its own. */
const offlineNetInfo: NetInfoPort = {
  subscribe(listener) {
    listener(false);
    return () => undefined;
  },
};

describe('rejected operations (05 §2.3 / 06 §8) — surfaced, never silent', () => {
  test('a server-rejected op renders in §8.4 and its tap discloses the server reason', async () => {
    const timer = virtualTimer();
    let client: SyncClient | null = null;
    const createSync: RootProps['createSync'] = (booted) => {
      if (booted.deviceId === null) return null;
      client = createSyncClient({
        db: booted.db,
        deviceId: booted.deviceId,
        readScope: readScopeOf(booted),
        transport: new RejectingTransport(),
        bundle: { refresh: () => Promise.resolve('unchanged') },
        applyPulledOp: (op) => booted.engine.applyPulledOp(op),
        refoldRefused: (op) => booted.engine.refoldRefused(op),
        unitOf: (type) => booted.registry.operations.unitFor(type),
        knowsOp: (op) => knowsOp(booted.registry.operations, op),
        crypto: noblePort,
        clock: { now: () => SERVER_TIME },
        timer,
        appState: fakeAppState(),
        netInfo: offlineNetInfo,
        initialSyncState: booted.syncState,
      });
      return client;
    };

    const screen = await mountRoot(fixture, { createSync });
    await signIn(screen);

    // A REAL note, typed into the REAL editor — the op that is about to be refused.
    fireCreateNote(screen);
    await settle();
    fire(screen.get('notes.editor.title.field'), 'onChangeText', 'Ganti LCD');
    await settle();
    fireOn(screen, 'notes.editor.save');
    await settle();

    await openSyncStatus(screen);

    // Press the screen's OWN manual-sync button (§8.4 item 3) rather than poking the client: the
    // push that produces the rejection is then driven by a user action, end to end.
    fireOn(screen, 'sync-now');
    await drainSync(client, timer);

    const opId = await rejectedOpId();
    const shown = await waitUntil(() => screen.query(`sync-rejected-${opId}`) !== null);
    // Half one: the list renders at all. `SyncStatusInput.rejected` was the literal `[]` until this
    // task, so this node could not exist on any device that had ever been refused an op.
    expect(shown, 'the rejected op never reached the sync-status list').toBe(true);
    // Half two: the tap does something. `onOpenRejected` was `noop`, so the chevron was decoration.
    expect(screen.query(`sync-rejected-detail-${opId}`)).toBeNull();

    fireOn(screen, `sync-rejected-${opId}`);
    await settle();
    // The code and the server's words are for support, so they wait behind a link (design guide §8).
    expect(screen.query(`sync-rejected-reason-${opId}`)).toBeNull();
    fireOn(screen, `sync-rejected-technical-${opId}`);
    await settle();

    expect(screen.get(`sync-rejected-reason-${opId}`).props['children']).toBe(
      RejectingTransport.REASON,
    );
    expect(screen.get(`sync-rejected-code-${opId}`).props['children']).toBe(
      RejectingTransport.CODE,
    );

    // A second tap closes it — the only way out of a disclosure with no chrome of its own.
    fireOn(screen, `sync-rejected-${opId}`);
    await settle();
    expect(screen.query(`sync-rejected-detail-${opId}`)).toBeNull();

    // Once dealt with, the person marks it checked and it stops asking for attention.
    fireOn(screen, 'sync-rejected-handled');
    const gone = await waitUntil(() => screen.query('sync-rejected-section') === null);
    expect(gone, 'the refusal still asks for attention after it was marked checked').toBe(true);
  });
});

/**
 * A device this client has NEVER enrolled — its ops must be held out, not applied (api/01-sync §4.2).
 *
 * `enrolledDevice`/`seedDirectory` (beforeEach) put only `fixture.deviceId` in the device registry, so
 * this id is genuinely unknown. The op is otherwise well-formed: it PARSES the strict `zSignedOperation`
 * the pull phase runs, which is the whole point — an op that fails to parse takes the "unparseable"
 * branch and is surfaced but NEVER written to `quarantined_ops` (pull.ts), so it could not prove the
 * read. This op reaches `verifyPulledOp`, fails `unknown_pubkey`, and lands a real row.
 */
const FOREIGN_DEVICE_ID = '01920000-0000-7000-8000-0000001690f0';

function foreignOp(fixture: Fixture): SignedOperation {
  return {
    id: '01920000-0000-7000-8000-0000001690a1',
    tenantId: fixture.tenantId,
    storeId: fixture.storeId,
    userId: '01920000-0000-7000-8000-0000001690e0',
    deviceId: FOREIGN_DEVICE_ID,
    seq: 1,
    type: 'notes.note_created',
    entityType: 'note',
    entityId: '01920000-0000-7000-8000-0000001690e1',
    schemaVersion: 1,
    payload: { title: 'Dari perangkat asing', body: 'held out', mediaId: null },
    timestamp: SERVER_TIME,
    location: null,
    source: 'ui',
    agentInitiated: false,
    agentConversationId: null,
    previousHash: '0'.repeat(64),
    hash: '1'.repeat(64),
    // A well-formed base64 signature (64 zero bytes) — it parses `zBase64`, which is all the
    // `unknown_pubkey` path needs: verification short-circuits on the absent key BEFORE the signature
    // is ever checked, so the crypto need not be valid, only the SHAPE.
    signature: Buffer.from(new Uint8Array(64)).toString('base64'),
  } satisfies SignedOperation;
}

/**
 * A server that serves one op signed by an unenrolled device, on EVERY pull.
 *
 * Serving it on every pull is deliberate and safe: the pull phase pulls once, sees `unknown_pubkey`,
 * and forces ONE sidecar refetch at the SAME cursor (which delivers nothing — `bundle.refresh` is
 * `'unchanged'`), so `pull()` is called twice per cycle and both must carry the op. `insertQuarantinedOp`
 * is `INSERT OR IGNORE` (idempotent on id), so a repeat — including across a second sync tick — is a
 * no-op, never a PK collision that would fail the batch. Push accepts, because there is nothing to push.
 */
class QuarantiningTransport {
  push(request: PushRequest): Promise<PushResponse> {
    return Promise.resolve({
      results: request.ops.map((op) => ({ id: op.id, status: 'accepted' as const, serverSeq: 1 })),
      serverTime: SERVER_TIME,
    });
  }

  pull(request: PullRequest): Promise<PullResponse> {
    return Promise.resolve({
      ops: [foreignOp(fixture)],
      // Echo the cursor unchanged, as `RejectingTransport` does: `hasMore: false` breaks the pull loop
      // after this one batch, and the quarantine row is written whatever the cursor reads.
      nextCursor: request.cursor,
      hasMore: false,
      serverTime: SERVER_TIME,
    });
  }
}

describe('quarantined ops (api/01-sync §4.2) — a held-out pull batch reaches the screen', () => {
  test('an op from an unenrolled device is quarantined and §8.4 renders the quarantine section', async () => {
    const timer = virtualTimer();
    let client: SyncClient | null = null;
    const createSync: RootProps['createSync'] = (booted) => {
      if (booted.deviceId === null) return null;
      client = createSyncClient({
        db: booted.db,
        deviceId: booted.deviceId,
        readScope: readScopeOf(booted),
        transport: new QuarantiningTransport(),
        bundle: { refresh: () => Promise.resolve('unchanged') },
        applyPulledOp: (op) => booted.engine.applyPulledOp(op),
        refoldRefused: (op) => booted.engine.refoldRefused(op),
        unitOf: (type) => booted.registry.operations.unitFor(type),
        knowsOp: (op) => knowsOp(booted.registry.operations, op),
        crypto: noblePort,
        clock: { now: () => SERVER_TIME },
        timer,
        appState: fakeAppState(),
        netInfo: offlineNetInfo,
        initialSyncState: booted.syncState,
      });
      return client;
    };

    const screen = await mountRoot(fixture, { createSync });
    await signIn(screen);
    await openSyncStatus(screen);

    // The section must NOT be up before the pull — otherwise a section that renders unconditionally
    // would pass this test with the read wire cut. This is the denominator (T-14).
    expect(screen.query('sync-quarantine')).toBeNull();

    // Drive one real cycle from the screen's own manual-sync button: push (nothing), then pull, which
    // hands over the foreign op and holds it aside.
    fireOn(screen, 'sync-now');
    await drainSync(client, timer);

    // The row exists in the table the screen reads — the producer, checked directly (not the input).
    const held = await waitUntil(async () => {
      const rows = await fixture.app.db.db.selectFrom('quarantinedOps').select('id').execute();
      return rows.length > 0;
    });
    expect(held, 'the pull leg never wrote a quarantined_ops row').toBe(true);

    // And the shell re-read and rendered the section: hardcoding `quarantined` to `[]` in
    // shell-inputs.ts turns this red.
    const shown = await waitUntil(() => screen.query('sync-quarantine') !== null);
    expect(shown, 'the quarantine section never reached the sync-status screen').toBe(true);
  });
});

/** Let the triggered cycle finish, then let the shell re-read and re-render. */
async function drainSync(client: SyncClient | null, timer: VirtualTimer): Promise<void> {
  if (client === null) throw new Error('Root never called createSync — no client was composed');
  await act(async () => {
    timer.advance(60_000);
  });
  await act(async () => {
    await client.settle();
  });
  await settle();
}

/** The id of the op the server refused, read from the database the screen reads. */
async function rejectedOpId(): Promise<string> {
  const found = await waitUntil(async () => {
    const rows = await fixture.app.db.db
      .selectFrom('operations')
      .select('id')
      .where('syncStatus', '=', 'rejected')
      .execute();
    return rows.length > 0;
  });
  expect(found, 'the push leg never marked an op rejected').toBe(true);
  const row = await fixture.app.db.db
    .selectFrom('operations')
    .select('id')
    .where('syncStatus', '=', 'rejected')
    .executeTakeFirstOrThrow();
  return row.id ?? '';
}

describe('switcher error retry (design-system §5) — the read that failed, run again', () => {
  test('retry re-runs the directory read and the roster comes back', async () => {
    // Break the directory read for real, and NARROWLY. `listSwitcherUsers` selects
    // `id, name, photo_media_id`; the permission evaluator's `loadDirectorySnapshot` selects only
    // `id, status`. Dropping `photo_media_id` therefore makes the SWITCHER's read throw — exactly as
    // a partially-migrated projection would — while the boot's own directory prime still succeeds.
    // Renaming the whole table (tried first) breaks the evaluator too, which fails the boot before
    // the session controller is ever built: that reproduces a different bug, and a test that cannot
    // reach the surface it is about proves nothing about it.
    await sql`ALTER TABLE users_directory DROP COLUMN photo_media_id`.execute(fixture.app.db.db);

    const screen = await mountRoot(fixture);
    // `mountRoot` CLOSES the client DB and re-boots, so every handle taken before it is dead
    // ("driver has already been destroyed"). Re-read `fixture.app.db.db` after mounting — it is the
    // connection the mounted app is actually using, which is the one a test must manipulate.
    await waitUntil(() => screen.query('switcher-error') !== null);
    await settle();
    expect(screen.query('switcher-error')).not.toBeNull();
    expect(screen.query(`switcher-user-${fixture.userId}`)).toBeNull();

    // Heal the underlying cause, then press RETRY. If the button is `noop` — the shipping value until
    // this task — the roster stays broken forever and this assertion fails on a timeout.
    await sql`ALTER TABLE users_directory ADD COLUMN photo_media_id TEXT`.execute(
      fixture.app.db.db,
    );
    fireOn(screen, 'switcher-error.retry');
    await settle();

    const recovered = await waitUntil(
      () => screen.query(`switcher-user-${fixture.userId}`) !== null,
    );
    expect(recovered).toBe(true);
    expect(screen.query('switcher-error')).toBeNull();
  });
});

describe('the empty roster CTA is LIVE and reaches the wizard (design-system §5; D27 amends D23 §3)', () => {
  test('an empty directory renders guidance text AND a create control that opens enrolment', async () => {
    // A real empty roster: the device is enrolled, the directory exists, and it lists nobody. Seeded
    // by deactivating the one seeded user through the directory table `listSwitcherUsers` reads
    // (`packages/core/src/auth/repo.ts:412-415`, `WHERE status = 'active'`) — not by handing the
    // screen a fake `[]`, which would prove nothing about what a device reaches.
    await sql`UPDATE users_directory SET status = 'deactivated'`.execute(fixture.app.db.db);

    const screen = await mountRoot(fixture);
    const empty = await waitUntil(() => screen.query('switcher-empty') !== null);
    expect(empty, 'the switcher never reached its §5 Empty state').toBe(true);

    // §5 still requires the Empty state to SAY WHAT TO DO — the guidance line stays...
    expect(screen.query('switcher-empty.hint')).not.toBeNull();
    // ...and the CTA is now present, because a handler exists to service it. `EmptyState` renders its
    // CTA iff `onCreate` is supplied (EmptyState.tsx:56-62), so this node's PRESENCE is the presence
    // of a real affordance — it cannot be satisfied by a stub the way a rendered-but-dead button was.
    expect(screen.query('switcher-empty.cta')).not.toBeNull();
  });

  test('pressing it actually reaches the enrolment wizard on the real tree', async () => {
    // THE POINT OF A COMPOSED TEST. This control shipped DEAD through tasks 24, 119 and 143 without a
    // single red, because every test that touched it injected its own handler. Driving the real
    // `Root` is the only thing that proves the press reaches a surface rather than a `vi.fn()`.
    await sql`UPDATE users_directory SET status = 'deactivated'`.execute(fixture.app.db.db);

    const screen = await mountRoot(fixture);
    await waitUntil(() => screen.query('switcher-empty.cta') !== null);
    fire(screen.get('switcher-empty.cta'), 'onPress');

    const reached = await waitUntil(() => screen.query('enrollment-screen') !== null);
    expect(reached, 'the CTA did not reach Device Enrolment').toBe(true);
    // And the switcher is genuinely replaced, not merely overlaid.
    expect(screen.query('switcher-screen')).toBeNull();
  });

  test('the voluntary wizard is ABANDONABLE — back returns to the switcher and stays there', async () => {
    // THE RETURN TRIP, and the half the first version of this test missed. `resolveZone` re-derives
    // the zone from state on EVERY render, so a `reenrolling` flag that back does not clear makes the
    // wizard re-appear immediately: back becomes a dead loop, and afterwards every logged-out render
    // shows the wizard instead of the roster for the life of the process. Found by the PR-7 review.
    //
    // Asserting "we are on the switcher" once is NOT enough — a single render could land there before
    // the gate recomputes. The settle check below is what distinguishes "left the wizard" from
    // "bounced off it".
    await sql`UPDATE users_directory SET status = 'deactivated'`.execute(fixture.app.db.db);

    const screen = await mountRoot(fixture);
    await waitUntil(() => screen.query('switcher-empty.cta') !== null);
    fire(screen.get('switcher-empty.cta'), 'onPress');
    await waitUntil(() => screen.query('enrollment-screen') !== null);

    // The header arrow, for an iPhone, and the platform's back are one (design-system §8.1). This drives the REAL `BackHandler`
    // listener `useHardwareBack` registered, not a prop.
    let consumed = false;
    await act(async () => {
      consumed = __emitHardwareBack();
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });
    // Consumed, never passed through to Android — backing out of the wizard must not exit the app.
    expect(consumed).toBe(true);

    const back = await waitUntil(() => screen.query('switcher-screen') !== null);
    expect(back, 'back did not leave the voluntary wizard').toBe(true);
    // ...and it STAYS left: re-render and confirm the gate does not pull it straight back.
    await settle();
    expect(screen.query('enrollment-screen')).toBeNull();
    expect(screen.query('switcher-screen')).not.toBeNull();
  });

  test('back with TYPED input asks before discarding, instead of silently destroying it', async () => {
    // Found by a QA sweep. The test above drives the CLEAN-input path, so it stayed green while back
    // on a half-filled wizard threw the work away without asking — §8.1 requires a ConfirmSheet.
    //
    // The discard gate existed but was unreachable: it sat in `goBack`'s `exitApp` branch, and
    // `backTarget` only returns `exitApp` for shell+home, so `zone.kind === 'enrollment'` could never
    // be true there. The forced wizard swallowed back silently; the voluntary one destroyed input.
    await sql`UPDATE users_directory SET status = 'deactivated'`.execute(fixture.app.db.db);

    const screen = await mountRoot(fixture);
    await waitUntil(() => screen.query('switcher-empty.cta') !== null);
    fire(screen.get('switcher-empty.cta'), 'onPress');
    await waitUntil(() => screen.query('enrollment-screen') !== null);

    // Type through the REAL field's `onChangeText`, so the wizard is genuinely dirty.
    fire(screen.get('enroll-identifier.field'), 'onChangeText', 'gudang-selatan');
    await settle();

    let consumed = false;
    await act(async () => {
      consumed = __emitHardwareBack();
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });
    expect(consumed).toBe(true);

    // It ASKS: the sheet is up and the wizard is still mounted, work intact.
    expect(screen.query('enroll-discard-sheet')).not.toBeNull();
    expect(screen.query('enrollment-screen')).not.toBeNull();
    expect(screen.query('switcher-screen')).toBeNull();
  });
});

/** The viewfinder stand-in: reports ready after it mounts, and unpublishes on unmount. */
function FakePreview({
  publish,
  camera,
}: {
  readonly publish: (camera: CameraCapturePort | null) => void;
  readonly camera: CameraCapturePort;
}): null {
  useEffect(() => {
    publish(camera);
    return () => publish(null);
  }, [publish, camera]);
  return null;
}

/** A camera that hands back a fixed frame — the one thing that genuinely cannot exist under Node. */
function fakeCapturePlatform(
  overrides: Partial<CapturePlatform> = {},
): CapturePlatform & { readonly shots: number } {
  let shots = 0;
  const camera: CameraCapturePort = {
    takePicture: (): Promise<CameraShot> => {
      shots += 1;
      return Promise.resolve({ uri: 'file:///cache/shot.jpg', width: 1600, height: 1200 });
    },
  };
  const platform: CapturePlatform = {
    ensurePermission: () => Promise.resolve(true),
    // The real one renders `<CameraView onCameraReady=…>` and publishes only once that view is
    // MOUNTED. So does this: it used to publish when `renderPreview` was merely called, which hid
    // that the warming-up screen never mounted the preview and a real camera never became ready.
    renderPreview: (publish) => <FakePreview publish={publish} camera={camera} />,
    renderStill: (uri) => <View testID="capture-still" accessibilityLabel={uri} />,
    openStill: () => Promise.reject(new Error('not used')),
    ...overrides,
  };
  return Object.assign(platform, {
    get shots(): number {
      return shots;
    },
  });
}

const CAPTURED_REF: MediaRef = {
  mediaId: MEDIA_ID,
  sha256: 'b'.repeat(64),
  mime: 'image/jpeg',
  type: 'image',
  sizeBytes: 204_800,
  capturedAt: 1,
  location: null,
  userId: '01920000-0000-7000-8000-0000000130b1',
  deviceId: '01920000-0000-7000-8000-0000000130c1',
};

describe('the in-app camera entry point (06 §2.1) and §7 storage bands', () => {
  async function openCamera(band: StorageBand): Promise<{
    readonly screen: RenderResult;
    readonly media: RecordingMediaClient;
  }> {
    const media = fakeMediaClient({ band, shot: CAPTURED_REF });
    const screen = await mountRoot(fixture, {
      createMedia: () => media,
      capturePlatform: fakeCapturePlatform(),
    });
    await signIn(screen);
    fireCreateNote(screen);
    await settle();
    fireOn(screen, 'notes.editor.attach');
    await settle();
    await waitUntil(() => screen.query('capture-screen') !== null);
    await settle();
    return { screen, media };
  }

  test('the editor attach button opens the capture surface and the shutter reaches the pipeline', async () => {
    const { screen, media } = await openCamera('normal');

    // The surface exists on a real device now. Before this task `capturePhoto` was the REJECTING
    // `UNWIRED_NOTES_MEDIA` seam, so this press produced an unhandled rejection and no screen.
    expect(screen.query('capture-screen')).not.toBeNull();
    await waitUntil(() => screen.query('capture-shutter') !== null);
    await settle();

    expect(media.captureCalls).toHaveLength(0);
    fireOn(screen, 'capture-shutter');
    await settle();

    // `MediaClient.capturePhoto` — the method whose own file said "nothing in a shipping USER FLOW
    // calls capturePhoto" — was entered, with the SESSION's identity (06 §4, frozen at capture).
    expect(media.captureCalls).toHaveLength(1);
    expect((media.captureCalls[0] as { identity: { userId: string } }).identity.userId).toBe(
      fixture.userId,
    );

    // And the review frame the user confirms from, showing a decrypted copy of the photo. The saved
    // file itself is encrypted, so rendering its path showed an empty frame on Android.
    await waitUntil(() => screen.query('capture-review') !== null);
    expect(screen.query('capture-review')).not.toBeNull();
    expect(screen.get('capture-still').props.accessibilityLabel).toBe(RENDERED_SHOT_URI);
  });

  test('a parent re-render with a fresh camera seam does not rebuild the signed-in screens', async () => {
    // The idle Servisan board looped at 120% CPU on Android: `index.ts` called `Root(...)` with a
    // camera platform built inline, so every render handed Root a new one, which rebuilt the capture
    // callbacks, which re-ran the effect that builds the signed-in screens, which rendered again.
    // Each `rerenderRoot` below is one such production render, bounded so the test can count them.
    let built = 0;
    const screen = await mountRoot(fixture, {
      createMedia: () => fakeMediaClient({ band: 'normal' }),
      capturePlatform: fakeCapturePlatform(),
      onScreensBuilt: () => {
        built += 1;
      },
    });
    await signIn(screen);
    await settle();
    const afterSignIn = built;
    expect(afterSignIn).toBeGreaterThan(0);
    // Idle, nothing rebuilds on its own either.
    for (let i = 0; i < 3; i += 1) await settle();
    expect(built).toBe(afterSignIn);

    for (let i = 0; i < 3; i += 1) {
      screen.rerenderRoot({ capturePlatform: fakeCapturePlatform() });
      await settle();
    }
    expect(built).toBe(afterSignIn);

    // The camera still opens afterwards.
    fireCreateNote(screen);
    await settle();
    fireOn(screen, 'notes.editor.attach');
    expect(await waitUntil(() => screen.query('capture-shutter') !== null)).toBe(true);
  });

  test('the screen that asked for the photo stays mounted under the camera and gets the photo back', async () => {
    // The capture surface used to REPLACE the shell zone, which unmounted the screen awaiting the
    // photo: the notes editor (and every repair step holding photos) was gone when the camera closed,
    // and the shot resolved into nothing. It is an overlay now, so the editor and its typed title
    // survive, and the save carries the captured photo.
    const media = fakeMediaClient({ band: 'normal', shot: CAPTURED_REF });
    const screen = await mountRoot(fixture, {
      createMedia: () => media,
      capturePlatform: fakeCapturePlatform(),
    });
    await signIn(screen);
    fireCreateNote(screen);
    await settle();
    fire(screen.get('notes.editor.title.field'), 'onChangeText', 'Layar retak');
    await settle();
    fireOn(screen, 'notes.editor.attach');
    await settle();
    expect(await waitUntil(() => screen.query('capture-shutter') !== null)).toBe(true);
    // Covered, not unmounted.
    expect(screen.query('notes.editor')).not.toBeNull();

    fireOn(screen, 'capture-shutter');
    await settle();
    expect(await waitUntil(() => screen.query('capture-use') !== null)).toBe(true);
    fireOn(screen, 'capture-use');
    await settle();

    expect(await waitUntil(() => screen.query('capture-screen') === null)).toBe(true);
    expect(screen.query('notes.editor')).not.toBeNull();
    expect(screen.get('notes.editor.title.field').props.value).toBe('Layar retak');

    fireOn(screen, 'notes.editor.save');
    await settle();
    const saved = await waitUntil(async () => {
      const rows = await fixture.app.db.db
        .selectFrom('operations')
        .select(['signedCoreJcs', 'hash', 'signature'])
        .where('type', '=', 'notes.note_created')
        .execute();
      // The payload lives only in the signed text since client migration 6.
      return rows.some((row) =>
        JSON.stringify(operationFromSignedCoreJcs(row.signedCoreJcs, row).payload).includes(
          CAPTURED_REF.mediaId,
        ),
      );
    });
    expect(saved, 'the saved note does not carry the captured photo').toBe(true);
  });

  test('a notification tapped while the camera is open waits for the photo, then asks', async () => {
    let tap: ((response: PushTap) => void) | null = null;
    const screen = await mountRoot(fixture, {
      createMedia: () => fakeMediaClient({ band: 'normal', shot: CAPTURED_REF }),
      capturePlatform: fakeCapturePlatform(),
      pushRouter: {
        subscribeToResponses: (next) => {
          tap = next;
          return () => undefined;
        },
        getInitialResponse: () => Promise.resolve(null),
      },
    });
    await signIn(screen);
    fireCreateNote(screen);
    await settle();
    fireOn(screen, 'notes.editor.attach');
    expect(await waitUntil(() => screen.query('capture-shutter') !== null)).toBe(true);

    await act(async () => {
      tap?.({ data: { category: 'ahead', route: 'ahead', params: {} } });
    });
    await settle();
    expect(screen.query('capture-shutter')).not.toBeNull();
    expect(screen.query('notes.editor.discard')).toBeNull();

    fireOn(screen, 'capture-shutter');
    expect(await waitUntil(() => screen.query('capture-use') !== null)).toBe(true);
    fireOn(screen, 'capture-use');
    // Nothing was typed: the question is about the photo, which is in the note by then.
    expect(await waitUntil(() => screen.query('notes.editor.discard') !== null)).toBe(true);
  });

  test('06 §7: a `warning` band renders the low-storage banner over the viewfinder', async () => {
    const { screen } = await openCamera('warning');
    await waitUntil(() => screen.query('capture-storage-banner') !== null);
    // `storageBand()` shipped with zero consumers, so this banner had never rendered on a device.
    expect(screen.query('capture-storage-banner')).not.toBeNull();
  });

  test('06 §7: `capture_refused` replaces the viewfinder with the explicit refusal, not a banner', async () => {
    const { screen } = await openCamera('capture_refused');
    await waitUntil(() => screen.query('capture-refused') !== null);
    expect(screen.query('capture-refused')).not.toBeNull();
    // The positive control §7 actually demands: no live viewfinder behind the refusal, which would
    // imply a shutter that does nothing (PRD-012 §6's "silent camera death").
    expect(screen.query('capture-viewfinder')).toBeNull();
    expect(screen.query('capture-shutter')).toBeNull();
    expect(screen.query('capture-storage-banner')).toBeNull();
  });

  test('the capture surface YIELDS TO AN IDLE LOCK — a locked device never shows a live viewfinder', async () => {
    // api/02-auth §6.4 + design-system §8.2. This is a REGRESSION TEST for a defect in this task's
    // own first draft: `App` returned the capture surface on `capture !== null` alone, so the zone
    // it had just computed was never read and a lock that fired with the camera open kept rendering
    // the viewfinder over an ended session. The comment above that early return asserted the
    // opposite — which is why this is a test and not a second comment.
    const clock = advanceableClock();
    const timer = manualTimer();
    const media = fakeMediaClient({ band: 'normal', shot: CAPTURED_REF });
    const screen = await mountRoot(fixture, {
      clock,
      timer,
      createMedia: () => media,
      capturePlatform: fakeCapturePlatform(),
    });
    await signIn(screen);
    fireCreateNote(screen);
    await settle();
    fireOn(screen, 'notes.editor.attach');
    await settle();

    // THE DENOMINATOR (T-14): the viewfinder really is up before the lock, or the assertion below
    // would pass against a capture that never opened.
    const live = await waitUntil(() => screen.query('capture-shutter') !== null);
    expect(live, 'the viewfinder never opened — the lock assertion would be vacuous').toBe(true);

    // Idle past the tenant's deadline and run one real tick through the composed idle ticker.
    clock.advance((IDLE_LOCK_DEFAULT_SECONDS + 1) * 1000);
    await act(async () => {
      timer.fire();
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });

    const locked = await waitUntil(() => screen.query('switcher-lock-banner') !== null);
    expect(locked, 'the idle lock never reached the shell').toBe(true);
    expect(screen.query('capture-screen')).toBeNull();
    expect(screen.query('capture-shutter')).toBeNull();
  });

  test('a `normal` band renders NO banner — the control that separates "wired" from "always warns"', async () => {
    const { screen } = await openCamera('normal');
    // ASSERT THE VIEWFINDER IS LIVE FIRST. Without this line the test passed while the capture
    // surface did not exist AT ALL (falsified: reverting the seam to `UNWIRED_NOTES_MEDIA` left this
    // one green while its three neighbours went red) — a screen that never opened also has no
    // banner. A negative control has to prove it is looking at the thing it says has no banner.
    const live = await waitUntil(() => screen.query('capture-shutter') !== null);
    expect(live, 'the viewfinder never became ready — this test would pass vacuously').toBe(true);
    expect(screen.query('capture-storage-banner')).toBeNull();
  });

  test('a pending capture does NOT survive an idle lock into a DIFFERENT user’s session', async () => {
    // The compounding half of the idle-lock story (06 §4; api/02-auth §6.4). The zone guard (above)
    // hides the viewfinder WHILE locked — but the host held `state`/`settleRef` with no identity
    // reset, so when a DIFFERENT user unlocked they landed directly on the outgoing user's live
    // viewfinder, shutter armed. A shot pressed there stamps the INCOMING user (`identityRef`) into
    // the OUTGOING user's dead promise, producing an orphan attributed to the wrong person — the
    // exact cross-user attribution the switcher exists to prevent. Two real users, real PINs.
    await seedTwoUsers(fixture);

    const clock = advanceableClock();
    const timer = manualTimer();
    const media = fakeMediaClient({ band: 'normal', shot: CAPTURED_REF });
    const screen = await mountRoot(fixture, {
      clock,
      timer,
      createMedia: () => media,
      capturePlatform: fakeCapturePlatform(),
    });

    // User A opens the camera.
    fireOn(screen, `switcher-user-${fixture.userId}`);
    await settle();
    expect(await submitPin(screen, TEST_PIN)).toBe(true);
    fireCreateNote(screen);
    await settle();
    fireOn(screen, 'notes.editor.attach');
    await settle();
    const live = await waitUntil(() => screen.query('capture-shutter') !== null);
    expect(live, 'user A’s viewfinder never opened — the rest is vacuous').toBe(true);

    // Idle lock ends A's session.
    clock.advance((IDLE_LOCK_DEFAULT_SECONDS + 1) * 1000);
    await act(async () => {
      timer.fire();
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });
    expect(await waitUntil(() => screen.query('switcher-lock-banner') !== null)).toBe(true);

    // User B unlocks — a DIFFERENT user on the shared device.
    fireOn(screen, `switcher-user-${SECOND_USER_ID}`);
    await settle();
    expect(await submitPin(screen, TEST_PIN)).toBe(true);
    const home = await waitUntil(() => screen.query('notes.list.title') !== null);

    // B lands on B's OWN home, never on A's camera. Pre-fix: `captureScreenAfterBUnlock: true`,
    // `captureShutterAfterBUnlock: true`, `notesListAfterBUnlock: false` — B unlocked straight onto
    // A's armed viewfinder. The identity guard (`openedForUserRef`/`stranded`) makes all three flip.
    expect(home, 'user B never reached their own home').toBe(true);
    expect(screen.query('capture-screen')).toBeNull();
    expect(screen.query('capture-shutter')).toBeNull();
    // And the shutter was never pressed under B — no capture was attributed across the switch.
    expect(media.captureCalls).toHaveLength(0);
  });
});
