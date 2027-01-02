// The phone's own camera in a browser, behind the phone app's camera, recorder and scanner screens:
// the live picture is a `<video>` the page draws, and a photo is a frame of it.
import { VIDEO_RECORDING } from '@bolusi/schemas';
import type { CapturePlatform } from '@mobile/src/media/CaptureHost.js';
import type { ScanPlatform } from '@mobile/src/media/ScanHost.js';
import type { VideoPlatform, VideoRecorderPort } from '@mobile/src/media/VideoHost.js';
import { useEffect, useRef } from 'react';

import { dropBlob, keepBlob } from './blobs.js';

const FILL = { width: '100%', height: '100%', flex: 1, minHeight: 0, background: '#000' } as const;
/** A photo keeps 1600 px of its longer side, so the camera is asked for a little more. */
const PHOTO = { width: { ideal: 2048 }, height: { ideal: 1536 } } as const;
const CLIP = {
  width: { ideal: VIDEO_RECORDING.width },
  height: { ideal: VIDEO_RECORDING.height },
} as const;

type Facing = 'back' | 'front';

function openCamera(facing: Facing, audio: boolean): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio,
    video: { facingMode: facing === 'front' ? 'user' : 'environment', ...(audio ? CLIP : PHOTO) },
  });
}

function stop(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

/**
 * The camera opened to ask for it, kept running for the viewfinder that follows: opening one takes
 * a second or more. Nobody takes it: it is turned off.
 */
let spare: {
  readonly stream: MediaStream;
  readonly audio: boolean;
  readonly timer: number;
} | null = null;
const SPARE_MS = 3_000;

function takeSpare(): MediaStream | null {
  const found = spare;
  spare = null;
  if (found === null) return null;
  window.clearTimeout(found.timer);
  return found.stream;
}

function keepSpare(stream: MediaStream, audio: boolean): void {
  const old = takeSpare();
  if (old !== null) stop(old);
  const timer = window.setTimeout(() => {
    const left = takeSpare();
    if (left !== null) stop(left);
  }, SPARE_MS);
  spare = { stream, audio, timer };
}

/** The camera for a viewfinder: the one that was just opened to ask, where it is the same. */
function cameraFor(facing: Facing, audio: boolean): Promise<MediaStream> {
  const same = facing === 'back' && spare?.audio === audio;
  const ready = takeSpare();
  if (ready === null) return openCamera(facing, audio);
  if (same) return Promise.resolve(ready);
  stop(ready);
  return openCamera(facing, audio);
}

/** Whether the person allows the camera, asked of them where the browser does not know yet. */
async function allowed(audio: boolean): Promise<boolean> {
  const names = audio ? ['camera', 'microphone'] : ['camera'];
  const known = await Promise.all(
    names.map((name) =>
      navigator.permissions
        .query({ name: name as PermissionName })
        .then(({ state }) => state)
        .catch(() => 'prompt' as const),
    ),
  );
  if (known.every((state) => state === 'granted')) return true;
  try {
    keepSpare(await openCamera('back', audio), audio);
    return true;
  } catch (error) {
    // A camera that is missing or in use is not a refusal: the viewfinder says that.
    const name = error instanceof DOMException ? error.name : '';
    return name !== 'NotAllowedError' && name !== 'SecurityError';
  }
}

/** The live picture; `ready` once a frame is there, and what it returns runs as the picture goes. */
function Viewfinder({
  facing,
  audio = false,
  ready,
  failed,
}: {
  readonly facing: Facing;
  readonly audio?: boolean;
  readonly ready: (video: HTMLVideoElement, stream: MediaStream) => () => void;
  readonly failed: () => void;
}): React.JSX.Element {
  const video = useRef<HTMLVideoElement>(null);
  const told = useRef({ ready, failed });
  told.current = { ready, failed };
  useEffect(() => {
    let live = true;
    let running: MediaStream | null = null;
    let gone = (): void => undefined;
    void (async () => {
      try {
        const stream = await cameraFor(facing, audio);
        const picture = video.current;
        if (!live || picture === null) {
          stop(stream);
          return;
        }
        running = stream;
        // Another app took the camera, or it was unplugged.
        stream.getVideoTracks()[0]?.addEventListener('ended', () => {
          if (live) told.current.failed();
        });
        picture.srcObject = stream;
        await picture.play().catch(() => undefined);
        if (picture.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
          await new Promise((resolve) =>
            picture.addEventListener('loadeddata', resolve, { once: true }),
          );
        }
        if (live) gone = told.current.ready(picture, stream);
      } catch {
        if (live) told.current.failed();
      }
    })();
    return () => {
      live = false;
      gone();
      if (running !== null) stop(running);
    };
  }, [facing, audio]);
  return (
    <video
      ref={video}
      muted
      playsInline
      style={{
        ...FILL,
        objectFit: 'cover',
        // One's own face as in a mirror; the photo itself is not turned.
        transform: facing === 'front' ? 'scaleX(-1)' : undefined,
      }}
    />
  );
}

async function frameOf(video: HTMLVideoElement): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no canvas to take the photo with');
  context.drawImage(video, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob === null ? reject(new Error('the photo did not encode')) : resolve(blob)),
      'image/jpeg',
      0.92,
    );
  });
}

export const browserCamera: CapturePlatform = {
  ensurePermission: () => allowed(false),
  renderPreview: (publish, facing = 'back', unavailable) => (
    <Viewfinder
      key={facing}
      facing={facing}
      ready={(video) => {
        publish({
          takePicture: async () => ({
            uri: keepBlob(await frameOf(video)),
            width: video.videoWidth,
            height: video.videoHeight,
          }),
        });
        return () => publish(null);
      }}
      failed={() => {
        publish(null);
        unavailable?.();
      }}
    />
  ),
  renderStill: (uri) => <img src={uri} alt="" style={{ ...FILL, objectFit: 'contain' }} />,
  discardStill: dropBlob,
};

function recorderOf(stream: MediaStream): VideoRecorderPort {
  let running: MediaRecorder | null = null;
  const end = (): void => {
    if (running?.state === 'recording') running.stop();
  };
  return {
    record: (maxMs) =>
      new Promise((resolve, reject) => {
        const format = VIDEO_RECORDING.types.find(({ type }) =>
          MediaRecorder.isTypeSupported(type),
        );
        if (format === undefined) throw new Error('this browser records no video Bolusi keeps');
        const chunks: Blob[] = [];
        const recorder = new MediaRecorder(stream, {
          mimeType: format.type,
          videoBitsPerSecond: VIDEO_RECORDING.videoBitsPerSecond,
          audioBitsPerSecond: VIDEO_RECORDING.audioBitsPerSecond,
        });
        const limit = window.setTimeout(end, maxMs);
        recorder.addEventListener('dataavailable', ({ data }) => {
          if (data.size > 0) chunks.push(data);
        });
        recorder.addEventListener('stop', () => {
          window.clearTimeout(limit);
          resolve({
            uri: keepBlob(new Blob(chunks, { type: format.mime })),
            mime: format.mime,
          });
        });
        recorder.addEventListener('error', () => {
          window.clearTimeout(limit);
          reject(new Error('the recording failed'));
        });
        running = recorder;
        // In one-second slices, so a stop at the limit loses at most the last moment.
        recorder.start(1000);
      }),
    stop: end,
  };
}

function Player({ uri }: { readonly uri: string }): React.JSX.Element {
  return (
    <video src={uri} controls autoPlay playsInline style={{ ...FILL, objectFit: 'contain' }} />
  );
}

export const browserVideo: VideoPlatform | null =
  typeof MediaRecorder === 'undefined'
    ? null
    : {
        ensurePermission: () => allowed(true),
        renderPreview: (publish, failed) => (
          <Viewfinder
            facing="back"
            audio
            ready={(_video, stream) => {
              publish(recorderOf(stream));
              return () => publish(null);
            }}
            failed={failed}
          />
        ),
        renderPlayer: (uri) => <Player key={uri} uri={uri} />,
        discard: dropBlob,
      };

/** The browser's own code reader, where it has one (Chrome on Android). */
interface CodeReader {
  detect(source: HTMLVideoElement): Promise<readonly { readonly rawValue: string }[]>;
}
interface CodeReaderMaker {
  new (options: { readonly formats: readonly string[] }): CodeReader;
  getSupportedFormats(): Promise<readonly string[]>;
}

/** What a shop meets on parts and goods, as the phone app reads. */
const CODES: readonly string[] = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'itf',
  'codabar',
  'qr_code',
  'data_matrix',
];
const LOOK_EVERY_MS = 150;

/** Reading codes with the camera; null in a browser without a reader, where the code is typed. */
export async function browserScanner(): Promise<ScanPlatform | null> {
  const maker = (globalThis as { BarcodeDetector?: CodeReaderMaker }).BarcodeDetector;
  if (maker === undefined) return null;
  const known = await maker.getSupportedFormats().catch((): readonly string[] => []);
  const formats = CODES.filter((code) => known.includes(code));
  if (formats.length === 0) return null;
  return {
    ensurePermission: () => allowed(false),
    renderScanner: (onCode) => (
      <Viewfinder
        facing="back"
        ready={(video) => {
          const reader = new maker({ formats });
          let looking = false;
          const timer = window.setInterval(() => {
            if (looking) return;
            looking = true;
            reader
              .detect(video)
              .then((codes) => {
                for (const { rawValue } of codes) onCode(rawValue);
              })
              .catch(() => undefined)
              .finally(() => {
                looking = false;
              });
          }, LOOK_EVERY_MS);
          return () => window.clearInterval(timer);
        }}
        failed={() => undefined}
      />
    ),
  };
}
