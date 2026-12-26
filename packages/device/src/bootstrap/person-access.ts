// What a signed-in person may read here beyond the device (least-privilege sync, owner decisions
// 2026-10-31 and 2026-11-01). A device holds on disk only what its people may read; when someone
// signs in who may read more, such as an owner on the store's counter PC, the server checks their
// PIN, and their extra is pulled into an in-memory store for as long as they stay signed in
// (core `PersonStore`). The rule is the same for every person and every role: the extra is what the
// person may read minus what the device holds, and for most people it is empty, so nothing happens.
//
// Offline at sign-in, the extra cannot come down. The PIN is kept in memory until the server has
// checked it, and the next sync (connectivity back, a poke, the periodic cycle) tries again; reads
// of the extra say "Perlu internet" meanwhile (`NOT_ON_DEVICE`). Once checked, only the session
// token is kept, and it ends with the person: sign-out, switching person, idle lock or app close.
import {
  AppUpdateRequiredError,
  dropPersonStoreTables,
  hasPendingVerifier,
  PersonStore,
  SyncTransportError,
  type ClockPort,
  type CryptoPort,
  type DeviceReads,
  type InvalidationBus,
  type ModuleRegistry,
} from '@bolusi/core';
import { sql } from 'kysely';
import type { ClientDb } from '@bolusi/db-client';
import type { SignedOperation } from '@bolusi/schemas';

import { consoleDiagnostics } from '../ports/diagnostics.js';
import type { PersonTransportPort } from './transport.js';

/**
 * Where a person's extra stands. `none`: nobody signed in, or nothing beyond the device. `waiting`:
 * not checked by the server yet (offline, or a check in flight). `open`: pulled, or pulling.
 * `refused`: the server did not accept the PIN (changed on another device); signing in again fixes
 * it. `ended`: the server ended the session (expired, or the person left the store).
 */
export type PersonAccessStatus = 'none' | 'waiting' | 'open' | 'refused' | 'ended';

export interface PersonAccessDeps {
  readonly db: ClientDb;
  readonly registry: Pick<ModuleRegistry<never>, 'projections' | 'operations'>;
  readonly invalidation: InvalidationBus;
  readonly deviceReads: DeviceReads;
  readonly crypto: CryptoPort;
  readonly clock: ClockPort;
  readonly knowsOp: (op: Pick<SignedOperation, 'type' | 'schemaVersion'>) => boolean;
  /** Whether a PIN change for the person made here has not reached the server yet. */
  readonly pinPending?: (userId: string) => Promise<boolean>;
  /** Whether the person has changes here not yet pushed; reads the outbox unless a test passes one. */
  readonly unpushed?: (userId: string) => Promise<boolean>;
  /** Opens the store; core's `PersonStore.open` unless a test passes another. */
  readonly openStore?: (
    reads: readonly string[],
    visitStoreId: string | null,
  ) => Promise<PersonStoreLike>;
  /**
   * One item of the platform's secret storage (where the device token lives) holding the proofs of
   * work that may not have reached the server yet, so a restart does not strand it: decision
   * sessions, and the PIN someone changed here, which the server still knows them by.
   */
  readonly heldDecisions: SecretItemPort;
}

/** One item of a platform's secret storage: a small string, sealed at rest. */
export interface SecretItemPort {
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
  delete(): Promise<void>;
}

/** The parts of core's `PersonStore` this controller drives. */
export type PersonStoreLike = Pick<
  PersonStore<never>,
  'reads' | 'tables' | 'pull' | 'applyAppended' | 'refuse' | 'close' | 'visitStoreId'
>;

/**
 * What opening a store visit came to. `offline`: the server could not be reached. `failed`: they
 * do not work there, nobody is signed in, or their session could not be opened (sign in again).
 */
export type VisitOpening = 'opened' | 'offline' | 'failed';

export interface PersonAccess {
  /** The person legs, bound once the sync client exists (it knows the server and device token). */
  bindTransport(port: PersonTransportPort | null): void;
  /** The reads some op type is read with that the device does not hold. */
  heldReads(): readonly string[];
  /**
   * A person signed in with `pin`; `mayRead` says which reads their grants on this device hold.
   * Their extra is what they may read of `heldReads()`, worked out once the device knows its own
   * read set (a new device has not pulled yet). Empty, nothing goes to the server.
   */
  begin(person: {
    readonly userId: string;
    readonly pin: string;
    readonly mayRead: (permissionId: string) => boolean;
  }): Promise<void>;
  /** The person left: drop their store and end their session (best effort). */
  end(): Promise<void>;
  /** Check the PIN if still waiting, then pull the person's store until current. */
  sync(): Promise<void>;
  /**
   * Whether a read's data is here: the device's own, or the signed-in person's store once it has
   * pulled to the end (before that a list would look complete while it is not).
   */
  readHere(permissionId: string): boolean;
  /**
   * `readHere`, after waiting for a pull of the person's store that is under way: a screen opened
   * just after sign-in waits for it rather than saying "Perlu internet" while online.
   */
  whenHere(permissionId: string): Promise<boolean>;
  /**
   * The device is about to hold `added` itself (inside its pull's transaction): a store holding any
   * of them closes first, so the device's folds reach its own tables, and opens again after.
   */
  beforeDeviceGrows(added: readonly string[]): Promise<void>;
  /**
   * The device no longer holds `removed` (inside its pull's transaction, which may still roll
   * back): a signed-in person who may read any of them gets their extra opened right after, so it
   * is here before their next command rather than after the sync cycle settles.
   */
  afterDeviceShrinks(removed: readonly string[]): void;
  /** Fold one of this device's own new changes into the person's store (inside the append). */
  applyAppended(op: SignedOperation): Promise<void>;
  /**
   * Open a store visit (owner decision 2026-12-09): the signed-in person reads `storeId`, another
   * store they work at, live from the server, in place of the device's own store, and makes the
   * decisions that live there (a runtime acting in that store, device runtime.ts). Online only;
   * it ends when they leave it, sign out, switch or lock.
   */
  visit(storeId: string): Promise<VisitOpening>;
  /** Back to the device's own store: the visit's data is dropped. */
  leaveVisit(): Promise<void>;
  /** The store being visited, or null; `ready` once its data has come down. */
  visiting(): { readonly storeId: string; readonly ready: boolean } | null;
  /** Fold a store visit's own decision into the visit (inside the append). */
  applyVisit(op: SignedOperation): Promise<void>;
  /** A change the server refused: take it back out of the person's store too. */
  refuse(
    op: Pick<SignedOperation, 'id' | 'type' | 'entityType' | 'entityId' | 'storeId'>,
  ): Promise<void>;
  /**
   * A person session for `userId`, the signed-in person, which the server opened after checking their
   * PIN itself: what a shared device sends to act as them on an online call (server
   * auth/acting-user.ts). Opened on demand with the PIN kept in memory; null when someone else is
   * signed in, the PIN is gone, or the server could not be reached or refused it.
   */
  sessionFor(userId: string): Promise<string | null>;
  /**
   * What the upload of a PIN made here sends as proof of who made it. As `sessionFor`, except that a
   * PIN the server does not have yet proves nobody: the PIN it replaced does, if there was one. Null
   * without either; the server then takes a first PIN by its own rule (server routes/users.ts
   * `firstPinActor`).
   */
  pinProof(userId: string): Promise<string | null>;
  /**
   * The signed-in person's open session while they read more here than the device holds, for a
   * read of their extra that is not a pull (a photo of an owner's record): never opens one.
   */
  readingSession(): string | null;
  /**
   * The signed-in person changed their own PIN here: sessions opened from now on can use it. The old
   * one is kept, sealed, until the change reaches the server, which it proves (`pinProof`).
   */
  pinChanged(userId: string, oldPin: string, newPin: string): Promise<void>;
  /**
   * The decision sessions a push of these authors' changes carries: every one opened here whose
   * decisions may not have reached the server yet, expired or not. The server judges each decision
   * by the session as it stood when the decision was made (server oplog/steps/decision.ts).
   */
  proofs(authors: readonly string[]): readonly string[];
  /** A sync cycle finished: sessions kept only for what has now been sent are ended. */
  pushed(): Promise<void>;
  /** Read back the decision sessions an earlier run kept for its unsent decisions (boot). */
  restore(): Promise<void>;
  /**
   * Whether `userId` may decide right now: signed in, with a decision session opened on their
   * approval PIN since they signed in. A lock, a switch or a restart ends that, though the session
   * itself is kept to send what it covers (`proofs`).
   */
  canProve(userId: string): boolean;
  /**
   * Open a decision session for the signed-in person with their approval PIN, which only the
   * server checks (server auth/approval-pins.ts). It proves their decisions here for
   * DECISION_LIVE_MS, or until they leave.
   */
  openDecision(userId: string, approvalPin: string): Promise<DecisionOpening>;
  /** Run `reload` whenever the people of a visited store arrive, or their visit ends. */
  onVisitPeople(reload: () => Promise<void>): void;
  status(): PersonAccessStatus;
  /** The signed-in person this access is for, or null. */
  userId(): string | null;
  subscribe(listener: () => void): () => void;
}

/**
 * What opening a decision session came to. `wrong`: not their approval PIN. `notSet`: they have none
 * yet. `locked`: too many wrong ones, wait. `offline`: the server could not be reached. `failed`:
 * anything else, or they are no longer the one signed in.
 */
export type DecisionOpening = 'opened' | 'wrong' | 'notSet' | 'locked' | 'offline' | 'failed';

/** How long one approval PIN proves a run of decisions here (the server keeps it a little longer). */
export const DECISION_LIVE_MS = 10 * 60 * 1000;

interface Person {
  readonly userId: string;
  readonly mayRead: (permissionId: string) => boolean;
  /** Kept in memory until the server has checked it, or until they leave if it never needs to. */
  pin: string | null;
  /** A PIN they changed to here: the server takes it once the change reaches it. */
  nextPin: string | null;
  token: string | null;
  /** When the server stops taking `token` (its clock, so read with a margin). */
  tokenExpiresAt: number;
  /** A session being opened for an online call (`sessionFor`), which later calls wait for. */
  opening: Promise<string | null> | null;
  /** The upload of the PIN they signed in with, made here, which their online calls wait for. */
  sendingPin: Promise<void> | null;
  /** The decision session their approval PIN opened, and until when it proves them here. */
  decision: { readonly token: string; readonly until: number } | null;
  store: PersonStoreLike | null;
  /** The store pulled to the end at least once: its reads are here. */
  complete: boolean;
  /** Reads to open the store with again, after it closed for the device's own pull. */
  reopen: readonly string[] | null;
  /** The store they are visiting (the store is that visit's), or null. */
  visiting: string | null;
  /** Their extra at the device's own store, to open again when the visit ends. */
  homeReads: readonly string[] | null;
  status: PersonAccessStatus;
}

/** The longest a left person's session is kept for their unsent work (`leaving` below). */
const LEAVING_MAX_MS = 10 * 60 * 1000;

interface Leaving {
  readonly userId: string;
  readonly token: string;
  readonly since: number;
  readonly expiresAt: number;
}

/** A decision session opened here, kept until the decisions it covers have been sent. */
interface HeldDecision {
  readonly userId: string;
  readonly token: string;
  /** Until when it proves new decisions here (`DECISION_LIVE_MS`), while they stay signed in. */
  readonly until: number;
}

/**
 * The PIN someone had before they changed it here. The server checks them by it until the change
 * arrives, and only a check by it proves the change is theirs, however long the shop was offline.
 */
interface HeldPin {
  readonly userId: string;
  readonly oldPin: string;
}

const isHeldDecision = (entry: Partial<HeldDecision>): entry is HeldDecision =>
  typeof entry.userId === 'string' &&
  typeof entry.token === 'string' &&
  typeof entry.until === 'number';

const isHeldPin = (entry: Partial<HeldPin>): entry is HeldPin =>
  typeof entry.userId === 'string' && typeof entry.oldPin === 'string';

function parseHeld(raw: string | null): { decisions: HeldDecision[]; pins: HeldPin[] } {
  try {
    const value: unknown = JSON.parse(raw ?? '[]');
    const entries = (Array.isArray(value) ? value : []).filter(
      (entry): entry is object => typeof entry === 'object' && entry !== null,
    );
    return { decisions: entries.filter(isHeldDecision), pins: entries.filter(isHeldPin) };
  } catch {
    return { decisions: [], pins: [] };
  }
}

/**
 * A read missing its data asks the server again (each try may send the PIN, and the server limits
 * PIN checks per device): first after this long, then twice as long each time, up to the max.
 */
const RETRY_FIRST_MS = 3000;
const RETRY_MAX_MS = 5 * 60 * 1000;

/** Opened again this long before the server's expiry, so a device clock a little behind still works. */
const SESSION_EXPIRY_MARGIN_MS = 5 * 60 * 1000;

export function createPersonAccess(deps: PersonAccessDeps): PersonAccess {
  /** Whether a session expiring then still works now, with the margin for a clock behind. */
  const live = (expiresAt: number): boolean =>
    expiresAt - SESSION_EXPIRY_MARGIN_MS > deps.clock.now();
  let transport: PersonTransportPort | null = null;
  let person: Person | null = null;
  /**
   * Sign-in sessions of people who just left, kept only until a PIN change they made here reaches
   * the server (the next sign-in, with the new PIN, cannot prove it while the server still knows the
   * old one). A lock right after a PIN change must not strand it. Never past LEAVING_MAX_MS or the
   * session's own end.
   */
  const leaving: Leaving[] = [];
  /**
   * Every decision session opened here whose decisions may not have reached the server: the server
   * takes a decision from a shared device only with its author's session (server
   * oplog/steps/decision.ts). Kept in secret storage, so neither a lock, a restart nor a long time
   * offline strands a refund already given; dropped once its person has nothing left to send.
   */
  let held: HeldDecision[] = [];
  /** Beside them, the PINs changed here since the server last heard ({@link HeldPin}). */
  let heldPins: HeldPin[] = [];
  let saving: Promise<void> = Promise.resolve();
  const saveHeld = (): Promise<void> => {
    const entries = [...held, ...heldPins];
    const value = entries.length === 0 ? null : JSON.stringify(entries);
    saving = saving
      .then(() => (value === null ? deps.heldDecisions.delete() : deps.heldDecisions.set(value)))
      .catch((error: unknown) => {
        consoleDiagnostics.warn('keeping proofs of unsent work failed', {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    return saving;
  };
  const settleHeld = async (): Promise<void> => {
    const now = deps.clock.now();
    const done: HeldDecision[] = [];
    for (const entry of held) {
      // The signed-in person's open session still proves new decisions.
      if (person?.decision?.token === entry.token && entry.until > now) continue;
      if (await unpushed(entry.userId).catch(() => true)) continue;
      done.push(entry);
    }
    if (done.length === 0) return;
    held = held.filter((entry) => !done.includes(entry));
    await saveHeld();
    for (const entry of done) void transport?.end(entry.token).catch(() => undefined);
  };
  const forgetPin = async (userId: string): Promise<void> => {
    if (!heldPins.some((entry) => entry.userId === userId)) return;
    heldPins = heldPins.filter((entry) => entry.userId !== userId);
    await saveHeld();
  };
  const settleHeldPins = async (): Promise<void> => {
    for (const { userId } of [...heldPins]) {
      if (!(await pinPending(userId).catch(() => true))) await forgetPin(userId);
    }
  };
  /** A session opened by the PIN they had before their change here, which it proves; null if none. */
  const oldPinSession = async (userId: string): Promise<string | null> => {
    const entry = heldPins.find((one) => one.userId === userId);
    const port = transport;
    if (entry === undefined || port === null) return null;
    try {
      const opened = await port.open({ userId, pin: entry.oldPin });
      leaving.push({
        userId,
        token: opened.token,
        since: deps.clock.now(),
        expiresAt: opened.expiresAt,
      });
      return opened.token;
    } catch (error) {
      // The server knows them by another PIN by now: this one proves nothing any more.
      if (error instanceof SyncTransportError && error.code === 'AUTH_INVALID_CREDENTIALS') {
        await forgetPin(userId);
      }
      return null;
    }
  };
  const finishLeaving = (entry: Leaving): void => {
    const at = leaving.indexOf(entry);
    if (at === -1) return;
    leaving.splice(at, 1);
    void transport?.end(entry.token).catch(() => undefined);
  };
  const settleLeaving = async (): Promise<void> => {
    for (const entry of [...leaving]) {
      const overdue = deps.clock.now() - entry.since > LEAVING_MAX_MS || !live(entry.expiresAt);
      const waiting =
        !overdue &&
        ((await unpushed(entry.userId).catch(() => false)) ||
          (await pinPending(entry.userId).catch(() => false)));
      if (!waiting) finishLeaving(entry);
    }
  };
  let running: Promise<void> | null = null;
  /** A sync due once the device's transaction is done (`syncAfterDevice`), until it has run. */
  let due: Promise<void> | null = null;
  /** When a read missing its data may next ask the server, and the gap after that. */
  let retryAt = 0;
  let retryGap = RETRY_FIRST_MS;
  let again = false;
  /** Bumped by every sign-in, so a slower earlier one never overwrites a later one. */
  let generation = 0;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  const setStatus = (target: Person, status: PersonAccessStatus): void => {
    if (target.status === status) return;
    target.status = status;
    if (status === 'open') retryGap = RETRY_FIRST_MS;
    if (person === target) notify();
  };

  const pinPending =
    deps.pinPending ?? ((userId: string) => hasPendingVerifier(deps.db.db, userId));
  const unpushed =
    deps.unpushed ??
    (async (userId: string) => {
      const rows = await sql`
        SELECT 1 FROM operations WHERE sync_status = 'local' AND user_id = ${userId} LIMIT 1
      `.execute(deps.db.db);
      return rows.rows.length > 0;
    });

  const peopleReloads: (() => Promise<void>)[] = [];
  const reloadPeople = async (): Promise<void> => {
    for (const reload of peopleReloads) await reload();
  };

  const storeDeps = {
    db: deps.db.db as never,
    transaction: <T>(fn: () => Promise<T>) => deps.db.transaction(() => fn()),
    crypto: deps.crypto,
    clock: deps.clock,
    projections: deps.registry.projections,
    operations: deps.registry.operations,
    invalidation: deps.invalidation,
    knowsOp: deps.knowsOp,
    deviceHolds: (read: string) => deps.deviceReads.holdsRead(read),
    onPeople: () => reloadPeople(),
  };

  /**
   * Open a store for `reads` (their visit's, while visiting), unless the person left or moved on
   * meanwhile, in which case it is dropped.
   */
  const openStore = async (target: Person, reads: readonly string[]): Promise<void> => {
    const visit = target.visiting;
    const store = await (
      deps.openStore ??
      ((wanted, visitStoreId) =>
        PersonStore.open<never>(storeDeps, wanted, visitStoreId === null ? {} : { visitStoreId }))
    )(reads, visit);
    if (person !== target || target.visiting !== visit) {
      await store.close();
      return;
    }
    target.store = store;
    target.complete = false;
  };

  const drop = async (target: Person): Promise<void> => {
    const { store, token, visiting } = target;
    target.store = null;
    target.complete = false;
    target.reopen = null;
    target.visiting = null;
    target.homeReads = null;
    target.token = null;
    target.pin = null;
    await store?.close();
    if (token !== null && transport !== null) {
      void transport.end(token).catch(() => undefined);
    }
    if (visiting !== null) await reloadPeople();
  };

  /**
   * Open a session with the PIN in memory. After a PIN change here the server knows the old one
   * until the change reaches it, and the new one from then on: the old is tried first, then the new.
   */
  const openSession = async (
    target: Person,
    port: PersonTransportPort,
    pin: string,
  ): ReturnType<PersonTransportPort['open']> => {
    try {
      return await port.open({ userId: target.userId, pin });
    } catch (error) {
      const next = target.nextPin;
      if (
        next === null ||
        !(error instanceof SyncTransportError) ||
        error.code !== 'AUTH_INVALID_CREDENTIALS'
      ) {
        throw error;
      }
      const opened = await port.open({ userId: target.userId, pin: next });
      if (target.pin !== null) target.pin = next;
      target.nextPin = null;
      return opened;
    }
  };

  const once = async (target: Person, port: PersonTransportPort): Promise<void> => {
    if (target.token === null) {
      if (target.pin === null) return;
      // A PIN just changed here must reach the server before the server can check it.
      if (await pinPending(target.userId)) {
        await port.sendPendingPins();
        if (await pinPending(target.userId)) return;
      }
      // Sending it may itself have opened the session (`pinProof` proves the upload).
      if (person !== target || target.pin === null || target.token !== null) return;
      const opened = await openSession(target, port, target.pin);
      target.pin = null;
      target.nextPin = null;
      if (person !== target || target.token !== null) {
        void port.end(opened.token).catch(() => undefined);
        return;
      }
      target.token = opened.token;
      target.tokenExpiresAt = opened.expiresAt;
      await openStore(target, opened.readSet);
      setStatus(target, 'open');
    }
    if (target.store === null && target.reopen !== null) {
      const reads = target.reopen;
      target.reopen = null;
      await openStore(target, reads);
    } else if (target.store === null || target.store.tables.length === 0) {
      // A session opened while the device held all they may read (an online call, `sessionFor`)
      // holds no store. Once the device holds less, their extra opens on that session: the server's
      // pull says what it is, starting the store over if it differs (`reopen` below).
      const extra = deps.deviceReads.heldReads().filter(target.mayRead);
      if (extra.length > 0) {
        const empty = target.store;
        target.store = null;
        await empty?.close();
        if (person !== target) return;
        await openStore(target, extra);
        setStatus(target, 'open');
      }
    }
    for (;;) {
      const store = target.store;
      const token = target.token;
      if (store === null || token === null || person !== target) return;
      const outcome = await store.pull({ pull: (request) => port.pull(token, request) });
      if (target.store !== store) return;
      if (outcome.kind === 'current') {
        if (!target.complete) {
          target.complete = true;
          // Screens that said "Perlu internet" read the store now.
          if (store.tables.length > 0) deps.invalidation.emit(new Set(store.tables));
          notify();
        }
        return;
      }
      // What the person may read here changed (a role edit): start the store over.
      target.store = null;
      await store.close();
      if (person !== target) return;
      await openStore(target, outcome.reads);
    }
  };

  const run = async (): Promise<void> => {
    const target = person;
    const port = transport;
    if (
      target === null ||
      port === null ||
      target.status === 'refused' ||
      target.status === 'ended' ||
      // A new device: what it holds itself comes with its first pull, which syncs this again.
      !deps.deviceReads.known()
    )
      return;
    if (target.token === null) {
      const extra = deps.deviceReads.heldReads().filter(target.mayRead);
      if (extra.length === 0) {
        // Nothing beyond the device: the PIN does not leave it. It stays in memory while they are
        // signed in, so if the device comes to hold less (the store's first staff person was just
        // added) their extra opens without asking for it again.
        setStatus(target, 'none');
        return;
      }
      if (target.pin === null) {
        setStatus(target, 'ended');
        return;
      }
    }
    try {
      await once(target, port);
    } catch (error) {
      // A fetch that never reached the server rejects with a TypeError: offline, tried again.
      if (error instanceof TypeError) return;
      if (!(error instanceof SyncTransportError) && !(error instanceof AppUpdateRequiredError)) {
        consoleDiagnostics.warn('person sync failed', {
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      if (error instanceof SyncTransportError && error.code === 'AUTH_INVALID_CREDENTIALS') {
        // The server's verifier differs from this device's (the PIN changed elsewhere and has
        // not come down yet). Not retried with the same PIN: signing in again does it.
        target.pin = null;
        setStatus(target, 'refused');
      } else if (error instanceof SyncTransportError && error.code === 'PERSON_SESSION_INVALID') {
        await drop(target);
        setStatus(target, 'ended');
      }
      // Anything else (offline, a timeout, a rate limit, a newer app): tried again next sync.
    }
  };

  /** Whether the PIN they typed was made here and has not reached the server (it knows no other). */
  const typedPinUnsent = async (target: Person): Promise<boolean> =>
    target.nextPin === null && target.token === null && (await pinPending(target.userId));

  /**
   * Send the PIN they signed in with before the server is asked to check it. Asked first, it says
   * wrong, and a few wrong ones lock the person out: a new owner's first minutes in the app.
   * False when it could not be sent.
   */
  const typedPinSent = async (target: Person, port: PersonTransportPort): Promise<boolean> => {
    if (!(await typedPinUnsent(target))) return true;
    target.sendingPin ??= port
      .sendPendingPins()
      .catch(() => undefined)
      .finally(() => (target.sendingPin = null));
    await target.sendingPin;
    return person === target && !(await typedPinUnsent(target));
  };

  /**
   * The person's sign-in session, opened with the PIN in memory when there is none or it expired.
   * A store's pull reads through this one (`target.token`), never through a decision session.
   */
  const signInSession = async (
    target: Person,
    port: PersonTransportPort,
  ): Promise<string | null> => {
    if (target.token !== null) {
      // An expired token proves nobody: it is opened again while the PIN is still in memory. A
      // store's pull reads the token each time, so it carries on with the new one.
      if (live(target.tokenExpiresAt)) return target.token;
      void port.end(target.token).catch(() => undefined);
      target.token = null;
    }
    if (target.pin === null) return null;
    // One open at a time: a decision made right after sign-in waits for the one under way.
    if (target.opening !== null) return target.opening;
    const pin = target.pin;
    const opening = (async () => {
      try {
        // The sign-in PIN in memory is the one the server knows until a change made here
        // reaches it, and that upload is itself proven by this session, so it opens first.
        return await openSession(target, port, pin);
      } catch {
        return null;
      }
    })();
    target.opening = opening.then((result) => result?.token ?? null);
    const opened = await opening;
    target.opening = null;
    if (opened === null) return null;
    if (person !== target || target.token !== null) {
      void port.end(opened.token).catch(() => undefined);
      return person === target ? target.token : null;
    }
    // The PIN stays in memory, as when nothing extra was asked for, so an extra that appears
    // later still opens; the token now proves them.
    target.token = opened.token;
    target.tokenExpiresAt = opened.expiresAt;
    if (opened.readSet.length > 0 && target.store === null) {
      target.reopen = opened.readSet;
      setStatus(target, 'open');
      void access.sync();
    }
    return opened.token;
  };

  /** A session that proves `userId` with nothing to open: just left with work unsent, or deciding. */
  const sessionAtHand = (userId: string): string | null => {
    const target = person;
    const left = leaving.find((entry) => entry.userId === userId && live(entry.expiresAt));
    const signedIn = target?.userId === userId && target.token !== null;
    if (left !== undefined && !signedIn) return left.token;
    // A decision session proves the person too, and their decisions: an owner's online change
    // made while it is open needs no second approval PIN (server auth/acting-user.ts).
    const decision = target?.userId === userId ? target.decision : null;
    return decision !== null && decision.until > deps.clock.now() ? decision.token : null;
  };

  /**
   * What the device holds itself is changing, inside its transaction: the person's extra opens
   * again right after. Known at once (`due`), so a read asked for meanwhile waits for it.
   */
  const syncAfterDevice = (): void => {
    const mine = new Promise<void>((resolve) => setTimeout(resolve, 0))
      .then(() => access.sync())
      .finally(() => {
        if (due === mine) due = null;
      });
    due = mine;
  };

  const access: PersonAccess = {
    bindTransport(port) {
      transport = port;
    },

    heldReads: () => deps.deviceReads.heldReads(),

    async begin({ userId, pin, mayRead }) {
      const mine = (generation += 1);
      await access.end();
      if (mine !== generation) return;
      person = {
        userId,
        mayRead,
        pin,
        nextPin: null,
        token: null,
        tokenExpiresAt: 0,
        opening: null,
        sendingPin: null,
        decision: null,
        store: null,
        complete: false,
        reopen: null,
        visiting: null,
        homeReads: null,
        status: 'waiting',
      };
      retryAt = 0;
      retryGap = RETRY_FIRST_MS;
      notify();
      void access.sync();
    },

    async end() {
      const target = person;
      if (target === null) return;
      person = null;
      const token = target.token;
      target.token = null;
      // Their decision session stays held (`held`) until what it covers is sent.
      target.decision = null;
      await drop(target);
      notify();
      const port = transport;
      const since = deps.clock.now();
      await settleHeld();
      if (token === null || port === null) {
        await settleLeaving();
        return;
      }
      leaving.push({ userId: target.userId, token, since, expiresAt: target.tokenExpiresAt });
      if (await pinPending(target.userId).catch(() => false)) {
        // Sent now, proven by this session; the queue keeps it if the send fails.
        await port.sendPendingPins().catch(() => undefined);
      }
      await settleLeaving();
    },

    proofs(authors) {
      const wanted = new Set(authors);
      return held.filter((entry) => wanted.has(entry.userId)).map((entry) => entry.token);
    },

    async pushed() {
      await settleLeaving();
      await settleHeldPins();
      await settleHeld();
    },

    async restore() {
      const kept = parseHeld(await deps.heldDecisions.get());
      const known = new Set(held.map((entry) => entry.token));
      held = [...kept.decisions.filter((entry) => !known.has(entry.token)), ...held];
      const changed = new Set(heldPins.map((entry) => entry.userId));
      heldPins = [...kept.pins.filter((entry) => !changed.has(entry.userId)), ...heldPins];
    },

    canProve(userId) {
      // Never by a session `held` for a push: that one covers only what was decided before they left.
      const decision = person?.userId === userId ? person.decision : null;
      return decision !== null && decision.until > deps.clock.now();
    },

    async openDecision(userId, approvalPin) {
      const target = person;
      const port = transport;
      if (target === null || target.userId !== userId || port === null) return 'failed';
      let opened: { readonly token: string; readonly expiresAt: number };
      try {
        opened = await port.openDecision({ userId, approvalPin });
      } catch (error) {
        // A fetch that never reached the server rejects with a TypeError.
        if (error instanceof TypeError) return 'offline';
        if (!(error instanceof SyncTransportError)) return 'failed';
        if (error.code === 'AUTH_INVALID_CREDENTIALS') return 'wrong';
        if (error.code === 'APPROVAL_PIN_NOT_SET') return 'notSet';
        if (error.code === 'APPROVAL_PIN_LOCKED') return 'locked';
        // No answer at all (a timeout, no connection) is offline; any other answer a failure.
        return error.status === null ? 'offline' : 'failed';
      }
      if (person !== target) {
        void port.end(opened.token).catch(() => undefined);
        return 'failed';
      }
      const until = Math.min(
        deps.clock.now() + DECISION_LIVE_MS,
        opened.expiresAt - SESSION_EXPIRY_MARGIN_MS,
      );
      // An earlier session stays held for the decisions it already covers.
      target.decision = { token: opened.token, until };
      held.push({ userId, token: opened.token, until });
      await saveHeld();
      await settleHeld();
      return 'opened';
    },

    sync() {
      if (running !== null) {
        again = true;
        return running;
      }
      // Cleared in the same turn the loop ends: a sync asked for after that starts a new run.
      running = (async () => {
        try {
          do {
            again = false;
            await run();
          } while (again);
        } finally {
          running = null;
          void settleHeldPins();
        }
      })();
      return running;
    },

    readHere(permissionId) {
      const store = person?.complete === true ? person.store : null;
      // A visit's reads are all from the store visited: what the device holds is its own store's.
      if (person?.visiting != null) return store?.reads.includes(permissionId) ?? false;
      if (deps.deviceReads.holdsRead(permissionId)) return true;
      return store?.reads.includes(permissionId) ?? false;
    },

    async whenHere(permissionId) {
      // Asked while nothing runs, after a check or a pull that failed (a timeout, the server busy),
      // or while what the person may read beyond the device was not known yet: try again now rather
      // than at the next sync cycle, backing off while it keeps failing. Not waited for, so a slow
      // network never holds the screen: the store's tables changing runs the read again once the
      // data is here. Never for a refused PIN or an ended session (signing in again does it).
      if (running === null && due === null) {
        const now = deps.clock.now();
        if (
          person !== null &&
          person.status !== 'refused' &&
          person.status !== 'ended' &&
          now >= retryAt &&
          !access.readHere(permissionId)
        ) {
          retryAt = now + retryGap;
          retryGap = Math.min(retryGap * 2, RETRY_MAX_MS);
          void access.sync();
        }
        return access.readHere(permissionId);
      }
      // A sync pulls to the end or fails (offline), so at most two rounds: the one running when
      // asked, and the one it started again for a request that came in meanwhile. A transaction
      // open now is another task's (a query never runs inside its own), so it is waited out too.
      for (let round = 0; round < 2 && !access.readHere(permissionId); round += 1) {
        const pending = due ?? running;
        if (pending === null || person === null) break;
        await pending;
      }
      return access.readHere(permissionId);
    },

    async beforeDeviceGrows(added) {
      const target = person;
      if (target !== null && target.visiting !== null) {
        // The device's folds name its own tables (core createProjectionEngine), so a visit's stay
        // open; only the extra to open again afterwards loses what the device now holds.
        if (target.homeReads !== null) {
          target.homeReads = target.homeReads.filter((read) => !added.includes(read));
        }
        return;
      }
      const store = target?.store ?? null;
      const touched = store?.reads.some((read) => added.includes(read)) ?? false;
      // No store, or one still opening: tables left by a batch that rolled back may still shadow
      // the device's (an opening one leaves the device's reads out itself, `deviceHolds`).
      if (store === null) {
        await dropPersonStoreTables(deps.db.db);
        if (target !== null && target.reopen !== null) {
          target.reopen = target.reopen.filter((read) => !added.includes(read));
        }
        return;
      }
      if (target === null || !touched) return;
      target.store = null;
      target.complete = false;
      target.reopen = store.reads.filter((read) => !added.includes(read));
      await store.close({ withinTransaction: true });
      notify();
      // After the device's transaction: the store opens again with what is still extra.
      syncAfterDevice();
    },

    afterDeviceShrinks(removed) {
      const target = person;
      if (target === null || !removed.some(target.mayRead)) return;
      // Asked for by the read set itself, not a screen: no back-off to wait out.
      retryAt = 0;
      retryGap = RETRY_FIRST_MS;
      // After the device's transaction, like `beforeDeviceGrows`.
      syncAfterDevice();
    },

    async applyAppended(op) {
      // The device's own store's changes: never into a visit's store.
      if (person?.visiting != null) return;
      await person?.store?.applyAppended(op);
    },

    async applyVisit(op) {
      const target = person;
      if (target === null || target.visiting === null || op.storeId !== target.visiting) {
        throw new Error('a store visit appended outside its visit');
      }
      await target.store?.applyAppended(op);
    },

    async visit(storeId) {
      const target = person;
      const port = transport;
      if (target === null || port === null) return 'failed';
      if (target.visiting === storeId) return 'opened';
      // The visit's store pulls on the sign-in session, so an open decision session cannot stand in.
      const token = await signInSession(target, port);
      if (token === null) return person === target && target.pin !== null ? 'offline' : 'failed';
      // What they read there, from the first page of the visit's pull; the store pulls the rest.
      let reads: readonly string[];
      try {
        const first = await port.pull(token, {
          cursor: 0,
          limit: 1,
          devicesDirectoryVersion: 0,
          person: true,
          store: storeId,
        });
        reads = first.readSet ?? [];
      } catch (error) {
        if (error instanceof TypeError) return 'offline';
        if (error instanceof SyncTransportError && error.status === null) return 'offline';
        return 'failed';
      }
      if (person !== target || reads.length === 0) return 'failed';
      const prior = target.store;
      // The extra they read at the device's own store opens again when the visit ends.
      if (target.visiting === null) {
        target.homeReads = prior?.reads ?? target.reopen ?? target.homeReads;
      }
      target.store = null;
      target.complete = false;
      target.reopen = null;
      target.visiting = storeId;
      await prior?.close();
      if (person !== target || target.visiting !== storeId) return 'failed';
      await openStore(target, reads);
      setStatus(target, 'open');
      notify();
      void access.sync();
      return 'opened';
    },

    async leaveVisit() {
      const target = person;
      if (target === null || target.visiting === null) return;
      const store = target.store;
      target.visiting = null;
      target.store = null;
      target.complete = false;
      target.reopen =
        target.homeReads !== null && target.homeReads.length > 0 ? target.homeReads : null;
      target.homeReads = null;
      await store?.close();
      await reloadPeople();
      notify();
      void access.sync();
    },

    visiting() {
      const target = person;
      if (target === null || target.visiting === null) return null;
      return {
        storeId: target.visiting,
        ready: target.complete && target.store !== null,
      };
    },

    async refuse(op) {
      await person?.store?.refuse(op);
    },

    readingSession() {
      const target = person;
      if (target === null || target.store === null || target.token === null) return null;
      return live(target.tokenExpiresAt) ? target.token : null;
    },

    async sessionFor(userId) {
      const known = sessionAtHand(userId);
      if (known !== null) return known;
      const target = person;
      const port = transport;
      if (target === null || target.userId !== userId || port === null) return null;
      if (!(await typedPinSent(target, port))) return null;
      return signInSession(target, port);
    },

    async pinProof(userId) {
      const known = sessionAtHand(userId);
      if (known !== null) return known;
      const target = person;
      const port = transport;
      if (target?.userId === userId && port !== null && !(await typedPinUnsent(target))) {
        const token = await signInSession(target, port);
        if (token !== null) return token;
      }
      return oldPinSession(userId);
    },

    async pinChanged(userId, oldPin, newPin) {
      // The first of several changes: the server knows none of the PINs in between.
      if (!heldPins.some((entry) => entry.userId === userId)) {
        heldPins.push({ userId, oldPin });
        await saveHeld();
      }
      if (person === null || person.userId !== userId) return;
      if (person.pin === null) {
        // Already checked: the next check is a sign-in, with whatever PIN they type.
        return;
      }
      person.nextPin = newPin;
    },

    onVisitPeople(reload) {
      peopleReloads.push(reload);
    },

    status: () => person?.status ?? 'none',
    userId: () => person?.userId ?? null,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return access;
}
