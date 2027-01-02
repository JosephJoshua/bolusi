/**
 * THE IN-APP CAMERA ENTRY POINT (06-media-pipeline §2.1) — the production consumer `CaptureScreen`,
 * `MediaClient.capturePhoto()` and `MediaClient.storageBand()` never had (task 130).
 *
 * ── WHAT WAS MISSING, PRECISELY ─────────────────────────────────────────────────────────────────
 * Task 18 built the capture pipeline. Task 82 built `MediaClient` around it and said so plainly in
 * its own header: "nothing in a shipping USER FLOW calls `capturePhoto`". Task 96/119 built the
 * notes editor's attach button and bound it to `UNWIRED_NOTES_MEDIA.capturePhoto`, which REJECTS.
 * Task 116 built `CaptureScreen`, reachable only from the web gallery. Every piece existed and no
 * line joined them, so 06 §7's storage banners had never rendered on a device and the attach button
 * threw. Tasks 18 and 82 are both `done`, which is how this became nobody's (task 130's deliverable 3).
 *
 * This hook is the joint. It owns the small state machine between "a screen asked for a photo" and
 * "here is the `mediaRef`", and NOTHING ELSE: no compression, no hashing, no free-space rule, no
 * band thresholds. All of those already have one home (`capture.ts`, `pruning.ts`, core's `bandFor`)
 * and this file calls them rather than restating them (§2.8).
 *
 * ── WHY A HOOK RETURNING A SURFACE, AND NOT A SCREEN ────────────────────────────────────────────
 * `NotesRuntime.capturePhoto()` is a PROMISE. Opening a screen is React state. Something has to hold
 * the deferred across the mount, and that something must live above both the notes surface and the
 * capture surface — i.e. at the composition root. So the hook returns two halves: `capturePhoto`
 * (the seam `createNotes` binds) and `surface` (what the shell renders while a capture is running).
 * `App` supplies the chrome slots, because `App` is where the chrome is built.
 *
 * ── EVERY NATIVE THING IS A PORT (08 §3.2) ──────────────────────────────────────────────────────
 * `expo-camera`'s permission hook, its `CameraView`, and the still-image renderer arrive as
 * {@link CapturePlatform}. That is what makes this file — the one that cannot run without a phone —
 * run under Node in the composed test lane, which is the only place the wiring can be watched
 * working. "Typed and compiling" is not "running on the target" (CLAUDE.md §2.11), and the honest
 * ceiling is stated: what the composed test proves is that the SHELL calls the pipeline and renders
 * its answers. That a real `CameraView` hands back a real JPEG is D12/D13's, not this lane's.
 */
import { errorCodeOrUnexpected, type StorageBand } from '@bolusi/core';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import type {
  CaptureRequest,
  CapturedMedia,
  PhotoCapture,
  PhotoShot,
  PhotosCapture,
} from '@bolusi/modules/screen-kit';

import type { CameraCapturePort, CameraShot, CaptureIdentity } from '@bolusi/device/media/capture';
import type { CaptureScreenState } from './CaptureScreen.js';
import type { MediaRef } from '@bolusi/schemas';
import { usePendingCapture } from './pending-capture.js';

/** The native seams this host needs, bound at `index.ts` (the one `expo-camera` site). */
export interface CapturePlatform {
  /**
   * Ask the OS for the camera permission and report whether it is granted (06 §2.1 needs the live
   * camera; there is no gallery fallback by design — `expo-image-picker` is a banned import).
   *
   * The ADAPTER decides whether that means "read the current status" or "prompt": Android answers a
   * second request on a permanently-denied permission without showing the user anything, which is
   * why `CaptureScreen`'s denied state sends them to OS settings rather than prompting again.
   */
  ensurePermission(): Promise<boolean>;
  /**
   * The live viewfinder. `publish` receives the capture port when the native view is ready and
   * `null` when it goes away — the host stays in `warming_up` until it arrives, so the shutter can
   * never be pressed against a camera that is not there.
   */
  renderPreview(
    publish: (camera: CameraCapturePort | null) => void,
    facing?: 'back' | 'front',
    /** The camera asked for cannot open here (no front camera): the screen says so. */
    unavailable?: () => void,
  ): ReactNode;
  /**
   * A captured still: whole for the `review` state, or filling a small square of the strip.
   * `expo-image` on a device (design-system §7).
   */
  renderStill(uri: string, fit: 'contain' | 'cover'): ReactNode;
  /** Lets go of a shot that is kept and no longer shown, where the platform holds it in memory. */
  discardStill?(uri: string): void;
}

/** What the shell renders while a capture is in flight. `null` ⇒ no capture is running. */
export interface CaptureSurface {
  /** The caller's already-localized title for this shot ("Foto depan"), or null for the default. */
  readonly title: string | null;
  readonly state: CaptureScreenState;
  readonly preview: ReactNode;
  readonly onShutter: () => void;
  readonly onRetake: () => void;
  readonly onUsePhoto: () => void;
  readonly onRetry: () => void;
  /** For a photo of oneself only: the other camera, when the front one is broken or missing. */
  readonly onSwitchCamera?: (() => void) | undefined;
  readonly onBack: () => void;
  /** Several photos in a row: each shot, with its picture once taken, and the one being taken. */
  readonly series?:
    | {
        readonly shots: readonly (PhotoShot & { readonly still: ReactNode | null })[];
        readonly at: number;
        /** Goes to that one, also to take it again. */
        readonly onPick: (at: number) => void;
      }
    | undefined;
}

/** Photos being taken in a row; the camera stays open from one to the next. */
interface Series {
  readonly shots: readonly PhotoShot[];
  readonly at: number;
  /** The pictures taken so far, by the shot's key. */
  readonly stills: ReadonlyMap<string, string>;
  readonly taken: Parameters<PhotosCapture>[1];
}

/** The device is too full to keep the photo (06 §7). */
class NoRoomError extends Error {}

export interface CaptureHost {
  /**
   * The `NotesRuntime['capturePhoto']` seam. Resolves the captured `mediaRef`, or `null` when the
   * user backed out — `null` is the port's CANCEL value and is never used for a failure, which is the
   * distinction `UNWIRED_NOTES_MEDIA` exists to protect (a stub resolving `null` would make the
   * attach button silently report success).
   */
  readonly capturePhoto: PhotoCapture;
  /** Several photos in a row, each kept in the background while the next is taken. */
  readonly capturePhotos: PhotosCapture;
  readonly surface: CaptureSurface | null;
}

/** What this host asks of the device's media (`MediaClient`; the core, in a browser). */
export interface CaptureMedia {
  storageBand(): StorageBand | null;
  capturePhoto(
    identity: CaptureIdentity,
    camera: CameraCapturePort,
  ): Promise<
    { readonly kind: 'captured'; readonly ref: MediaRef } | { readonly kind: 'refused_low_storage' }
  >;
}

/** A kept photo or clip as a uri to show, or why there is none. */
export type Rendered =
  | { readonly kind: 'local' | 'cached'; readonly uri: string }
  | { readonly kind: 'unavailable' | 'mismatch' };

export interface CaptureHostDeps {
  /** `null` on a device with no media pipeline (never enrolled) — then `capturePhoto` rejects. */
  readonly media: CaptureMedia | null;
  /** `null` under Node / a build with no camera binding — then `capturePhoto` rejects. */
  readonly platform: CapturePlatform | null;
  /**
   * Whose photo this is (06 §4: frozen at capture). Read at the moment of the SHUTTER through a ref,
   * never captured when the host was built: this device is PIN-switched all day (PRD-011 §2), and a
   * stale identity would stamp the first user of the morning onto every photo the shop takes — into
   * a signed, immutable `mediaRef` with no UPDATE path.
   */
  readonly identity: CaptureIdentity | null;
}

export function useCaptureHost(deps: CaptureHostDeps): CaptureHost {
  const [state, setState] = useState<CaptureScreenState | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [facing, setFacing] = useState<'back' | 'front'>('back');
  /** The shot asked for the front camera ("Absen"), so the other one is offered beside it. */
  const [ofSelf, setOfSelf] = useState(false);
  /** The shot under review, with the keeping "Gunakan foto ini" waits for. */
  const reviewRef = useRef<{
    readonly uri: string;
    readonly kept: Promise<CapturedMedia>;
  } | null>(null);
  const [series, setSeries] = useState<Series | null>(null);
  const seriesRef = useRef<Series | null>(null);
  const keeping = useRef<Promise<unknown>>(Promise.resolve());
  /** Which capture is open: a shot that comes back after its own was closed belongs to no other. */
  const turn = useRef(0);
  /** Pictures that are kept (or will not be), each let go of once it is no longer shown either. */
  const finished = useRef(new Set<string>());
  const platformRef = useRef(deps.platform);
  platformRef.current = deps.platform;
  const letGo = useCallback((): void => {
    const stills = [...(seriesRef.current?.stills.values() ?? [])];
    for (const uri of finished.current) {
      if (reviewRef.current?.uri === uri || stills.includes(uri)) continue;
      finished.current.delete(uri);
      platformRef.current?.discardStill?.(uri);
    }
  }, []);
  const cameraRef = useRef<CameraCapturePort | null>(null);
  /** The preview reported that no camera opens; cleared when a capture opens again. */
  const noCameraRef = useRef(false);
  const mediaRef = useRef<CaptureMedia | null>(deps.media);
  mediaRef.current = deps.media;

  /**
   * The deferred and its per-user guard (`pending-capture.ts`). The identity is read at the
   * SHUTTER, never when the host was built: this device is PIN-switched all day (PRD-011 §2), and a
   * stale identity would stamp the first user of the morning onto every photo, into a signed,
   * immutable `mediaRef`. A capture left open across an idle lock into a DIFFERENT user's session
   * is cancelled, and its viewfinder never renders for the incoming user.
   */
  const pending = usePendingCapture(deps.identity, () => {
    setState(null);
    setTitle(null);
    reviewRef.current = null;
    seriesRef.current = null;
    setSeries(null);
    letGo();
  });
  const { open, settle, isOpen, identity: actingIdentity, stranded } = pending;

  /**
   * Enter (or re-enter) the pre-shutter states: permission, then 06 §7's band.
   *
   * THE BAND IS READ HERE AND NOWHERE ELSE. `storageBand()` returns the last pruning pass's verdict,
   * which can be up to an hour stale while free space is `normal` and is refreshed promptly below
   * it. `null` (no pass yet) reads as `normal`. Neither can under-protect the user: the REFUSAL is
   * re-derived from free space at the shutter (`capture.ts`), whatever this banner says.
   */
  const enterReady = useCallback(async (): Promise<void> => {
    const platform = deps.platform;
    if (platform === null) return;
    setState({ kind: 'permission_pending' });
    const granted = await platform.ensurePermission();
    if (!isOpen()) return; // Cancelled while the OS dialog was up.
    if (!granted) {
      setState({ kind: 'permission_denied' });
      return;
    }
    const band: StorageBand = mediaRef.current?.storageBand() ?? 'normal';
    if (band === 'capture_refused') {
      // §7: a refusal is a whole screen with an explicit dialog, never a banner over a live
      // viewfinder that implies a shutter which does nothing (CaptureScreen's `storageBanner`).
      setState({ kind: 'refused_low_storage' });
      return;
    }
    setState(
      noCameraRef.current
        ? { kind: 'failed', code: 'CAMERA_UNAVAILABLE' }
        : cameraRef.current === null
          ? { kind: 'warming_up' }
          : { kind: 'ready', band },
    );
  }, [deps.platform, isOpen]);

  const capturePhoto = useCallback(
    (request?: CaptureRequest): Promise<CapturedMedia | null> => {
      if (deps.media === null || deps.platform === null || actingIdentity() === null) {
        // Reject, never resolve `null`: a device with no media pipeline cannot take evidence
        // photos, and a button that quietly behaved like a cancel would be a working-looking lie.
        return Promise.reject(new Error('in-app capture is not available on this device'));
      }
      if (isOpen()) return open(); // Rejects: one capture at a time.
      const opened = open();
      turn.current += 1;
      setTitle(request?.title ?? null);
      setFacing(request?.facing ?? 'back');
      setOfSelf(request?.facing === 'front');
      noCameraRef.current = false;
      void enterReady();
      return opened;
    },
    [deps.media, deps.platform, enterReady, open, isOpen, actingIdentity],
  );

  const showSeries = useCallback((next: Series | null): void => {
    seriesRef.current = next;
    setSeries(next);
  }, []);

  const capturePhotos = useCallback<PhotosCapture>(
    async (shots, taken) => {
      if (shots.length === 0) return;
      // One capture at a time: with one open already, this is refused as `capturePhoto` refuses it.
      const busy = isOpen();
      const closed = capturePhoto();
      if (!busy && isOpen()) showSeries({ shots, at: 0, stills: new Map(), taken });
      await closed;
    },
    [capturePhoto, isOpen, showSeries],
  );

  /**
   * The published camera port. Publishing PROMOTES `warming_up` → `ready`, which is what makes
   * "the shutter cannot be pressed against a camera that is not there" structural rather than a
   * null-check at the shutter: `bottomAction` only renders the button for `ready`/`capturing`.
   */
  const publishCamera = useCallback((camera: CameraCapturePort | null): void => {
    cameraRef.current = camera;
    setState((current) => {
      if (current === null) return current;
      if (camera === null && current.kind === 'ready') return { kind: 'warming_up' };
      if (camera !== null && current.kind === 'warming_up') {
        return { kind: 'ready', band: mediaRef.current?.storageBand() ?? 'normal' };
      }
      return current;
    });
  }, []);

  /** No camera opens (none faces that way): an error to close, never a spinner without end. */
  const cameraUnavailable = useCallback((): void => {
    cameraRef.current = null;
    noCameraRef.current = true;
    setState((current) =>
      current === null ||
      current.kind === 'permission_pending' ||
      current.kind === 'permission_denied'
        ? current
        : { kind: 'failed', code: 'CAMERA_UNAVAILABLE' },
    );
  }, []);

  /**
   * Keeps a shot (compress, hash, seal, queue), one after another: two at once would only fight for
   * a small phone's memory. The picture itself is let go of once it is kept and no longer shown.
   */
  const keep = useCallback(
    (media: CaptureMedia, identity: CaptureIdentity, shot: CameraShot): Promise<CapturedMedia> => {
      const kept = keeping.current.then(async () => {
        const outcome = await media.capturePhoto(identity, {
          takePicture: () => Promise.resolve(shot),
        });
        if (outcome.kind === 'refused_low_storage') throw new NoRoomError();
        return { mediaRef: outcome.ref };
      });
      keeping.current = kept
        .catch(() => undefined)
        .then(() => {
          finished.current.add(shot.uri);
          letGo();
        });
      return kept;
    },
    [letGo],
  );

  /** What went wrong with the open capture, as its screen says it. */
  const fail = useCallback((error: unknown): void => {
    setState(
      error instanceof NoRoomError
        ? { kind: 'refused_low_storage' }
        : { kind: 'failed', code: errorCodeOrUnexpected(error) },
    );
  }, []);

  /** A shot of a series: handed over while it is kept, and on to the next one missing. */
  const tookOne = useCallback(
    (now: Series, key: string, uri: string, kept: Promise<CapturedMedia>): void => {
      const here = now.shots.findIndex((shot) => shot.key === key);
      const stills = new Map(now.stills).set(key, uri);
      const around = [...now.shots.slice(here + 1), ...now.shots.slice(0, here)];
      const next = around.find((shot) => !stills.has(shot.key));
      now.taken(key, kept, 'here');
      kept.catch((error: unknown) => {
        const open = seriesRef.current;
        // Closed already, or taken again since: the screen that asked says it.
        if (open?.taken !== now.taken || open.stills.get(key) !== uri) return;
        const left = new Map(open.stills);
        left.delete(key);
        showSeries({ ...open, stills: left, at: open.shots.findIndex((shot) => shot.key === key) });
        fail(error);
      });
      if (next === undefined) {
        settle(null);
        return;
      }
      showSeries({ ...now, stills, at: now.shots.indexOf(next) });
      setState({ kind: 'ready', band: mediaRef.current?.storageBand() ?? 'normal' });
    },
    [fail, settle, showSeries],
  );

  const onShutter = useCallback((): void => {
    const media = mediaRef.current;
    const identity = actingIdentity();
    const camera = cameraRef.current;
    if (media === null || identity === null || camera === null) return;
    setState({ kind: 'capturing' });
    const mine = turn.current;
    const asked = seriesRef.current;
    /** The angle it is taken for, whatever is next by the time the picture is there. */
    const key = asked?.shots[asked.at]?.key;
    const closed = (): boolean => !isOpen() || turn.current !== mine;
    void camera
      .takePicture()
      .then((shot) => {
        if (closed()) {
          // Backed out as the picture was taken.
          platformRef.current?.discardStill?.(shot.uri);
          return;
        }
        const kept = keep(media, identity, shot);
        const now = seriesRef.current;
        if (now !== null && key !== undefined) {
          tookOne(now, key, shot.uri, kept);
          return;
        }
        // The picture as it was taken, at once; it is kept while the person looks at it.
        reviewRef.current = { uri: shot.uri, kept };
        setState({ kind: 'review', previewUri: shot.uri });
        kept.catch((error: unknown) => {
          if (reviewRef.current?.kept !== kept || !isOpen()) return;
          reviewRef.current = null;
          fail(error);
        });
      })
      .catch((error: unknown) => {
        if (!closed()) fail(error);
      });
  }, [actingIdentity, isOpen, keep, tookOne, fail]);

  const surface = useMemo<CaptureSurface | null>(() => {
    // `stranded` wins over `state`: a capture open in a foreign session renders NOTHING, so the
    // incoming user never sees the outgoing user's viewfinder even for one frame.
    if (state === null || deps.platform === null || stranded) return null;
    const platform = deps.platform;
    return {
      title: series?.shots[series.at]?.title ?? title,
      state,
      preview:
        state.kind === 'review'
          ? platform.renderStill(state.previewUri, 'contain')
          : platform.renderPreview(publishCamera, facing, cameraUnavailable),
      onShutter,
      onRetake: () => {
        // Back to the viewfinder. The discarded capture's row + file stay until the pruning pass's
        // 24 h orphan rule collects them (06 §4/§7) — `pruning.ts` is the one deletion path.
        reviewRef.current = null;
        letGo();
        void enterReady();
      },
      onUsePhoto: () => {
        const review = reviewRef.current;
        if (review === null || state.kind !== 'review') return;
        setState({ ...state, saving: true });
        review.kept.then(
          (media) => {
            if (reviewRef.current === review) settle(media);
          },
          // Said as soon as it failed, also before this press.
          () => undefined,
        );
      },
      onRetry: () => {
        noCameraRef.current = false;
        void enterReady();
      },
      onSwitchCamera: ofSelf
        ? () => {
            // `enterReady` takes the viewfinder down first, so the other camera starts fresh.
            noCameraRef.current = false;
            cameraRef.current = null;
            setFacing((current) => (current === 'front' ? 'back' : 'front'));
            void enterReady();
          }
        : undefined,
      onBack: () => settle(null),
      series:
        series === null
          ? undefined
          : {
              at: series.at,
              shots: series.shots.map((shot) => {
                const uri = series.stills.get(shot.key);
                return {
                  ...shot,
                  still: uri === undefined ? null : platform.renderStill(uri, 'cover'),
                };
              }),
              onPick: (at) => showSeries({ ...series, at }),
            },
    };
  }, [
    state,
    title,
    facing,
    ofSelf,
    deps.platform,
    stranded,
    publishCamera,
    cameraUnavailable,
    onShutter,
    enterReady,
    settle,
    letGo,
    series,
    showSeries,
  ]);

  return { capturePhoto, capturePhotos, surface };
}
