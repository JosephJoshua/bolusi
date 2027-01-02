// The counter PC's webcam dialog, signature pad and video recorder and player, mounted once in the
// app. Several photos in a row (`photos`) are stored while the next is taken; the ones a phone takes
// keep coming in after the person goes back to the form. `capture` answers the screens' photo, signature and video asks like the phone's camera, pad
// and recorder do: a JPEG from the webcam, the drawn strokes, or the recorded clip, and null when
// the person backs out. A PC without a webcam, or without a touch screen for signing, hands the
// step to a paired store phone instead (`phone-handoff.tsx`), which answers the same way; one scan
// covers every step after it. Without a webcam a photo may also come from a file, except one of the
// person themselves (Absen), which must be taken now. Storing and signing what was taken is the
// runtime's job.
import { t } from '@bolusi/i18n';
import {
  Button,
  CameraDialog,
  SignatureDialog,
  VideoPlayerDialog,
  VideoRecorderDialog,
  type DrawnSignature,
  type RecordedClip,
  type VideoPlayerSource,
} from '@bolusi/ui-web';
import type { PhotoShot } from '@bolusi/modules/screen-kit';
import { VIDEO_MAX_SIZE_BYTES } from '@bolusi/schemas';
import { FileImage, Smartphone } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';

import {
  pickPhotoFile,
  type PcCapture,
  type PcPhoto,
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

/** Several photos asked for together, and where each stands. */
interface Series {
  readonly total: number;
  /** Not taken yet, in the order asked; the first is the one this PC's camera takes. */
  left: readonly PhotoShot[];
  last: PhotoShot | null;
  readonly store: (photo: PcPhoto) => Promise<unknown>;
  taken: (key: string, kept: Promise<unknown>, from: 'here' | 'phone') => void;
  /** The phone still owes these, and the form was told so. */
  readonly owed: Map<
    string,
    { readonly resolve: (kept: unknown) => void; readonly reject: (error: unknown) => void }
  >;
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
      readonly store: (signature: DrawnSignature) => Promise<() => void>;
    }
  | {
      readonly kind: 'video';
      readonly request: PcVideoRequest;
      readonly store: (video: PcVideo) => Promise<() => void>;
    }
  | { readonly kind: 'photos'; readonly series: Series }
) & { readonly title: string };

type Pending = Asked & {
  readonly backOut: () => void;
  readonly fail: (error: unknown) => void;
  /** This PC's webcam or pad, or the paired phone. */
  readonly via: 'pc' | 'phone';
  /** The person chose the phone themselves, so a phone out of reach is told, not worked around. */
  readonly chosePhone?: boolean;
};

export interface CaptureDialogs {
  readonly capture: PcCapture;
  /** Mount once, inside the app, to show the dialogs. */
  readonly Host: () => React.JSX.Element;
  /** Since when a photo, signature or video has been waited for; null when none is. */
  readonly waitingSince: () => number | null;
  /** Backs out of whatever is open (the screen locked): nothing floats over the lock. */
  readonly cancel: () => void;
}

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
    const current = pending;
    if (current === null) return;
    if (current.kind === 'photos') {
      const { series } = current;
      if (current.via === 'phone' && phone?.paired === true) goOnWithout(series);
      else letGo(series);
    }
    settle(current.backOut);
  };

  /** The photos a phone still takes while the person is back on the form. */
  let owing: Series | null = null;
  let owingSince: number | null = null;
  /** Each photo is stored after the one before it, never two at once. */
  let storing: Promise<unknown> = Promise.resolve();

  const goOnWithout = (series: Series): void => {
    owing = series;
    owingSince = Date.now();
    for (const { key } of series.left) {
      if (series.owed.has(key)) continue;
      const kept = new Promise((resolve, reject) => series.owed.set(key, { resolve, reject }));
      series.taken(key, kept, 'phone');
    }
  };
  /** Nobody waits for the rest of these any more. */
  const letGo = (series: Series, error?: unknown): void => {
    if (owing === series) owing = null;
    phone?.withdrawAll();
    for (const { resolve, reject } of series.owed.values()) {
      if (error === undefined) resolve(null);
      else reject(error);
    }
    series.owed.clear();
  };
  const took = (series: Series, key: string, photo: PcPhoto): void => {
    const kept = storing.then(() => series.store(photo));
    storing = kept.catch(() => undefined);
    series.last = series.left.find((shot) => shot.key === key) ?? null;
    series.left = series.left.filter((shot) => shot.key !== key);
    const owed = series.owed.get(key);
    series.owed.delete(key);
    if (owed === undefined) series.taken(key, kept, 'here');
    else kept.then(owed.resolve, owed.reject);
    if (owing === series) owingSince = Date.now();
    const shown = pending?.kind === 'photos' && pending.series === series ? pending : null;
    if (series.left.length === 0) {
      letGo(series);
      if (shown !== null) settle(shown.backOut);
    } else if (shown !== null) {
      pending = { ...shown };
      emit();
    }
  };
  const seriesOnPhone = (series: Series): void =>
    phone?.takeAll({
      left: () => series.left,
      onPhoto: (key, bytes) => took(series, key, { bytes, mime: 'image/jpeg', small: true }),
      onLost: () => {
        if (owing !== series) return;
        // On screen, the dialog offers a new code for the rest.
        if (pending?.kind === 'photos' && pending.series === series) owing = null;
        else letGo(series, new Error('the phone is no longer connected'));
      },
    });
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
    if (current.kind === 'photos') {
      seriesOnPhone(current.series);
      return;
    }
    const ask =
      current.kind === 'video'
        ? {
            kind: current.kind,
            title: current.title,
            hint: current.request.hint,
            maxMs: current.request.maxMs,
          }
        : { kind: current.kind, title: current.title };
    void phone.take(ask).then((result: HandoffResult | null) => {
      if (pending !== current || result === null) return;
      if (result.kind === 'signature' && current.kind === 'signature')
        void keep(current, () => current.store(result.signature));
      else if (result.kind === 'photo' && current.kind === 'photo')
        void keep(current, () =>
          current.store({ bytes: result.bytes, mime: 'image/jpeg', small: true }),
        );
      else if (result.kind === 'video' && current.kind === 'video')
        void keep(current, () =>
          current.store({ bytes: result.bytes, mime: result.mime, durationMs: null }),
        );
    });
  };

  const start = (next: Pending): void => {
    // One capture at a time: a second ask while one is open cancels the first.
    close();
    show(next);
    if (next.via === 'phone') onPhone(next);
  };
  const show = (next: Pending): void => {
    pending = next;
    pendingSince = Date.now();
    emit();
  };
  const switchTo = (via: Pending['via']): void => {
    if (pending === null || pending.via === via) return;
    phone?.withdraw();
    if (pending.kind === 'photos') phone?.withdrawAll();
    pending = { ...pending, via, chosePhone: via === 'phone' };
    emit();
    if (via === 'phone') onPhone(pending);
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

  /** Takes the last photo of a series again, before the ones still to come. */
  const retakeLast = (): void => {
    if (pending?.kind !== 'photos' || pending.series.last === null) return;
    const { series } = pending;
    series.left = [series.last!, ...series.left];
    series.last = null;
    pending = { ...pending };
    emit();
  };

  const takePhotos = async (
    shots: readonly PhotoShot[],
    store: Series['store'],
    taken: Series['taken'],
    signal: AbortSignal | undefined,
  ): Promise<void> => {
    const open = (series: Series, via: Pending['via'], ask: boolean): Promise<void> =>
      new Promise((resolve) => {
        const next: Pending = {
          kind: 'photos',
          series,
          title: '',
          via,
          backOut: resolve,
          fail: () => resolve(),
        };
        if (ask) start(next);
        else show(next);
      });
    const waiting = owing;
    if (waiting !== null && shots.some(({ key }) => waiting.owed.has(key))) {
      // Asked of the phone already: back to where that stands.
      close();
      waiting.taken = taken;
      return open(waiting, 'phone', false);
    }
    if (waiting !== null) {
      // The phone is busy with others: these come between, one at a time.
      for (const { key, title } of shots) {
        const kept = await ask<unknown>((stored) => ({
          kind: 'photo',
          live: false,
          otherwise: undefined,
          title,
          store: async (photo) => stored(await store(photo)),
        }));
        if (kept === null) return;
        taken(key, Promise.resolve(kept), 'here');
      }
      return;
    }
    const series: Series = {
      total: shots.length,
      left: shots,
      last: null,
      store,
      taken,
      owed: new Map(),
    };
    signal?.addEventListener('abort', () => {
      if (pending?.kind === 'photos' && pending.series === series) settle(pending.backOut);
      if (owing === series || series.left.length > 0) letGo(series);
    });
    if (shots.length === 0) return;
    const via = await startVia('photos');
    if (signal?.aborted === true) return;
    return open(series, via, true);
  };

  const keepPhoto = async (blob: Blob): Promise<void> => {
    const current = pending;
    if (current?.kind === 'photos') {
      const [now] = current.series.left;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (now !== undefined) took(current.series, now.key, { bytes, mime: 'image/jpeg' });
      return;
    }
    if (current?.kind !== 'photo') return;
    await keep(current, async () =>
      current.store({ bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/jpeg' }),
    );
  };
  const keepPicture = (photo: PcPhoto | null): void => {
    const current = pending;
    if (current?.kind === 'photos' && photo !== null) {
      const [now] = current.series.left;
      if (now !== undefined) took(current.series, now.key, photo);
    }
    if (current?.kind === 'photo' && photo !== null) void keep(current, () => current.store(photo));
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
  const keepSignature = async (signature: DrawnSignature): Promise<void> => {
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
  const fromFile = (lead = false): React.JSX.Element | null =>
    (pending?.kind !== 'photo' || pending.live) && pending?.kind !== 'photos' ? null : (
      <Button
        label={t('core.camera.fromFile')}
        icon={FileImage}
        variant={lead ? 'primary' : 'text'}
        onClick={() => {
          // Each file is for the photo this PC's own dialog names.
          if (
            pending?.via === 'phone' &&
            pending.kind === 'photos' &&
            pending.series.left.length > 1
          )
            switchTo('pc');
          else void pickPhotoFile().then(keepPicture, () => undefined);
        }}
        data-testid="desktop.camera.file"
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
        if (owing !== null) letGo(owing);
        closePlayer();
        phone?.close();
      },
      [],
    );
    // A dialog fading away keeps what it said.
    const last = useRef(current);
    if (current !== null) last.current = current;
    const shown = last.current;
    const series = shown?.kind === 'photos' ? shown.series : null;
    const done = series === null ? 0 : series.total - series.left.length;
    const title = series === null ? (shown?.title ?? '') : (series.left[0]?.title ?? '');
    return (
      <>
        <PhoneHandoffDialog
          open={current?.via === 'phone'}
          link={link}
          kind={shown === null || shown.kind === 'photos' ? 'photo' : shown.kind}
          title={series !== null && series.total > 1 ? t('core.handoff.photos') : title}
          series={series === null ? undefined : { done, total: series.total }}
          backLabel={
            current?.kind === 'signature'
              ? t('core.handoff.useScreen')
              : webcam
                ? t('core.handoff.useWebcam')
                : null
          }
          onBack={() => switchTo('pc')}
          instead={fromFile}
          onNewCode={() => phone?.repair()}
          onClose={close}
        />
        <CameraDialog
          open={current?.via === 'pc' && (current.kind === 'photo' || current.kind === 'photos')}
          fallback={photoFallback(current)}
          aside={filesAlways ? (fromFile() ?? undefined) : undefined}
          title={title}
          series={
            series === null || series.total === 1
              ? undefined
              : {
                  at: done + 1,
                  total: series.total,
                  lastTitle: series.last?.title ?? '',
                  onRetake: series.last === null ? undefined : retakeLast,
                }
          }
          onUse={keepPhoto}
          onClose={close}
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
          open={current?.via === 'pc' && current.kind === 'signature'}
          fallback={usePhone() ?? undefined}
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
      photos: (shots, store, taken, signal) =>
        takePhotos(shots, store, taken as Series['taken'], signal),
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
    waitingSince: () => pendingSince ?? (owing === null ? null : owingSince),
    cancel: () => {
      close();
      if (owing !== null) letGo(owing);
      closePlayer();
    },
  };
}
