// THE MEDIA CLIENT — the composition task 18's engine was waiting for.
//
// Task 18 shipped `MediaDrainLoop`, `prunePlanFor`, `fetchAndVerifyMedia` and the `MediaFilePort`
// adapter, and nothing constructed any of them. This file is the constructor: it assembles the loop
// with its real ports (the one DB connection, the fetch media transport, the expo filesystem, the
// clock/timer), attaches 06 §5.2's triggers, registers the background task, runs the pruning pass,
// and exposes the capture entry points. It mirrors `bootstrap/sync-client.ts` deliberately —
// same shape, same lifecycle, same injected-ports discipline — because 06 §5.2 says the media
// triggers "mirror the sync-loop triggers", and two loops with the same job should not have two
// different shapes for a reader to reconcile.
//
// ── FR-1138: THE TWO LOOPS DO NOT TOUCH ─────────────────────────────────────────────────────────
// Nothing in this file imports `SyncLoop`, `SyncClient`, or any op table, and nothing in the sync
// client imports this. They share the DB CONNECTION and four PORT TYPES (`ClockPort`, `TimerPort`,
// `AppStatePort`, `NetInfoPort`) and no state at all. That is what makes "a note is usable before
// its photo has uploaded" (06 §1) structural rather than a hope: a media queue stuck on a 3 G uplink
// has no edge through which it could delay an op push.
//
// ── WHAT IS REAL HERE, AND WHAT IS NOT (stated plainly, task 24's standard) ─────────────────────
//   REAL:    the drain loop over the real `MediaTransportPort` (api/03 §3) and the real
//            `MediaFilePort`; crash recovery at start; §5.2 triggers (a)(b)(c)(e); the background
//            task registration WITH its Restricted outcome reported; the pruning actor; the
//            capture and signature pipelines; the render-time remote cache.
//   WIRED END-TO-END NOW (task 130): the notes editor's attach button (`NoteEditor.tsx`) calls
//            `runtime.capturePhoto`, which `Root` binds to the REAL `CaptureHost` seam over
//            `createExpoCapturePlatform()` (`index.ts`), and `loadThumbnail` binds to
//            `createThumbnailLoader` (task 120). The attach button "opens a camera instead of
//            throwing" (index.ts). `UNWIRED_NOTES_MEDIA.capturePhoto` (which REJECTS, never resolves a
//            fake `null`) is the fallback ONLY for `media === null` / a build with no camera binding
//            (`bootstrap/notes.ts`) — no longer the only value the app has.
//   NOT VERIFIABLE HERE: anything requiring hardware EXECUTION. No camera, no Android device, no iOS
//            device (D12/D13) — so "the shutter produces bytes that reach the server" is wired but
//            unexecuted. Every native call below is type-checked against the installed SDK 57
//            declarations and unrun; the LOGIC around them runs in the test lane.
import {
  base64ToBytes,
  MediaDrainLoop,
  recoverInterruptedUploads,
  findMediaItem,
  markReadingAsked,
  type ClockPort,
  type CryptoPort,
  type MediaDrainTrigger,
  type MediaFilePort,
  type ScratchFilePort,
  type MediaSurfacePort,
  type MediaSurfacing,
  type StorageBand,
  type TimerPort,
} from '@bolusi/core';
import type { ClientDatabase, ClientDb } from '@bolusi/db-client';

import type {
  BackgroundBinding,
  BackgroundLease,
  BackgroundRegistration,
} from '../bootstrap/background-task.js';
import { registerMediaDrainTask } from './background-task.js';
import {
  capturePhoto,
  type CameraCapturePort,
  type CaptureIdentity,
  type CaptureOutcome,
} from './capture.js';
import { type ImageCompressorPort } from './compression.js';
import {
  createPruningPass,
  type PruneReason,
  type PruneReport,
  type RemoteCacheEntry,
} from './pruning.js';
import {
  importAudio,
  importDocument,
  importImage,
  importVideo,
  type PickedImage,
  type PickedDocument,
  type RecordedAudio,
  type RecordedVideo,
} from './import.js';
import { attachMediaToOperation } from './queue.js';
import {
  CHAT_VIDEO_MAX_SECONDS,
  chatVideoTrouble,
  isAudioMime,
  isDocumentMime,
  MEDIA_EXTENSION,
  type ChatVideo,
  type ChatVideoTrouble,
  type DocumentRef,
  type MediaRef,
  type VideoMime,
  type VoiceRef,
} from '@bolusi/schemas';
import {
  loadLocalMediaOnly,
  loadMediaForRender,
  type RenderableMedia,
  type RenderableMediaRef,
} from './remote-cache.js';
import {
  captureSignature,
  keepPaperSignature,
  type SignatureCaptureDeps,
  type SignatureOutcome,
} from './signature.js';
import { type PadSize, type SignatureBitmap, type SignatureStroke } from './signature-png.js';
import { createMediaTriggers, type MediaTriggers } from './triggers.js';
import type { AppStatePort, NetInfoPort } from '../bootstrap/triggers.js';
import type { MediaClientTransport } from './transport.js';
import { clipLengthMs } from './video-length.js';

/** Cap on the retained surfacing buffer — a device running for a week must not grow it unbounded. */
const SURFACE_BUFFER_MAX = 100;

export interface MediaClientDeps {
  readonly db: ClientDb;
  readonly transport: MediaClientTransport;
  readonly files: MediaFilePort;
  /** The plain copies of what was picked or recorded, before they are kept. */
  readonly scratch: ScratchFilePort;
  readonly compressor: ImageCompressorPort;
  readonly crypto: CryptoPort;
  readonly clock: ClockPort;
  readonly timer: TimerPort;
  readonly appState: AppStatePort;
  readonly netInfo: NetInfoPort;
  readonly freeSpaceBytes: () => number;
  /** The op types whose photos leave this device once uploaded (`PruningDeps.heldOpTypes`). */
  readonly heldOpTypes: () => readonly string[];
  readonly moveToDocuments: (
    cacheUri: string,
    mediaId: string,
    extension: string,
  ) => Promise<string>;
  readonly writeToCache: (bytes: Uint8Array, mediaId: string, extension: string) => string;
  readonly findCached: (mediaId: string, extension: string) => string | null;
  readonly writeCached: (mediaId: string, extension: string, bytes: Uint8Array) => Promise<string>;
  readonly evictCached: (mediaId: string) => void;
  readonly listRemoteCache: () => readonly RemoteCacheEntry[];
  /** Decrypt a verified media file to a uri `<Image>` can render (task 158; identity in tests). */
  readonly toRenderUri: (path: string) => Promise<string>;
  /** Delete the transient render-decrypt plaintext temps (task 158) — called by the pruning pass. */
  readonly clearRenderTemps: () => void;
  readonly newId: () => string;
  readonly location: { getBestFix(): { lat: number; lng: number; accuracyMeters: number } | null };
  /**
   * The `expo-background-task` binding and the module-scope host (index.ts), or `null` when there is
   * none (Node, or a client built for one headless pass). `null` is an honest "trigger (d) is
   * absent", which `start()` reports as such — NOT a silently skipped registration.
   */
  readonly background: BackgroundBinding | null;
  readonly surface?: MediaSurfacePort;
  /** A photo finished uploading or failed: re-read the queue for the sync status now. */
  readonly onQueueChanged?: () => void;
  /** Where an un-awaited background rejection goes. Never swallowed (06 §8). */
  readonly onError: (error: unknown) => void;
}

/** What `start()` observed. Every field is a MEASURED outcome, not an assumption. */
export interface MediaStartReport {
  /**
   * Rows walked back `uploading → pending` by crash recovery, or `null` when the driver reports no
   * count. `null` is load-bearing (core's `recoverInterruptedUploads` explains it at length):
   * op-sqlite's `numAffectedRows` is unverified on device, so a caller gating on `> 0` would work in
   * every test and could silently never fire on a real phone.
   */
  readonly recovered: number | null;
  /** `null` when no platform was supplied — trigger (d) is absent, not failed. */
  readonly background: BackgroundRegistration | null;
  readonly prune: PruneReport | null;
}

/** A finished recording as a recorder hands it over. */
export interface VoiceClipBytes {
  readonly mimeType: string;
  readonly base64: string;
}

/** A voice note kept on this device: what a chat message says of it. */
export type KeptVoice = Pick<VoiceRef, 'mediaId' | 'sha256' | 'mime' | 'sizeBytes'>;

/** A document kept on this device: what a chat message says of it, beside its name. */
export type KeptDocument = Pick<DocumentRef, 'mediaId' | 'sha256' | 'mime' | 'sizeBytes'>;

/** A clip already on the device, kept for sending, or why it is not. */
export type VideoKeeping =
  | Pick<ChatVideo, 'mediaId' | 'sha256' | 'mime' | 'sizeBytes' | 'durationMs'>
  | ChatVideoTrouble
  | 'videoNotKept';

/** A document kept, or why not: too big to send, not what its name says, or it could not be stored. */
export type DocumentKeeping = KeptDocument | 'tooLarge' | 'notKept' | 'notWhole';

export interface MediaClient {
  start(): Promise<MediaStartReport>;
  /**
   * Crash recovery only: no triggers, no pruning, no task registration. For a client built for one
   * headless background pass (a killed app woken by the OS), which `requestBackground` then drives.
   */
  startForBackgroundPass(): Promise<void>;
  /** 06 §5.2 (d): one background drain. */
  requestBackground(): void;
  /** Stop the running drain after its current item, for a background pass out of time. */
  pause(): void;
  stop(): void;
  /** 06 §2.2. `camera` is per call — the `CameraView` ref lives in the screen that owns the preview. */
  capturePhoto(identity: CaptureIdentity, camera: CameraCapturePort): Promise<CaptureOutcome>;
  /** 06 §2.3. */
  captureSignature(
    identity: CaptureIdentity,
    strokes: readonly SignatureStroke[],
    pad: PadSize,
  ): Promise<SignatureOutcome>;
  /** The same for a signature taken out of a photo of signed paper. */
  keepPaperSignature(
    identity: CaptureIdentity,
    signature: SignatureBitmap,
  ): Promise<SignatureOutcome>;
  /** A picture picked from the gallery (the store logo), through the same finalization tail. */
  importImage(identity: CaptureIdentity, picked: PickedImage): ReturnType<typeof importImage>;
  /** A recorded clip (the ownership video), kept as it is through the same finalization tail. */
  importVideo(identity: CaptureIdentity, recorded: RecordedVideo): ReturnType<typeof importVideo>;
  /** A recorded voice note (the staff chat), kept as it is through the same finalization tail. */
  importAudio(identity: CaptureIdentity, recorded: RecordedAudio): ReturnType<typeof importAudio>;
  /**
   * A voice note as the recorder hands it over (base64), kept for a chat message to name: written
   * to the capture scratch, then through `importAudio`. Null when it is not a kind of recording
   * the server takes, or it could not be kept.
   */
  keepVoice(identity: CaptureIdentity, clip: VoiceClipBytes): Promise<KeptVoice | null>;
  /**
   * A document a person chose, already copied where this device may read it, kept for a chat
   * message to name.
   */
  keepPickedDocument(identity: CaptureIdentity, picked: PickedDocument): Promise<DocumentKeeping>;
  /**
   * Keeps a clip the person already had, from a copy in the cache, which is gone afterwards. Its
   * length is read from the file where whoever handed it over does not say.
   */
  keepSavedVideo(
    identity: CaptureIdentity,
    clip: { readonly uri: string; readonly mime: VideoMime; readonly durationMs: number | null },
  ): Promise<VideoKeeping>;
  /** The same for a document handed over as bytes (base64), as the PC's window does. */
  keepDocument(identity: CaptureIdentity, file: VoiceClipBytes): Promise<DocumentKeeping>;
  /** 04 §5.1 step 5 — the command runtime's attach. Task 25 drives it from a real command. */
  attach(
    ref: Pick<MediaRef, 'mediaId' | 'sha256'>,
    operation: { readonly id: string; readonly userId: string },
  ): Promise<void>;
  /** 06 §6, at render time only. */
  loadForRender(ref: RenderableMediaRef): Promise<RenderableMedia>;
  /** 06 §6 for an attachment with NO signed hash (v1/v2 payloads): local file or nothing. */
  loadLocalForRender(mediaId: string): Promise<RenderableMedia>;
  /**
   * Whether a capture taken here is still kept (its row and file), without reading it: a draft
   * kept across a lock can outlive a capture nothing referred to (06 §7's orphan rule).
   */
  hasLocal(mediaId: string): Promise<boolean>;
  /** 06 §5.2 (b): an append attached captures to its op, so they are drainable now. */
  notifyAttached(): void;
  /**
   * A form is about to have the server read this capture: it goes up now, ahead of the queue, even
   * though no change names it yet. The readings in `bootstrap/ai-transport.ts` call it.
   */
  sendForReading(mediaId: string): Promise<void>;
  /** 06 §5.2 (e). */
  requestManual(): void;
  /** 06 §7. Exposed so a caller can force one; the client already runs it at start and after drains. */
  prune(reason: PruneReason): Promise<PruneReport | null>;
  /** The band from the last pruning pass — drives §7's storage banners. */
  storageBand(): StorageBand | null;
  /** 06 §8: every failed item, never silent. The DB stays the source of truth. */
  surfacings(): readonly MediaSurfacing[];
  /** Await the in-flight drain cycle. Deterministic tests only (T-6). */
  settle(): Promise<void>;
}

class MediaClientImpl implements MediaClient {
  private readonly loop: MediaDrainLoop<ClientDatabase>;
  private readonly triggers: MediaTriggers;
  private readonly pruning: ReturnType<typeof createPruningPass<ClientDatabase>>;
  private readonly surfaceBuffer: MediaSurfacing[] = [];
  private lease: BackgroundLease | null = null;
  private stopped = false;

  constructor(private readonly deps: MediaClientDeps) {
    const surface: MediaSurfacePort = deps.surface ?? {
      emit: (event) => {
        this.surfaceBuffer.push(event);
        if (this.surfaceBuffer.length > SURFACE_BUFFER_MAX) this.surfaceBuffer.shift();
      },
    };

    this.loop = new MediaDrainLoop<ClientDatabase>({
      db: deps.db.db,
      transport: deps.transport,
      files: deps.files,
      clock: deps.clock,
      surface,
      ...(deps.onQueueChanged === undefined ? {} : { onItemSettled: deps.onQueueChanged }),
    });

    this.pruning = createPruningPass<ClientDatabase>({
      db: deps.db.db,
      files: deps.files,
      clock: deps.clock,
      freeSpaceBytes: deps.freeSpaceBytes,
      heldOpTypes: deps.heldOpTypes,
      listRemoteCache: deps.listRemoteCache,
      evictRemoteCache: (id) => {
        deps.evictCached(id);
        return Promise.resolve();
      },
      clearRenderTemps: deps.clearRenderTemps,
    });

    this.triggers = createMediaTriggers({
      requestDrain: (reason) => this.request(reason),
      onConnectivityRegained: () => this.loop.onConnectivityRegained(),
      timer: deps.timer,
      appState: deps.appState,
      netInfo: deps.netInfo,
      onTriggerError: deps.onError,
    });
  }

  async start(): Promise<MediaStartReport> {
    const binding = this.deps.background;
    // FIRST: a headless background pass may be uploading from this same queue. The claim waits for
    // it to finish, so the recovery below cannot reset a row that pass is still sending.
    this.lease = binding === null ? null : await binding.host.claim();
    if (this.stopped) {
      this.lease?.release();
      this.lease = null;
      return { recovered: null, background: null, prune: null };
    }

    let recovered: number | null;
    try {
      recovered = await this.recover();
    } catch (error) {
      this.lease?.release();
      this.lease = null;
      throw error;
    }

    // §5.4's trigger (d). The outcome is REPORTED, never assumed — see background-task.ts's header
    // for why a resolved `registerTaskAsync` means nothing on its own. Attach first so a pass the OS
    // runs the moment registration lands already finds this client.
    this.lease?.attach(this);
    const background = binding === null ? null : await registerMediaDrainTask(binding);

    // §7: "Pruning pass runs on app start". Before the triggers, so a device that booted nearly full
    // has already freed what it can before the first upload attempt reads free space.
    const prune = await this.pruning.run('app_start');

    // Stopped while starting: `stop()` already ran, so the triggers must not start after it.
    if (!this.stopped) this.triggers.start();
    return { recovered, background, prune };
  }

  async startForBackgroundPass(): Promise<void> {
    await this.recover();
  }

  requestBackground(): void {
    this.request('background_task');
  }

  pause(): void {
    this.loop.pause();
  }

  stop(): void {
    this.stopped = true;
    this.triggers.stop();
    this.loop.stop();
    // The host waits for the item in flight before anything else drives the queue.
    this.lease?.release(this.loop.settle());
    this.lease = null;
  }

  /**
   * 03 §4's crash recovery, before any drain: an `uploading` row with no live task is a process that
   * died mid-upload, and leaving it `uploading` makes it invisible to the drain selection forever
   * (which reads `pending`/`failed`). Resume is server-authoritative afterwards, so nothing is re-sent
   * that the server already holds (06 §5.1 step 2).
   */
  private recover(): Promise<number | null> {
    return recoverInterruptedUploads(this.deps.db.db);
  }

  capturePhoto(identity: CaptureIdentity, camera: CameraCapturePort): Promise<CaptureOutcome> {
    return capturePhoto({
      db: this.deps.db.db,
      transaction: <T>(fn: () => Promise<T>) => this.deps.db.transaction(() => fn()),
      identity,
      camera,
      compressor: this.deps.compressor,
      files: this.deps.files,
      moveToDocuments: this.deps.moveToDocuments,
      location: this.deps.location,
      clock: this.deps.clock,
      newId: this.deps.newId,
      freeSpaceBytes: this.deps.freeSpaceBytes,
      onCaptured: () => this.triggers.notifyCapture(),
    });
  }

  captureSignature(
    identity: CaptureIdentity,
    strokes: readonly SignatureStroke[],
    pad: PadSize,
  ): Promise<SignatureOutcome> {
    return captureSignature(this.signatureDeps(identity), strokes, pad);
  }

  keepPaperSignature(
    identity: CaptureIdentity,
    signature: SignatureBitmap,
  ): Promise<SignatureOutcome> {
    return keepPaperSignature(this.signatureDeps(identity), signature);
  }

  private signatureDeps(identity: CaptureIdentity): SignatureCaptureDeps<ClientDatabase> {
    return {
      db: this.deps.db.db,
      transaction: <T>(fn: () => Promise<T>) => this.deps.db.transaction(() => fn()),
      identity,
      files: this.deps.files,
      writeToCache: this.deps.writeToCache,
      moveToDocuments: this.deps.moveToDocuments,
      location: this.deps.location,
      clock: this.deps.clock,
      newId: this.deps.newId,
      freeSpaceBytes: this.deps.freeSpaceBytes,
      onCaptured: () => this.triggers.notifyCapture(),
    };
  }

  importImage(identity: CaptureIdentity, picked: PickedImage): ReturnType<typeof importImage> {
    return importImage(this.importDeps(identity), picked);
  }

  importVideo(identity: CaptureIdentity, recorded: RecordedVideo): ReturnType<typeof importVideo> {
    return importVideo(this.importDeps(identity), recorded);
  }

  importAudio(identity: CaptureIdentity, recorded: RecordedAudio): ReturnType<typeof importAudio> {
    return importAudio(this.importDeps(identity), recorded);
  }

  async keepVoice(identity: CaptureIdentity, clip: VoiceClipBytes): Promise<KeptVoice | null> {
    const mime = clip.mimeType;
    if (!isAudioMime(mime)) return null;
    const uri = this.deps.writeToCache(
      base64ToBytes(clip.base64),
      this.deps.newId(),
      MEDIA_EXTENSION[mime],
    );
    const outcome = await this.importAudio(identity, { uri, mime });
    if (outcome.kind !== 'imported') return null;
    const { mediaId, sha256, sizeBytes } = outcome.ref;
    return { mediaId, sha256, mime, sizeBytes };
  }

  async keepPickedDocument(
    identity: CaptureIdentity,
    picked: PickedDocument,
  ): Promise<DocumentKeeping> {
    const outcome = await importDocument(this.importDeps(identity), picked).catch(() => null);
    if (outcome === null) return 'notKept';
    if (outcome.kind === 'refused_too_large') return 'tooLarge';
    if (outcome.kind === 'refused_content') return 'notWhole';
    if (outcome.kind !== 'imported') return 'notKept';
    const { mediaId, sha256, mime, sizeBytes } = outcome.ref;
    return { mediaId, sha256, mime, sizeBytes };
  }

  async keepSavedVideo(
    identity: CaptureIdentity,
    clip: { readonly uri: string; readonly mime: VideoMime; readonly durationMs: number | null },
  ): Promise<VideoKeeping> {
    const { files, scratch } = this.deps;
    const drop = (): Promise<void> => files.deleteFile(clip.uri).catch(() => undefined);
    try {
      const sizeBytes = await scratch.size(clip.uri);
      const durationMs =
        clip.durationMs ??
        (await clipLengthMs((from, length) => scratch.read(clip.uri, from, length), sizeBytes));
      const trouble = chatVideoTrouble({ mime: clip.mime, sizeBytes, durationMs });
      if (trouble !== null || durationMs === null) {
        await drop();
        return trouble ?? 'notVideo';
      }
      const outcome = await importVideo(this.importDeps(identity), clip);
      if (outcome.kind === 'refused_too_large') return 'videoTooLarge';
      if (outcome.kind !== 'imported') return 'videoNotKept';
      const { mediaId, sha256 } = outcome.ref;
      const most = CHAT_VIDEO_MAX_SECONDS * 1000;
      return {
        mediaId,
        sha256,
        mime: clip.mime,
        sizeBytes: outcome.ref.sizeBytes,
        durationMs: Math.min(Math.max(1, Math.round(durationMs)), most),
      };
    } catch {
      await drop();
      return 'videoNotKept';
    }
  }

  keepDocument(identity: CaptureIdentity, file: VoiceClipBytes): Promise<DocumentKeeping> {
    const mime = file.mimeType;
    if (!isDocumentMime(mime)) return Promise.resolve('notKept');
    const uri = this.deps.writeToCache(
      base64ToBytes(file.base64),
      this.deps.newId(),
      MEDIA_EXTENSION[mime],
    );
    return this.keepPickedDocument(identity, { uri, mime });
  }

  private importDeps(identity: CaptureIdentity) {
    return {
      db: this.deps.db.db,
      transaction: <T>(fn: () => Promise<T>) => this.deps.db.transaction(() => fn()),
      identity,
      files: this.deps.files,
      scratch: this.deps.scratch,
      moveToDocuments: this.deps.moveToDocuments,
      location: this.deps.location,
      clock: this.deps.clock,
      newId: this.deps.newId,
      freeSpaceBytes: this.deps.freeSpaceBytes,
      onCaptured: () => this.triggers.notifyCapture(),
    };
  }

  async attach(
    ref: Pick<MediaRef, 'mediaId' | 'sha256'>,
    operation: { readonly id: string; readonly userId: string },
  ): Promise<void> {
    await attachMediaToOperation(this.deps.db.db, ref, operation);
    // A newly attached item is drainable for the first time, so this is a capture-class event.
    this.triggers.notifyCapture();
  }

  loadForRender(ref: RenderableMediaRef): Promise<RenderableMedia> {
    return loadMediaForRender(
      {
        transport: this.deps.transport,
        crypto: this.deps.crypto,
        files: this.deps.files,
        localPathFor: async (mediaId) =>
          (await findMediaItem(this.deps.db.db, mediaId))?.localPath ?? null,
        findCached: this.deps.findCached,
        writeCached: this.deps.writeCached,
        evictCached: this.deps.evictCached,
        personRead: (mediaId) => this.deps.transport.personRead(mediaId),
        toRenderUri: this.deps.toRenderUri,
      },
      ref,
    );
  }

  loadLocalForRender(mediaId: string): Promise<RenderableMedia> {
    return loadLocalMediaOnly(
      {
        files: this.deps.files,
        localPathFor: async (id) => (await findMediaItem(this.deps.db.db, id))?.localPath ?? null,
        toRenderUri: this.deps.toRenderUri,
      },
      mediaId,
    );
  }

  async hasLocal(mediaId: string): Promise<boolean> {
    const path = (await findMediaItem(this.deps.db.db, mediaId))?.localPath ?? null;
    return path !== null && (await this.deps.files.exists(path));
  }

  notifyAttached(): void {
    this.triggers.notifyCapture();
  }

  async sendForReading(mediaId: string): Promise<void> {
    const waiting = await this.deps.db.transaction(() =>
      markReadingAsked(this.deps.db.db, mediaId, this.deps.clock.now()),
    );
    if (waiting && !this.stopped) this.request('reading');
  }

  requestManual(): void {
    this.triggers.requestManual();
  }

  prune(reason: PruneReason): Promise<PruneReport | null> {
    return this.pruning.run(reason);
  }

  storageBand(): StorageBand | null {
    return this.pruning.lastBand();
  }

  surfacings(): readonly MediaSurfacing[] {
    return this.surfaceBuffer;
  }

  settle(): Promise<void> {
    return this.loop.settle();
  }

  /**
   * Every trigger goes through here so §7's "after every successful drain pass" has ONE home.
   *
   * The drain loop never throws to its caller (drain.ts) — it speaks through `media_items` and the
   * surfacing port — so the `catch` below is for a genuinely unexpected rejection, not for control
   * flow. The pruning run is deliberately AFTER `settle()`: pruning before a pass would evaluate
   * retention against `uploadedAt` values the pass is about to write.
   */
  private request(reason: MediaDrainTrigger): void {
    this.loop.requestDrain(reason);
    void this.loop
      .settle()
      .then(() => this.pruning.run('after_drain'))
      .then(() => undefined)
      .catch(this.deps.onError);
  }
}

export function createMediaClient(deps: MediaClientDeps): MediaClient {
  return new MediaClientImpl(deps);
}
