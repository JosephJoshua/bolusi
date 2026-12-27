// Ready copies for new devices (core sync/copy.ts): which copy a device gets, building it, and
// serving its parts.
//
// A copy is kept per store and read set: every device whose pull would bring the same ops shares
// one builder (builder.ts), so the second new phone of a store is ready at once. A device is only
// ever offered the copy of its own read set as the server works it out now, and a part is served
// only to a device whose read set still matches, so a copy never carries more than the device's
// own pull would. A fresh copy is offered as it is. A copy up to a day old is offered too (the
// device pulls the little that came after it) while a newer one is built beside it; an older one is
// brought up to date first. Either build folds only what arrived since the last.
//
// Builds run one at a time in a worker thread. A build's progress is how far its pull cursor has
// got through the tenant's changes. Copies live in `dir`; each builder keeps its newest two, so a
// device part way through a download can finish it after the next build. Each copy's description
// is kept beside its parts, so a restarted server offers the copies it already has.
//
// Copies are kept warm by the stores' own devices: a device's pull brings its scope's copy up to
// date at most every `COPY_WARM_MS`, in the background. So a store's first copy is folded long
// before its next new device asks, and the copy a new device gets is at most hours behind.
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import { zCopyHead, type CopyOffer, type PullRequest, type PullResponse } from '@bolusi/schemas';
import { sql } from 'kysely';

import { askedAny, withheldKinds } from '../private-asks.js';
import { runPull, type PullDeps } from '../pull.js';
import { deviceReadSet, ownerLeft } from '../read-set.js';
import { copyPartFile, copyPartsDir, type BuiltCopy, type CopyBuildJob } from './builder.js';
import type { FromCopyWorker, ToCopyWorker } from './worker.js';

/** A business with fewer changes than this is quick to replay, so its devices get no copy. */
export const COPY_MIN_CHANGES = 5_000;
/** A copy younger than this is offered as it is. */
export const COPY_FRESH_MS = 10 * 60_000;
/** A copy younger than this is offered while a newer one is built; an older one is waited on. */
export const COPY_OFFERED_MS = 24 * 60 * 60_000;
/** How often a store's devices bring its copy up to date. */
export const COPY_WARM_MS = 6 * 60 * 60_000;
/** The description of a copy, beside its parts. */
const COPY_FILE = 'copy.json';
/** Copies a builder keeps, newest first. */
const KEPT_COPIES = 2;
/** Builds in a row that fail before a device is told to replay instead of waiting on another. */
const MAX_FAILED_BUILDS = 3;
/** After that many failures, how long until the scope is tried again. */
export const COPY_RETRY_MS = 60 * 60_000;
/** A builder no device has brought up to date for this long is gone (its read set changed): removed. */
export const COPY_ABANDONED_MS = 7 * 24 * 60 * 60_000;
/** How often a tenant's folder is looked through for builders that are gone. */
const PRUNE_EVERY_MS = 24 * 60 * 60_000;

/** The device asking. */
export interface CopyDevice {
  readonly tenantId: string;
  readonly deviceId: string;
  readonly storeId: string | null;
}

/** How a build runs: in the worker thread, or (tests) in this one. */
export type CopyBuildRunner = (
  job: CopyBuildJob,
  pull: (request: PullRequest) => Promise<PullResponse>,
) => Promise<BuiltCopy>;

export interface CopyServiceDeps {
  /** Where builders and their copies live (COPY_DIR). */
  readonly dir: string;
  readonly pull: PullDeps;
  readonly now: () => number;
  readonly runBuild?: CopyBuildRunner;
  /** Fewer changes than this get no copy (`COPY_MIN_CHANGES`). */
  readonly minChanges?: number;
  /** Told of a build that failed, for the server's error log. */
  readonly onBuildFailed?: (error: unknown) => void;
}

interface Scope {
  readonly tenantId: string;
  readonly storeId: string | null;
  readonly readSet: readonly string[];
  readonly personal: boolean;
  readonly key: string;
  readonly dir: string;
}

type ReadyCopy = BuiltCopy & { readonly builtAt: number };

interface Builder {
  /** Reading the copies an earlier server run left. */
  readonly loaded: Promise<void>;
  ready: ReadyCopy[];
  building: Promise<void> | null;
  percent: number | null;
  /** Builds in a row that failed. */
  failures: number;
  /** When the last of those failed. */
  failedAt: number;
}

/** The worker file beside this one, also when this runs from source under a test runner. */
function workerFile(): URL {
  const here = import.meta.url;
  return here.endsWith('.ts')
    ? new URL(here.replace('/src/', '/dist/').replace(/service\.ts$/, 'worker.js'))
    : new URL('./worker.js', here);
}

/** Runs builds in one worker thread, one at a time. */
export function workerBuildRunner(): CopyBuildRunner & { close(): Promise<void> } {
  let worker: Worker | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const run: CopyBuildRunner = (job, pull) => {
    const next = queue.then(
      () =>
        new Promise<BuiltCopy>((resolve, reject) => {
          // Its own heap, beside the server's (deploy/systemd: 1.5 GB on a 4 GB host).
          const thread = (worker ??= new Worker(fileURLToPath(workerFile()), {
            resourceLimits: { maxOldGenerationSizeMb: 768 },
          }));
          const onMessage = (message: FromCopyWorker): void => {
            if (message.kind === 'pull') {
              pull(message.request).then(
                (response) =>
                  thread.postMessage({
                    kind: 'pulled',
                    id: message.id,
                    response,
                  } satisfies ToCopyWorker),
                (error: unknown) =>
                  thread.postMessage({
                    kind: 'pull-failed',
                    id: message.id,
                    message: error instanceof Error ? error.message : String(error),
                  } satisfies ToCopyWorker),
              );
              return;
            }
            thread.off('message', onMessage);
            thread.off('error', onError);
            thread.off('exit', onExit);
            if (message.kind === 'built') resolve(message.copy);
            else reject(new Error(message.message));
          };
          const onError = (error: Error): void => {
            thread.off('message', onMessage);
            thread.off('exit', onExit);
            worker = null;
            reject(error);
          };
          // A worker that stops without an error (killed, or out of memory) fails the build, so the
          // builder is free to try again rather than wait forever.
          const onExit = (code: number): void => {
            thread.off('message', onMessage);
            thread.off('error', onError);
            worker = null;
            reject(new Error(`the copy worker stopped (exit code ${code})`));
          };
          thread.on('message', onMessage);
          thread.once('error', onError);
          thread.once('exit', onExit);
          thread.postMessage({ kind: 'build', job } satisfies ToCopyWorker);
        }),
    );
    queue = next.catch(() => undefined);
    return next;
  };
  return Object.assign(run, {
    async close(): Promise<void> {
      await worker?.terminate();
      worker = null;
    },
  });
}

export class CopyService {
  readonly #deps: CopyServiceDeps;
  readonly #builders = new Map<string, Builder>();
  /** When each device last warmed its scope's copy. */
  readonly #warmed = new Map<string, number>();
  /** When each tenant's folder was last looked through for builders that are gone. */
  readonly #pruned = new Map<string, number>();
  readonly #runner: CopyBuildRunner & { close?: () => Promise<void> };

  constructor(deps: CopyServiceDeps) {
    this.#deps = deps;
    this.#runner = deps.runBuild ?? workerBuildRunner();
  }

  /** What this device would pull, and the builder that folds it; null when it gets nothing more. */
  async #scope(device: CopyDevice): Promise<Scope | null> {
    const { tenantId, storeId } = device;
    const scope = await this.#deps.pull.forTenant(tenantId, async (db) => {
      const row = await db
        .selectFrom('devices')
        .select(['personalUserId'])
        .where('id', '=', device.deviceId)
        .executeTakeFirst();
      const owner = row?.personalUserId ?? null;
      const reads = { storeId, personalUserId: owner };
      if (await ownerLeft(db, tenantId, reads)) return null;
      const readSet = await deviceReadSet(db, tenantId, reads, this.#deps.pull.readScope);
      const withheld = owner === null ? [] : withheldKinds(new Set(readSet));
      // Their own requests of those kinds are in no copy others share: their device replays.
      if (owner !== null && withheld.length > 0 && (await askedAny(db, owner, withheld))) {
        return null;
      }
      return { readSet, personal: withheld.length > 0 };
    });
    if (scope === null) return null;
    const { personal } = scope;
    const readSet = [...scope.readSet].sort();
    const key = createHash('sha256')
      .update(JSON.stringify([tenantId, storeId, readSet, ...(personal ? ['personal'] : [])]))
      .digest('hex')
      .slice(0, 32);
    const dir = join(this.#deps.dir, tenantId, key);
    return { tenantId, storeId, readSet, personal, key, dir };
  }

  async #builder(scope: Scope): Promise<Builder> {
    let builder = this.#builders.get(scope.key);
    if (builder === undefined) {
      const fresh: Builder = {
        loaded: this.#load(scope.dir).then(
          (ready) => {
            fresh.ready = ready;
          },
          // Nothing readable is kept: the builder starts over rather than refuse every device.
          (error: unknown) => this.#deps.onBuildFailed?.(error),
        ),
        ready: [],
        building: null,
        percent: null,
        failures: 0,
        failedAt: 0,
      };
      builder = fresh;
      this.#builders.set(scope.key, builder);
    }
    await builder.loaded;
    return builder;
  }

  /** The copies an earlier server run built for this scope, newest first. */
  async #load(dir: string): Promise<ReadyCopy[]> {
    const ready: ReadyCopy[] = [];
    for (const copyId of await readdir(join(dir, 'copies')).catch(() => [] as string[])) {
      const text = await readFile(join(copyPartsDir(dir, copyId), COPY_FILE), 'utf8').catch(
        () => null,
      );
      if (text === null) continue;
      let kept: Partial<ReadyCopy>;
      try {
        kept = JSON.parse(text) as Partial<ReadyCopy>;
      } catch {
        continue;
      }
      const head = zCopyHead.safeParse(kept.head);
      if (
        kept.copyId !== copyId ||
        !head.success ||
        typeof kept.parts !== 'number' ||
        typeof kept.bytes !== 'number' ||
        typeof kept.builtAt !== 'number'
      )
        continue;
      ready.push({
        copyId,
        head: head.data,
        parts: kept.parts,
        bytes: kept.bytes,
        builtAt: kept.builtAt,
      });
    }
    return ready.sort((a, b) => b.builtAt - a.builtAt).slice(0, KEPT_COPIES);
  }

  /** Bring the scope's copy up to date in the background. */
  #build(scope: Scope, builder: Builder): void {
    if (builder.building !== null) return;
    builder.percent = 0;
    const job: CopyBuildJob = { dir: scope.dir, copyId: randomUUID() };
    builder.building = (async () => {
      const newest = await this.#newest(scope.tenantId);
      const copy = await this.#runner(job, async (request) => {
        if (newest > 0) builder.percent = Math.min(99, Math.floor((request.cursor / newest) * 100));
        return runPull(this.#deps.pull, scope, request);
      });
      const built: ReadyCopy = { ...copy, builtAt: this.#deps.now() };
      // Written whole or not at all, so a server stopped part way never finds half a description.
      const file = join(copyPartsDir(scope.dir, copy.copyId), COPY_FILE);
      await writeFile(`${file}.tmp`, JSON.stringify(built));
      await rename(`${file}.tmp`, file);
      builder.ready = [built, ...builder.ready];
      for (const old of builder.ready.slice(KEPT_COPIES)) {
        await rm(copyPartsDir(scope.dir, old.copyId), { recursive: true, force: true });
      }
      builder.ready = builder.ready.slice(0, KEPT_COPIES);
      await this.#sweep(scope.dir, new Set(builder.ready.map((ready) => ready.copyId)));
      builder.failures = 0;
    })()
      .catch((error: unknown) => {
        builder.failures += 1;
        builder.failedAt = this.#deps.now();
        this.#deps.onBuildFailed?.(error);
      })
      .finally(() => {
        builder.building = null;
        builder.percent = null;
      });
  }

  /** Whether a build may start: not while builds keep failing, until a while after the last. */
  #mayBuild(builder: Builder): boolean {
    return (
      builder.failures < MAX_FAILED_BUILDS || this.#deps.now() - builder.failedAt >= COPY_RETRY_MS
    );
  }

  /**
   * Remove the tenant's builders no device has brought up to date for `COPY_ABANDONED_MS`: a read
   * set that changed (staff joined or left) leaves its old builder behind, a whole device database.
   */
  async #prune(tenantId: string): Promise<void> {
    const now = this.#deps.now();
    const last = this.#pruned.get(tenantId);
    if (last !== undefined && now - last < PRUNE_EVERY_MS) return;
    this.#pruned.set(tenantId, now);
    const root = join(this.#deps.dir, tenantId);
    for (const key of await readdir(root).catch(() => [] as string[])) {
      const builder = this.#builders.get(key);
      if (builder?.building) continue;
      const dir = join(root, key);
      const ready = builder === undefined ? await this.#load(dir).catch(() => []) : builder.ready;
      const touched =
        ready[0]?.builtAt ??
        (await stat(dir).catch(() => null))?.mtimeMs ??
        Number.NEGATIVE_INFINITY;
      if (now - touched < COPY_ABANDONED_MS) continue;
      this.#builders.delete(key);
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Copies left on disk by an earlier server run are not offered; remove them. */
  async #sweep(dir: string, keep: ReadonlySet<string>): Promise<void> {
    const copies = await readdir(join(dir, 'copies')).catch(() => [] as string[]);
    for (const copyId of copies) {
      if (!keep.has(copyId))
        await rm(join(dir, 'copies', copyId), { recursive: true, force: true });
    }
  }

  /** The tenant's newest change (its serverSeq). */
  #newest(tenantId: string): Promise<number> {
    return this.#deps.pull.forTenant(tenantId, async (db) => {
      const row = await sql<{ seq: string | null }>`
        SELECT MAX(server_seq)::text AS seq FROM operations
      `.execute(db);
      return Number(row.rows[0]?.seq ?? 0);
    });
  }

  /**
   * After a device's pull: bring its scope's copy up to date if that is due. Cheap when it is not
   * due (no query); never throws, and the build itself runs in the background.
   */
  async warm(device: CopyDevice): Promise<void> {
    const now = this.#deps.now();
    const last = this.#warmed.get(device.deviceId);
    if (last !== undefined && now - last < COPY_WARM_MS) return;
    this.#warmed.set(device.deviceId, now);
    try {
      if ((await this.#newest(device.tenantId)) < (this.#deps.minChanges ?? COPY_MIN_CHANGES))
        return;
      const scope = await this.#scope(device);
      if (scope === null) return;
      const builder = await this.#builder(scope);
      const newest = builder.ready[0];
      const age = newest === undefined ? Infinity : now - newest.builtAt;
      if (age >= COPY_WARM_MS && this.#mayBuild(builder)) this.#build(scope, builder);
      await this.#prune(device.tenantId);
    } catch (error) {
      this.#deps.onBuildFailed?.(error);
    }
  }

  /** `POST /v1/sync/copy`: this device's copy when it is ready, else the build under way. */
  async offer(device: CopyDevice): Promise<CopyOffer> {
    if ((await this.#newest(device.tenantId)) < (this.#deps.minChanges ?? COPY_MIN_CHANGES)) {
      return { status: 'unavailable' };
    }
    const scope = await this.#scope(device);
    if (scope === null) return { status: 'unavailable' };
    const builder = await this.#builder(scope);
    const newest = builder.ready[0];
    const age = newest === undefined ? Infinity : this.#deps.now() - newest.builtAt;
    // Brought up to date beside the one offered, for the next device.
    if (age >= COPY_FRESH_MS && this.#mayBuild(builder)) this.#build(scope, builder);
    if (newest !== undefined && age < COPY_OFFERED_MS) {
      return {
        status: 'ready',
        id: newest.copyId,
        head: newest.head,
        parts: newest.parts,
        bytes: newest.bytes,
      };
    }
    // A build that keeps failing is not waited on: the device replays every change, as before.
    if (builder.failures >= MAX_FAILED_BUILDS) return { status: 'unavailable' };
    return { status: 'preparing', percent: builder.percent };
  }

  /**
   * `GET /v1/sync/copy/:id/:part`: the part's gzipped bytes, or null when this device may not have
   * that copy (another read set, or one the server no longer keeps).
   */
  async part(device: CopyDevice, copyId: string, part: number): Promise<Uint8Array | null> {
    const scope = await this.#scope(device);
    if (scope === null) return null;
    const copy = (await this.#builder(scope)).ready.find((ready) => ready.copyId === copyId);
    if (copy === undefined || !Number.isInteger(part) || part < 0 || part >= copy.parts)
      return null;
    const file = copyPartFile(scope.dir, copyId, part);
    if (!(await stat(file).catch(() => null))?.isFile()) return null;
    return readFile(file);
  }

  /** Waits for the build under way, if any (tests). */
  async settle(): Promise<void> {
    await Promise.all([...this.#builders.values()].map((builder) => builder.building));
  }

  async close(): Promise<void> {
    await this.settle();
    await this.#runner.close?.();
  }
}
