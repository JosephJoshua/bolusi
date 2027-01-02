// Taking a photo with the computer's webcam: a live preview, one button to shoot, then the shot
// to keep or retake. The camera runs only while the dialog is open. Copy comes from the caller.
import { clsx } from 'clsx';
import { Camera, CameraOff, RefreshCw, SwitchCamera } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Banner } from './Banner.js';
import { Button } from './Button.js';
import { Dialog } from './Dialog.js';
import { useFocusOnceReady } from './dialog-focus.js';
import { IconButton } from './IconButton.js';
import { useWebcam, type MediaInputChoice, type WebcamState } from './webcam.js';

export interface CameraLabels {
  readonly close: string;
  readonly shoot: string;
  readonly retake: string;
  readonly use: string;
  readonly switchCamera: string;
  readonly retry: string;
  readonly starting: string;
  /** No webcam on this computer. */
  readonly none: string;
  /** Windows or the person refused the camera. */
  readonly denied: string;
  /** The camera is there but would not start (in use by another app, unplugged mid-way). */
  readonly failed: string;
  /** Keeping the photo failed (storage); the shot stays to try again. */
  readonly saveFailed: string;
}

/** Several photos in a row: each shot goes at once, and the camera stays on for the next. */
export interface CameraSeries {
  /** Which one is being taken, counted from 1. */
  readonly at: number;
  readonly total: number;
  /** Takes the last one again. */
  readonly onRetake: (() => void) | undefined;
  /** Names the last one's picture. */
  readonly lastTitle: string;
}

/** A second press so soon after a shot is the same press, not the next photo. */
const SHOT_PAUSE_MS = 400;

type Shot = { readonly blob: Blob; readonly url: string };

// Webcams give 720p or 1080p; the photo is taken at what the camera gives, within these.
const IDEAL = { width: 1600, height: 1200 };
export const CAMERA_JPEG_QUALITY = 0.7;

function shoot(video: HTMLVideoElement): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  if (context === null || canvas.width === 0) return Promise.resolve(null);
  context.drawImage(video, 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', CAMERA_JPEG_QUALITY));
}

export function CameraDialog({
  open,
  title,
  labels,
  onUse,
  onClose,
  /** Shown under the camera's problem, such as "Pakai HP" to take it on a phone instead. */
  fallback,
  aside,
  series,
  testId = 'camera',
}: {
  readonly open: boolean;
  readonly title: string;
  readonly labels: CameraLabels;
  /** Hands each shot to `onUse` without asking; what was taken last stays in the corner. */
  readonly series?: CameraSeries | undefined;
  /** The kept photo, as a JPEG. Resolve when it is stored; a rejection leaves the shot to retry. */
  readonly onUse: (photo: Blob) => Promise<void>;
  readonly onClose: () => void;
  readonly fallback?: React.ReactNode;
  /** Beside the shoot button while the camera is live, such as "Pilih dari file". */
  readonly aside?: React.ReactNode;
  readonly testId?: string;
}): React.JSX.Element {
  const webcam = useWebcam({ open, ideal: IDEAL });
  const { video } = webcam;
  const [shot, setShot] = useState<Shot | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  // Each opening starts from the live camera.
  useEffect(() => {
    if (!open) return;
    setShot(null);
    setSaveFailed(false);
  }, [open]);

  // A kept or dropped shot frees its preview.
  useEffect(() => {
    if (shot === null) return;
    return () => URL.revokeObjectURL(shot.url);
  }, [shot]);

  const take = (): void => {
    if (video.current === null) return;
    if (series !== undefined) setSaving(true);
    void shoot(video.current).then((blob) => {
      if (series !== undefined) window.setTimeout(() => setSaving(false), SHOT_PAUSE_MS);
      if (blob === null) return;
      setShot({ blob, url: URL.createObjectURL(blob) });
      if (series !== undefined) void onUse(blob);
    });
  };
  const retake = (): void => {
    setSaveFailed(false);
    setShot(null);
  };
  const use = (): void => {
    if (shot === null) return;
    setSaving(true);
    setSaveFailed(false);
    void onUse(shot.blob)
      // The next photo asked for may open this same dialog: it starts from the live camera.
      .then(() => setShot(null))
      .catch(() => setSaveFailed(true))
      .finally(() => setSaving(false));
  };

  const state = webcam.state;
  const shutter = useRef<HTMLButtonElement>(null);
  useFocusOnceReady(shutter, state.kind === 'live');
  /** The shot waiting for a yes; in a series the camera is already on the next. */
  const asked = series === undefined ? shot : null;
  const problem = state.kind === 'starting' || state.kind === 'live' ? null : state.kind;

  return (
    <Dialog
      open={open}
      onRequestClose={onClose}
      title={title}
      closeLabel={labels.close}
      size="lg"
      testId={testId}
      banner={saveFailed ? <Banner tone="danger" message={labels.saveFailed} /> : undefined}
      aside={
        asked !== null || (!webcam.canSwitch && aside === undefined) ? undefined : (
          <>
            {webcam.canSwitch ? (
              <IconButton
                icon={SwitchCamera}
                label={labels.switchCamera}
                onClick={webcam.switchCamera}
                data-testid={`${testId}.switch`}
              />
            ) : null}
            {aside}
          </>
        )
      }
      footer={
        problem !== null ? undefined : asked !== null ? (
          <>
            <Button
              label={labels.retake}
              onClick={retake}
              disabled={saving}
              data-testid={`${testId}.retake`}
            />
            <Button
              label={labels.use}
              variant="primary"
              onClick={use}
              busy={saving}
              autoFocus
              data-testid={`${testId}.use`}
            />
          </>
        ) : (
          <Button
            ref={shutter}
            label={labels.shoot}
            icon={Camera}
            variant="primary"
            onClick={take}
            disabled={state.kind !== 'live' || saving}
            autoFocus
            data-testid={`${testId}.shoot`}
          />
        )
      }
    >
      {/* As wide as fits without scrolling: the dialog's height less its header and footer. */}
      <div className="relative mx-auto aspect-[4/3] w-[min(100%,calc((min(88vh,820px)-200px)*4/3))] overflow-hidden rounded-sm bg-black">
        <video
          ref={video}
          muted
          playsInline
          aria-hidden
          className={clsx(
            'size-full object-contain',
            state.kind === 'live' && asked === null ? 'block' : 'hidden',
          )}
        />
        {series !== undefined && shot !== null && series.onRetake !== undefined ? (
          <div className="absolute bottom-3 left-3 flex flex-col gap-2 rounded-sm bg-surface p-2">
            <img src={shot.url} alt="" className="w-36 rounded-xs" data-testid={`${testId}.last`} />
            <p className="w-36 text-small font-medium text-text">{series.lastTitle}</p>
            <Button
              label={labels.retake}
              size="sm"
              // The one being read now would take the place of the one asked for again.
              disabled={saving}
              onClick={() => {
                setShot(null);
                series.onRetake?.();
              }}
              data-testid={`${testId}.retakeLast`}
            />
          </div>
        ) : null}
        {series !== undefined && series.total > 1 ? (
          <p className="absolute right-3 top-3 rounded-full bg-surface px-3 py-1 text-small font-semibold tabular-nums text-text">
            {series.at} / {series.total}
          </p>
        ) : null}
        {asked !== null ? (
          <img
            src={asked.url}
            alt={title}
            className="size-full object-contain"
            data-testid={`${testId}.shot`}
          />
        ) : null}
        {state.kind === 'starting' ? (
          <p className="absolute inset-0 flex items-center justify-center text-body text-white/80">
            {labels.starting}
          </p>
        ) : null}
        {problem !== null ? (
          <CameraProblem
            message={labels[problem === 'noMicrophone' ? 'none' : problem]}
            retryLabel={labels.retry}
            onRetry={webcam.retry}
            testId={testId}
          >
            {fallback}
          </CameraProblem>
        ) : null}
      </div>
    </Dialog>
  );
}

function CameraProblem({
  message,
  retryLabel,
  onRetry,
  testId,
  children,
}: {
  readonly message: string;
  readonly retryLabel: string;
  readonly onRetry: () => void;
  readonly testId: string;
  readonly children?: React.ReactNode;
}): React.JSX.Element {
  return (
    <div
      role="alert"
      data-testid={`${testId}.problem`}
      className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-surface-alt px-8 text-center"
    >
      <CameraOff size={32} aria-hidden className="text-text-muted" />
      <p className="max-w-md text-body text-text">{message}</p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Button
          label={retryLabel}
          icon={RefreshCw}
          onClick={onRetry}
          data-testid={`${testId}.retry`}
        />
        {children}
      </div>
    </div>
  );
}

/**
 * The webcam's live picture on a page, to check it works: no shooting. Reports what it found, so
 * the page can say whether photos will come from here or from a phone.
 */
export function CameraPreview({
  labels,
  onState,
  camera,
  testId = 'camera.preview',
}: {
  readonly labels: Pick<CameraLabels, 'retry' | 'starting' | 'none' | 'denied' | 'failed'>;
  readonly onState?: ((state: WebcamState['kind']) => void) | undefined;
  /** Show this camera rather than the one the computer is set to use. */
  readonly camera?: MediaInputChoice | null | undefined;
  readonly testId?: string;
}): React.JSX.Element {
  const webcam = useWebcam({ open: true, ideal: IDEAL, camera });
  const { state } = webcam;
  const latest = useRef(onState);
  latest.current = onState;
  useEffect(() => latest.current?.(state.kind), [state.kind]);
  const problem =
    state.kind === 'none' || state.kind === 'denied' || state.kind === 'failed' ? state.kind : null;
  return (
    <div
      className="relative aspect-[4/3] w-full max-w-md overflow-hidden rounded-sm bg-black"
      data-testid={testId}
      data-state={state.kind}
    >
      <video
        ref={webcam.video}
        muted
        playsInline
        aria-hidden
        className={clsx('size-full object-contain', state.kind === 'live' ? 'block' : 'hidden')}
      />
      {state.kind === 'starting' ? (
        <p className="absolute inset-0 flex items-center justify-center text-body text-white/80">
          {labels.starting}
        </p>
      ) : null}
      {problem !== null ? (
        <CameraProblem
          message={labels[problem]}
          retryLabel={labels.retry}
          onRetry={webcam.retry}
          testId={testId}
        />
      ) : null}
    </div>
  );
}
