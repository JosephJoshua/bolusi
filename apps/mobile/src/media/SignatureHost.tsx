// The in-app signature pad entry point (06 §2.3): the production caller of
// `MediaClient.captureSignature`. Like `CaptureHost` it holds the deferred a screen awaits and
// hands the shell a surface to render while the customer signs.
import type {
  CaptureRequest,
  CapturedSignature,
  PhotoCapture,
  SignatureCapture,
} from '@bolusi/modules/screen-kit';
import { errorCodeOrUnexpected } from '@bolusi/core';
import { t } from '@bolusi/i18n';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import type { CaptureIdentity } from '@bolusi/device/media/capture';
import { PaperSignature } from '@bolusi/device/media/paper-signature';
import type { RenderableMediaRef } from '@bolusi/device/media/remote-cache';
import type { MediaRef } from '@bolusi/schemas';
import type { CapturePlatform, Rendered } from './CaptureHost.js';
import { usePendingCapture } from './pending-capture.js';
import type { SignaturePadState } from './SignaturePadScreen.js';
import type { SignaturePaperState } from './SignaturePaperScreen.js';
import type {
  PadSize,
  SignatureBitmap,
  SignaturePoint,
  SignatureStroke,
} from '@bolusi/device/media/signature-png';

/** What the shell renders while a signature is being taken. `null` ⇒ none is. */
export interface SignatureSurface {
  readonly title: string;
  readonly state: SignaturePadState;
  readonly strokes: readonly SignatureStroke[];
  readonly onStrokeStart: (point: SignaturePoint) => void;
  readonly onStrokeMove: (point: SignaturePoint) => void;
  readonly onStrokeEnd: () => void;
  readonly onClear: () => void;
  readonly onSave: () => void;
  readonly onRetry: () => void;
  readonly onBack: () => void;
  readonly onPadLayout: (pad: PadSize) => void;
  readonly onPaper?: (() => void) | undefined;
  /** The photo of signed paper a signature is being taken from, in place of the pad. */
  readonly paper: {
    readonly state: SignaturePaperState;
    readonly renderPicture: (uri: string) => ReactNode;
    readonly onRetake: () => void;
    readonly onSave: () => void;
    readonly onBack: () => void;
  } | null;
}

/** What keeping a signature gave. */
type SignatureKept =
  | { readonly kind: 'captured'; readonly ref: MediaRef }
  | { readonly kind: 'refused_low_storage' }
  | { readonly kind: 'refused_empty' };

export interface SignatureHost {
  /** Resolves the signed PNG's `mediaRef`, or `null` when the user backed out. */
  readonly captureSignature: SignatureCapture;
  readonly surface: SignatureSurface | null;
}

/** What this host asks of the device's media (`MediaClient`; the core, in a browser). */
export interface SignatureMedia {
  captureSignature(
    identity: CaptureIdentity,
    strokes: readonly SignatureStroke[],
    pad: PadSize,
  ): Promise<SignatureKept>;
  keepPaperSignature(identity: CaptureIdentity, signature: SignatureBitmap): Promise<SignatureKept>;
  /** The photo of the paper, just kept, as a uri to read the signature from. */
  loadForRender(ref: RenderableMediaRef): Promise<Rendered>;
}

export interface SignatureHostDeps {
  /** `null` on a device with no media pipeline; then `captureSignature` rejects. */
  readonly media: SignatureMedia | null;
  readonly identity: CaptureIdentity | null;
  /** The camera a signature on paper is photographed with; without one it is only drawn. */
  readonly platform: CapturePlatform | null;
  readonly takePhoto: PhotoCapture;
}

export function useSignatureHost(deps: SignatureHostDeps): SignatureHost {
  const [title, setTitle] = useState<string | null>(null);
  const [state, setState] = useState<SignaturePadState>({ kind: 'ready' });
  const [strokes, setStrokes] = useState<readonly SignatureStroke[]>([]);
  const padRef = useRef<PadSize | null>(null);
  const mediaRef = useRef<SignatureMedia | null>(deps.media);
  mediaRef.current = deps.media;

  const [paper, setPaper] = useState<{
    readonly photo: MediaRef | null;
    readonly state: SignaturePaperState;
  } | null>(null);
  const { platform, takePhoto } = deps;
  /**
   * The step the screen is at. Work begun in an earlier one (a save left with Back, a photo of the
   * capture before) ends without touching this one: its signature belongs to nobody any more.
   */
  const step = useRef(0);
  const source = paper !== null && 'paper' in paper.state ? paper.state.paper : null;
  useEffect(() => () => source?.photo.close?.(), [source]);

  const pending = usePendingCapture<CapturedSignature>(deps.identity, () => {
    step.current += 1;
    setTitle(null);
    setPaper(null);
    setState({ kind: 'ready' });
    setStrokes([]);
  });
  const { open, settle, isOpen, identity: actingIdentity, stranded } = pending;

  const captureSignature = useCallback(
    (request: CaptureRequest): Promise<CapturedSignature | null> => {
      if (deps.media === null || actingIdentity() === null) {
        return Promise.reject(new Error('signature capture is not available on this device'));
      }
      if (isOpen()) return open(); // Rejects: one capture at a time.
      const opened = open();
      setTitle(request.title);
      return opened;
    },
    [deps.media, actingIdentity, isOpen, open],
  );

  const onSave = useCallback((): void => {
    const media = mediaRef.current;
    const identity = actingIdentity();
    const pad = padRef.current;
    if (media === null || identity === null || pad === null) return;
    const at = (step.current += 1);
    const here = (): boolean => isOpen() && step.current === at;
    setState({ kind: 'saving' });
    void media
      .captureSignature(identity, strokes, pad)
      .then((outcome) => {
        if (!here()) return;
        if (outcome.kind === 'captured') settle({ mediaRef: outcome.ref, paper: null });
        else if (outcome.kind === 'refused_low_storage') setState({ kind: 'refused_low_storage' });
        // An empty pad cannot be saved (the button is disabled); if it gets here, let them sign.
        else setState({ kind: 'ready' });
      })
      .catch((error: unknown) => {
        if (here()) setState({ kind: 'failed', code: errorCodeOrUnexpected(error) });
      });
  }, [actingIdentity, isOpen, settle, strokes]);

  const photographPaper = useCallback((): void => {
    if (platform === null) return;
    const at = (step.current += 1);
    const here = (): boolean => isOpen() && step.current === at;
    void takePhoto({ title: t('core.signature.paperTitle'), unreviewed: true })
      .then(async (taken) => {
        // Backed out of the camera: what was on screen before it stays.
        if (taken === null || !here()) return;
        const photo = taken.mediaRef;
        setPaper({ photo, state: { kind: 'opening' } });
        const kept = await mediaRef.current?.loadForRender(photo);
        const opened =
          kept === undefined || !('uri' in kept) ? null : await platform.openStill(kept.uri);
        if (!here()) {
          opened?.close?.();
          return;
        }
        setPaper({
          photo,
          state:
            opened === null
              ? { kind: 'failed' }
              : { kind: 'open', paper: new PaperSignature(opened) },
        });
      })
      .catch(() => {
        if (here()) setPaper({ photo: null, state: { kind: 'failed' } });
      });
  }, [isOpen, platform, takePhoto]);

  const savePaper = useCallback((): void => {
    const media = mediaRef.current;
    const identity = actingIdentity();
    if (media === null || identity === null || paper === null || paper.photo === null) return;
    if (paper.state.kind !== 'open') return;
    const { photo } = paper;
    const source = paper.state.paper;
    const at = (step.current += 1);
    const here = (): boolean => isOpen() && step.current === at;
    const { signature, reading } = source.snapshot();
    if (signature === null || reading) return;
    setPaper({ photo, state: { kind: 'saving', paper: source } });
    void media
      .keepPaperSignature(identity, signature)
      .then((outcome) => {
        if (!here()) return;
        if (outcome.kind === 'captured') settle({ mediaRef: outcome.ref, paper: photo });
        else if (outcome.kind === 'refused_low_storage') setPaper({ photo, state: outcome });
        else setPaper({ photo, state: { kind: 'open', paper: source } });
      })
      .catch(() => {
        if (here()) setPaper({ photo, state: { kind: 'not_saved' } });
      });
  }, [actingIdentity, isOpen, paper, settle]);

  const surface = useMemo<SignatureSurface | null>(() => {
    if (title === null || stranded) return null;
    return {
      title,
      state,
      strokes,
      onStrokeStart: (point) => setStrokes((current) => [...current, [point]]),
      onStrokeMove: (point) =>
        setStrokes((current) => {
          const last = current[current.length - 1];
          return last === undefined ? current : [...current.slice(0, -1), [...last, point]];
        }),
      onStrokeEnd: () => undefined,
      onClear: () => setStrokes([]),
      onSave,
      onRetry: () => setState({ kind: 'ready' }),
      onBack: () => settle(null),
      onPadLayout: (pad) => {
        padRef.current = pad;
      },
      onPaper: platform === null ? undefined : photographPaper,
      paper:
        paper === null || platform === null
          ? null
          : {
              state: paper.state,
              renderPicture: platform.renderStill,
              onRetake: photographPaper,
              onSave: savePaper,
              // Back to the pad: they may sign on the screen after all.
              onBack: () => {
                step.current += 1;
                setPaper(null);
              },
            },
    };
  }, [
    title,
    stranded,
    state,
    strokes,
    onSave,
    settle,
    platform,
    photographPaper,
    paper,
    savePaper,
  ]);

  return { captureSignature, surface };
}
