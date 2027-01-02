// The counter PC's webcam dialog, signature pad and video recorder and player, mounted once in the
// app. `capture` answers the screens' photo, signature and video asks like the phone's camera, pad
// and recorder do: a JPEG from the webcam, the drawn strokes, or the recorded clip, and null when
// the person backs out. A PC without a webcam, or without a touch screen for signing, hands the
// step to a paired store phone instead (`phone-handoff.tsx`), which answers the same way; one scan
// covers every step after it. Without a webcam a photo may also come from a file, except one of the
// person themselves (Absen), which must be taken now. A customer may also sign on paper: the paper is
// photographed by any of these ways, and the signature taken from it is checked here. Storing and signing what was taken is the
// runtime's job.
import { PaperSignature } from '@bolusi/device/media/paper-signature';
import type { SignatureBitmap } from '@bolusi/device/media/signature-png';
import { t } from '@bolusi/i18n';
import {
  Button,
  CameraDialog,
  SignatureDialog,
  VideoPlayerDialog,
  VideoRecorderDialog,
  type RecordedClip,
  type VideoPlayerSource,
} from '@bolusi/ui-web';
import { VIDEO_MAX_SIZE_BYTES } from '@bolusi/schemas';
import { Camera, FileImage, Smartphone } from 'lucide-react';
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';

import { PaperDialog } from './paper-dialog.js';
import { openPaperPicture } from './paper-picture.js';
import {
  base64Of,
  compressPhoto,
  pickPhotoFile,
  type CompressedPhoto,
  type PcCapture,
  type PcPhoto,
  type PcSignature,
  type PcVideo,
  type PcVideoRequest,
  type PcVideoSource,
} from './capture.js';
import {
  PhoneHandoffDialog,
  PhoneLinkStore,
  type HandoffBridge,
  type HandoffResult,
} from './phone-handoff.js';

/** A photo of signed paper, with the signature in it once the photo is open. */
interface PaperStep {
  readonly photo: CompressedPhoto | null;
  readonly source: PaperSignature | 'failed' | null;
}

/** What a capture asks for, with the step that stores what was taken and ends it. */
type Asked = (
  | {
      readonly kind: 'photo';
      /** Of the person themselves, now: from a camera, never a saved picture. */
      readonly live: boolean;
      /** What to do instead where there is no camera to take it with. */
      readonly otherwise: string | undefined;
      readonly store: (photo: PcPhoto) => Promise<() => void>;
    }
  | {
      readonly kind: 'signature';
      /** A signature on paper: null while it is photographed, then the photo it is taken from. */
      readonly paper?: PaperStep | null | undefined;
      readonly store: (signature: PcSignature) => Promise<() => void>;
    }
  | {
      readonly kind: 'video';
      readonly request: PcVideoRequest;
      readonly store: (video: PcVideo) => Promise<() => void>;
    }
) & { readonly title: string };

type Pending = Asked & {
  readonly backOut: () => void;
  readonly fail: (error: unknown) => void;
  /** This PC's webcam or pad, or the paired phone. */
  readonly via: 'pc' | 'phone';
  /** The person chose the phone themselves, so a phone out of reach is told, not worked around. */
  readonly chosePhone?: boolean;
};

type PendingSignature = Pending & { readonly kind: 'signature' };

export interface CaptureDialogs {
  readonly capture: PcCapture;
  /** Mount once, inside the app, to show the dialogs. */
  readonly Host: () => React.JSX.Element;
  /** Since when a photo, signature or video has been waited for; null when none is. */
  readonly waitingSince: () => number | null;
  /** Backs out of whatever is open (the screen locked): nothing floats over the lock. */
  readonly cancel: () => void;
}

/** The step the person is at is a photo: one that was asked for, or one of signed paper. */
const photographing = (current: Pending | null): boolean =>
  current?.kind === 'photo' || (current?.kind === 'signature' && current.paper === null);
const takenTitle = (current: Pending | null): string =>
  current?.kind === 'signature' && photographing(current)
    ? t('core.signature.paperTitle')
    : (current?.title ?? '');

/** The photo as it is kept, opened to take the signature from. */
async function openPaper(taken: PcPhoto): Promise<PaperStep> {
  const photo = await compressPhoto(taken);
  const picture = await openPaperPicture(`data:${photo.mime};base64,${base64Of(photo.bytes)}`);
  return { photo, source: new PaperSignature(picture) };
}
const checkingPaper = (current: Pending | null): PaperStep | null =>
  current?.kind === 'signature' ? (current.paper ?? null) : null;

/** Whether Windows lists a webcam; false when it cannot be asked. */
export async function hasWebcam(): Promise<boolean> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.some((device) => device.kind === 'videoinput');
  } catch {
    return false;
  }
}

/** A finger or pen to sign with; a mouse alone makes a poor signature. */
export const hasTouch = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia('(any-pointer: coarse)').matches;

/**
 * `handoff` is the phone handoff, where there is a core to pair through. `filesAlways`: the web app,
 * used away from the store, offers a saved picture beside the webcam, not only when it has none.
 */
export function createCaptureDialogs(
  handoff?: HandoffBridge,
  { filesAlways = false }: { readonly filesAlways?: boolean } = {},
): CaptureDialogs {
  const phone = handoff === undefined ? null : new PhoneLinkStore(handoff);
  const phoneAvailable = handoff?.available().catch(() => false) ?? Promise.resolve(false);
  /** Offer the phone only once there is a server to pair through. */
  let offerPhone = false;
  let pending: Pending | null = null;
  let pendingSince: number | null = null;
  const listeners = new Set<() => void>();
  const emit = (): void => {
    for (const listener of listeners) listener();
  };
  void phoneAvailable.then((available) => {
    offerPhone = available;
    emit();
  });
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  /** Closes the open capture's dialog, and ends the capture with `done`. */
  const settle = (done: () => void): void => {
    pending = null;
    pendingSince = null;
    phone?.withdraw();
    done();
    emit();
  };
  const close = (): void => {
    if (pending !== null) settle(pending.backOut);
  };
  /**
   * Stores what `current` took, its dialog still open, then closes it: a page freed earlier would
   * take presses (the save, the signature after the photo) that the form is not ready for.
   */
  const keep = async (current: Pending, store: () => Promise<() => void>): Promise<void> => {
    let done: () => void;
    try {
      done = await store();
    } catch (error) {
      done = () => current.fail(error);
    }
    if (pending === current) settle(done);
  };

  /** Closes the open dialog: one about signed paper goes back to signing on the pad. */
  const closeStep = (): void => {
    if (pending?.kind === 'signature' && pending.paper !== undefined) signatureStep(undefined);
    else close();
  };

  /** The clip being watched: one at a time, closed by the person. */
  let playing: {
    readonly title: string;
    readonly source: VideoPlayerSource;
    readonly load: () => Promise<PcVideoSource>;
    readonly done: () => void;
  } | null = null;
  const loadPlaying = (current: NonNullable<typeof playing>): void => {
    playing = { ...current, source: { kind: 'loading' } };
    emit();
    const asked = playing;
    void current.load().then(
      (source) => {
        if (playing !== asked) {
          // Closed or replaced while it loaded: the clip's url goes with it.
          if (source.kind === 'ready') URL.revokeObjectURL(source.url);
          return;
        }
        playing = { ...asked, source };
        emit();
      },
      () => {
        if (playing !== asked) return;
        playing = { ...asked, source: { kind: 'failed' } };
        emit();
      },
    );
  };
  const closePlayer = (): void => {
    const current = playing;
    if (current === null) return;
    playing = null;
    if (current.source.kind === 'ready') URL.revokeObjectURL(current.source.url);
    current.done();
    emit();
  };

  /** Hands the open capture to the phone; what it sends ends the capture. */
  const onPhone = (current: Pending): void => {
    if (phone === null) return;
    const ask =
      current.kind === 'video'
        ? {
            kind: current.kind,
            title: current.title,
            hint: current.request.hint,
            maxMs: current.request.maxMs,
          }
        : photographing(current)
          ? { kind: 'photo' as const, title: takenTitle(current) }
          : { kind: current.kind, title: current.title };
    void phone.take(ask).then((result: HandoffResult | null) => {
      if (pending !== current || result === null) return;
      if (result.kind === 'signature' && current.kind === 'signature')
        void keep(current, () => current.store(result.signature));
      else if (result.kind === 'photo')
        void tookPhoto(current, { bytes: result.bytes, mime: 'image/jpeg' }).catch(() => undefined);
      else if (result.kind === 'video' && current.kind === 'video')
        void keep(current, () =>
          current.store({ bytes: result.bytes, mime: result.mime, durationMs: null }),
        );
    });
  };

  const start = (next: Pending): void => {
    // One capture at a time: a second ask while one is open cancels the first.
    close();
    pending = next;
    pendingSince = Date.now();
    emit();
    if (next.via === 'phone') onPhone(next);
  };
  const switchTo = (via: Pending['via']): void => {
    if (pending === null || pending.via === via) return;
    phone?.withdraw();
    pending = { ...pending, via, chosePhone: via === 'phone' };
    emit();
    if (via === 'phone') onPhone(pending);
  };

  /** Opens the check of the photo of signed paper. */
  const checkPaper = (current: PendingSignature, paper: PaperStep): PendingSignature => {
    const next: PendingSignature = { ...current, paper, via: 'pc', chosePhone: false };
    pending = next;
    emit();
    return next;
  };
  /** To photographing signed paper, or back to signing on the pad, by the way that suits it. */
  const signatureStep = (paper: null | undefined): void => {
    const current = pending;
    if (current?.kind !== 'signature') return;
    void startVia(paper === null ? 'photo' : 'signature').then((via) => {
      if (pending !== current) return;
      phone?.withdraw();
      const next: Pending = { ...current, paper, via, chosePhone: false };
      pending = next;
      emit();
      if (via === 'phone') onPhone(next);
    });
  };
  /** A photo was taken: it ends a photo step, and opens the check of a signature on paper. */
  const tookPhoto = async (current: Pending, photo: PcPhoto): Promise<void> => {
    if (current.kind === 'photo') return keep(current, () => current.store(photo));
    if (current.kind !== 'signature' || pending !== current) return;
    const opening = checkPaper(current, { photo: null, source: null });
    const opened = await openPaper(photo).catch(() => ({ photo: null, source: 'failed' as const }));
    if (pending === opening) checkPaper(opening, opened);
  };
  const keepPaper = async (signature: SignatureBitmap): Promise<void> => {
    const current = pending;
    const photo = checkingPaper(current)?.photo ?? null;
    if (current?.kind !== 'signature' || photo === null) return;
    await keep(current, () => current.store({ paper: photo, signature }));
  };

  /** Straight to the phone when it is already paired, or when this PC cannot do the step. */
  /** Whether the last photo or video step found a webcam here to go back to from the phone. */
  let webcam = true;
  const startVia = async (kind: Pending['kind']): Promise<Pending['via']> => {
    if (phone === null || !(await phoneAvailable)) return 'pc';
    if (kind !== 'signature') webcam = await hasWebcam();
    if (phone.paired) return 'phone';
    return (kind === 'signature' ? hasTouch() : webcam) ? 'pc' : 'phone';
  };

  /** Opens one capture; `asked` gets what turns a stored result into the capture's end. */
  const ask = async <T,>(asked: (stored: (value: T) => () => void) => Asked): Promise<T | null> => {
    let ends: { resolve: (value: T | null) => void; reject: (error: unknown) => void };
    const result = new Promise<T | null>((resolve, reject) => {
      ends = { resolve, reject };
    });
    const next = asked((value) => () => ends.resolve(value));
    const via = await startVia(next.kind);
    start({
      ...next,
      via,
      backOut: () => ends.resolve(null),
      fail: (error) => ends.reject(error),
    });
    return result;
  };

  const keepPhoto = async (blob: Blob): Promise<void> => {
    if (pending === null) return;
    const current = pending;
    await tookPhoto(current, {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      mime: 'image/jpeg',
    });
  };
  const keepPicture = (photo: PcPhoto | null): void => {
    if (pending !== null && photo !== null) void tookPhoto(pending, photo).catch(() => undefined);
  };
  const keepVideo = async (clip: RecordedClip): Promise<void> => {
    const current = pending;
    if (current?.kind !== 'video') return;
    await keep(current, async () =>
      current.store({
        bytes: new Uint8Array(await clip.blob.arrayBuffer()),
        mime: clip.mime,
        durationMs: clip.durationMs,
      }),
    );
  };
  const keepSignature = async (signature: PcSignature): Promise<void> => {
    const current = pending;
    if (current?.kind !== 'signature') return;
    await keep(current, () => current.store(signature));
  };

  const usePhone = (): React.JSX.Element | null =>
    !offerPhone ? null : (
      <Button
        label={t('core.handoff.usePhone')}
        icon={Smartphone}
        variant="text"
        onClick={() => switchTo('phone')}
        data-testid="desktop.usePhone"
      />
    );
  const fromFile = (lead = false, edge?: 'start'): React.JSX.Element | null =>
    !photographing(pending) || (pending?.kind === 'photo' && pending.live) ? null : (
      <Button
        label={t('core.camera.fromFile')}
        icon={FileImage}
        variant={lead ? 'primary' : 'text'}
        edge={edge}
        onClick={() => void pickPhotoFile().then(keepPicture, () => undefined)}
        data-testid="desktop.camera.file"
      />
    );
  /** For a customer who signed on paper: beside the pad, and beside the code for the phone. */
  const fromPaper = (): React.JSX.Element => (
    <Button
      label={t('core.signature.fromPaper')}
      icon={Camera}
      variant="text"
      onClick={() => signatureStep(null)}
      data-testid="desktop.signature.paper"
    />
  );
  // No webcam, or Windows refused it: a store phone, or a photo saved on this PC. A photo of whoever
  // clocks is never a saved one: without a phone either, it says what to do instead.
  const photoFallback = (current: Pending | null): React.JSX.Element => (
    <>
      {usePhone()}
      {fromFile()}
      {current?.kind !== 'photo' || !current.live || current.otherwise === undefined ? null : (
        <p className="text-body text-text-muted" data-testid="desktop.camera.otherwise">
          {current.otherwise}
        </p>
      )}
    </>
  );

  const noLink = { state: 'none' } as const;
  const noSubscribe = (): (() => void) => () => undefined;

  function Host(): React.JSX.Element {
    const current = useSyncExternalStore(subscribe, () => pending);
    const watching = useSyncExternalStore(subscribe, () => playing);
    // Re-render when the phone becomes available.
    useSyncExternalStore(subscribe, () => offerPhone);
    const link = useSyncExternalStore(phone?.subscribe ?? noSubscribe, () =>
      phone === null ? noLink : phone.snapshot(),
    );
    // Without internet the phone cannot take the signature: the pad opens at once, before the
    // customer is shown a problem.
    const signHere =
      current?.kind === 'signature' &&
      current.via === 'phone' &&
      current.chosePhone !== true &&
      link.state === 'problem' &&
      link.problem === 'offline';
    useLayoutEffect(() => {
      if (signHere) switchTo('pc');
    }, [signHere]);
    // A capture still open when the app goes away is backed out of, and the phone let go.
    useEffect(
      () => () => {
        close();
        closePlayer();
        phone?.close();
      },
      [],
    );
    const checking = checkingPaper(current);
    return (
      <>
        <PhoneHandoffDialog
          open={current?.via === 'phone'}
          link={link}
          kind={current === null || photographing(current) ? 'photo' : current.kind}
          title={takenTitle(current)}
          backLabel={
            current?.kind === 'signature' && !photographing(current)
              ? t('core.handoff.useScreen')
              : webcam
                ? t('core.handoff.useWebcam')
                : null
          }
          onBack={() => switchTo('pc')}
          instead={fromFile}
          also={current?.kind === 'signature' && !photographing(current) ? fromPaper() : null}
          onNewCode={() => phone?.repair()}
          onClose={closeStep}
        />
        <CameraDialog
          open={current?.via === 'pc' && photographing(current)}
          fallback={photoFallback(current)}
          aside={
            filesAlways || current?.kind === 'signature'
              ? (fromFile(false, 'start') ?? undefined)
              : undefined
          }
          title={takenTitle(current)}
          onUse={keepPhoto}
          onClose={closeStep}
          testId="desktop.camera"
          labels={{
            close: t('core.action.close'),
            shoot: t('core.camera.shoot'),
            retake: t('core.camera.retake'),
            use: t('core.camera.use'),
            switchCamera: t('core.camera.switchCamera'),
            retry: t('core.action.retry'),
            starting: t('core.camera.starting'),
            none: t('core.camera.none'),
            denied: t('core.camera.denied'),
            failed: t('core.camera.failed'),
            saveFailed: t('core.camera.saveFailed'),
          }}
        />
        <VideoRecorderDialog
          open={current?.via === 'pc' && current.kind === 'video'}
          fallback={usePhone() ?? undefined}
          title={current?.title ?? ''}
          hint={current?.kind === 'video' ? current.request.hint : ''}
          maxMs={current?.kind === 'video' ? current.request.maxMs : 0}
          maxBytes={VIDEO_MAX_SIZE_BYTES}
          onUse={keepVideo}
          onClose={close}
          testId="desktop.video"
          labels={{
            close: t('core.action.close'),
            start: t('media.video.start'),
            stop: t('media.video.stop'),
            retake: t('media.video.retake'),
            use: t('media.video.use'),
            switchCamera: t('core.camera.switchCamera'),
            retry: t('core.action.retry'),
            starting: t('core.camera.starting'),
            none: t('core.camera.none'),
            denied: t('core.video.denied'),
            failed: t('core.camera.failed'),
            saveFailed: t('core.video.saveFailed'),
            noMicrophone: t('core.video.noMicrophone'),
            tooLarge: t('media.video.tooLarge'),
            time: (elapsed: string, max: string) => t('media.video.time', { elapsed, max }),
          }}
        />
        <VideoPlayerDialog
          open={watching !== null}
          title={watching?.title ?? ''}
          source={watching?.source ?? { kind: 'loading' }}
          onRetry={() => {
            if (playing !== null) loadPlaying(playing);
          }}
          onClose={closePlayer}
          testId="desktop.videoPlayer"
          labels={{
            close: t('core.action.close'),
            loading: t('core.video.loading'),
            retry: t('core.action.retry'),
            unavailable: t('media.video.unavailableBody'),
            failed: t('core.video.failed'),
          }}
        />
        <SignatureDialog
          open={
            current?.via === 'pc' && current.kind === 'signature' && current.paper === undefined
          }
          fallback={
            <>
              {fromPaper()}
              {usePhone()}
            </>
          }
          title={current?.title ?? ''}
          onUse={keepSignature}
          onClose={close}
          testId="desktop.signature"
          labels={{
            close: t('core.action.close'),
            hint: t('core.signature.hint'),
            clear: t('core.signature.clear'),
            use: t('core.signature.use'),
            saveFailed: t('core.signature.saveFailed'),
          }}
        />
        <PaperDialog
          open={checking !== null}
          title={current?.title ?? ''}
          paper={checking?.source ?? null}
          onRetake={() => signatureStep(null)}
          onUse={keepPaper}
          onClose={closeStep}
        />
      </>
    );
  }

  return {
    capture: {
      photo: (request, store) =>
        ask((stored) => ({
          kind: 'photo',
          live: request?.facing === 'front',
          otherwise: request?.otherwise,
          title: request?.title ?? '',
          store: async (photo) => stored(await store(photo)),
        })),
      signature: (request, store) =>
        ask((stored) => ({
          kind: 'signature',
          title: request?.title ?? '',
          store: async (signature) => stored(await store(signature)),
        })),
      video: (request, store) =>
        ask((stored) => ({
          kind: 'video',
          title: request.title,
          request,
          store: async (video) => stored(await store(video)),
        })),
      play: (request, load) =>
        new Promise((resolve) => {
          closePlayer();
          loadPlaying({ title: request.title, source: { kind: 'loading' }, load, done: resolve });
        }),
      backOut: () => {
        close();
        closePlayer();
      },
    },
    Host,
    waitingSince: () => pendingSince,
    cancel: () => {
      close();
      closePlayer();
    },
  };
}
