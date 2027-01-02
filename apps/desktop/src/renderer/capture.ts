// Taking photos, signatures and the ownership video on the PC. The window owns the devices (a webcam, a file on disk,
// the signature pad); what it hands the core is the finished JPEG and the pad's strokes, and the
// core runs the phone's own finalisation (hash, seal, queue, signed ref).
//
// A photo is compressed here by the phone's two-pass rule (`compressCapture`, 06 §2.2): only the
// encoder differs, a canvas instead of the phone's image manipulator.
import {
  compressCapture,
  SIZE_BUDGET_BYTES,
  type CompressedImage,
  type CompressionResult,
  type ImageCompressorPort,
  type ResizeTarget,
} from '@bolusi/device/media/compression';
import type { PadSize, SignatureStroke } from '@bolusi/device/media/signature-png';
import type { CaptureRequest, PhotoShot, ThumbnailLoader } from '@bolusi/modules/screen-kit';
import { ASK_PHOTO_MAX_BYTES, type AskPhoto, type MediaRef, type VideoMime } from '@bolusi/schemas';

/** A picture as the webcam or a file gave it; the runtime compresses it before the core keeps it. */
export interface PcPhoto {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly mime: string;
  /** The paired phone's page already made it as small as a photo is kept. */
  readonly small?: true;
}

export interface PcSignature {
  readonly strokes: readonly SignatureStroke[];
  readonly pad: PadSize;
}

/** A clip as the webcam recorded it, kept as it is: the core encrypts and queues it. */
export interface PcVideo {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly mime: VideoMime;
  /** How long it runs; null for a clip a phone recorded through the handoff. */
  readonly durationMs: number | null;
}

export interface PcVideoRequest extends CaptureRequest {
  readonly hint: string;
  readonly maxMs: number;
}

/** A stored clip as the player needs it: a playable url, or why there is none. */
export type PcVideoSource =
  { readonly kind: 'ready'; readonly url: string } | { readonly kind: 'unavailable' | 'failed' };

/** A loaded clip as a url the page may play (`media-src blob:`); the player revokes it. */
export function playableVideo(
  loaded:
    | { readonly kind: 'ready'; readonly bytes: Uint8Array; readonly mime: string }
    | { readonly kind: 'unavailable' | 'failed' },
): PcVideoSource {
  if (loaded.kind !== 'ready') return loaded;
  const clip = new Blob([loaded.bytes as Uint8Array<ArrayBuffer>], { type: loaded.mime });
  return { kind: 'ready', url: URL.createObjectURL(clip) };
}

/**
 * The window's capture devices. Each hands what was taken to `store` and resolves with what that
 * gives; its dialog closes only then, so nothing on the page under it is pressed while the form
 * still lacks it. Null when the person backs out; a failed `store` rejects.
 */
export interface PcCapture {
  photo<T>(
    request: CaptureRequest | undefined,
    store: (photo: PcPhoto) => Promise<T>,
  ): Promise<T | null>;
  /**
   * Several photos in a row, each stored while the next is taken. `taken` gets each one's storing,
   * and, once the person goes on without the dialog, one for each the phone still owes. Resolves
   * when the dialog closes; `signal` lets go of what the phone still owes.
   */
  photos<T>(
    shots: readonly PhotoShot[],
    store: (photo: PcPhoto) => Promise<T>,
    taken: (key: string, kept: Promise<T | null>, from: 'here' | 'phone') => void,
    signal?: AbortSignal,
  ): Promise<void>;
  signature<T>(
    request: CaptureRequest | undefined,
    store: (signature: PcSignature) => Promise<T>,
  ): Promise<T | null>;
  video<T>(request: PcVideoRequest, store: (video: PcVideo) => Promise<T>): Promise<T | null>;
  /** Plays a stored clip; `load` is asked again on retry. Resolves when the player is closed. */
  play(request: CaptureRequest, load: () => Promise<PcVideoSource>): Promise<void>;
  /** Backs out of whatever capture or clip is open, as if the person closed it. */
  backOut(): void;
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob === null ? reject(new Error('the photo did not encode')) : resolve(blob)),
      'image/jpeg',
      quality,
    );
  });
}

/**
 * The canvas encoder. The phone's rule passes pictures around by `uri`; here a uri is only a name for
 * a blob in `blobs`, so nothing is fetched (the page's CSP allows no `blob:` fetches) and nothing
 * outlives the compression.
 */
const canvasCompressor = (
  blobs: Map<string, Blob>,
  /** `source` decoded already, and closed by whoever decoded it: reading a big photo takes long. */
  decoded?: ImageBitmap,
): ImageCompressorPort => ({
  async compress(uri: string, target: ResizeTarget, quality: number): Promise<CompressedImage> {
    const picture = blobs.get(uri);
    if (picture === undefined) throw new Error('unknown picture');
    const ready = uri === 'source' ? decoded : undefined;
    const source = ready ?? (await createImageBitmap(picture));
    try {
      const scale =
        target === null
          ? 1
          : 'width' in target
            ? target.width / source.width
            : target.height / source.height;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      const context = canvas.getContext('2d');
      if (context === null) throw new Error('no canvas to encode the photo');
      // JPEG has no transparency: a see-through logo lands on white paper, not black.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      const blob = await toBlob(canvas, quality);
      const name = `pass:${blobs.size}`;
      blobs.set(name, blob);
      return { uri: name, width: canvas.width, height: canvas.height, sizeBytes: blob.size };
    } finally {
      if (ready === undefined) source.close();
    }
  },
});

/** The JPEG the core keeps. */
export interface CompressedPhoto {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly mime: 'image/jpeg';
}

/** Compress a picture (a webcam frame, a file) by the phone's rule, to the JPEG the core keeps. */
export async function compressPhoto(photo: PcPhoto): Promise<CompressedPhoto> {
  // A second encoding would only cost time and detail.
  if (photo.small === true && photo.bytes.length <= SIZE_BUDGET_BYTES) {
    return { bytes: photo.bytes, mime: 'image/jpeg' };
  }
  const picture = new Blob([photo.bytes], { type: photo.mime });
  const blobs = new Map<string, Blob>([['source', picture]]);
  const source = await createImageBitmap(picture);
  let result: CompressionResult;
  try {
    result = await compressCapture({ compressor: canvasCompressor(blobs, source) }, 'source', {
      width: source.width,
      height: source.height,
    });
  } finally {
    source.close();
  }
  const compressed = blobs.get(result.uri);
  if (compressed === undefined) throw new Error('the photo did not encode');
  return { bytes: new Uint8Array(await compressed.arrayBuffer()), mime: 'image/jpeg' };
}

const JPEG_DATA = 'data:image/jpeg;base64,';

export function base64Of(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

/** The longest edges and qualities tried, in order, until a picture is small enough to send. */
const SMALLER = [
  [1280, 0.7],
  [1024, 0.7],
  [1024, 0.5],
  [800, 0.5],
] as const;

/** A stored picture as a JPEG of at most `maxBytes`, in base64, for the server to read. */
export async function smallPicture(dataUri: string, maxBytes: number): Promise<string> {
  const comma = dataUri.indexOf(',');
  const bytes = Uint8Array.from(atob(dataUri.slice(comma + 1)), (char) => char.charCodeAt(0));
  const picture = new Blob([bytes], { type: dataUri.slice(5, dataUri.indexOf(';')) });
  const source = await createImageBitmap(picture);
  const { width, height } = source;
  source.close();
  const blobs = new Map([['source', picture]]);
  const compressor = canvasCompressor(blobs);
  for (const [edge, quality] of SMALLER) {
    const target =
      Math.max(width, height) <= edge ? null : width >= height ? { width: edge } : { height: edge };
    const made = await compressor.compress('source', target, quality);
    if (made.sizeBytes > maxBytes) continue;
    return base64Of(new Uint8Array(await blobs.get(made.uri)!.arrayBuffer()));
  }
  throw new Error('the picture does not get small enough to send');
}

/** Reads a photo as a question to Tanya AI carries it: as it is kept, or smaller where it must be. */
export function askPhotoReader(
  load: ThumbnailLoader,
): (photo: MediaRef) => Promise<AskPhoto | null> {
  return async ({ mediaId, sha256, mime }) => {
    const file = await load({ kind: 'signed', mediaId, sha256, mime });
    if (file.kind !== 'ready') return null;
    const kept = file.uri.startsWith(JPEG_DATA) ? file.uri.slice(JPEG_DATA.length) : null;
    const image =
      kept !== null && (kept.length / 4) * 3 <= ASK_PHOTO_MAX_BYTES
        ? kept
        : await smallPicture(file.uri, ASK_PHOTO_MAX_BYTES);
    return { mimeType: 'image/jpeg', image };
  };
}

function choosePhotoFiles(several: boolean): Promise<readonly File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp';
    input.multiple = several;
    input.addEventListener('change', () => resolve([...(input.files ?? [])]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

/** Pictures chosen together from this PC's files; none when the picker is closed. */
export const pickPhotoFiles = (): Promise<readonly File[]> => choosePhotoFiles(true);

/** A picture chosen from this PC's files; null when the picker is closed. */
export async function pickPhotoFile(): Promise<PcPhoto | null> {
  const [file] = await choosePhotoFiles(false);
  return file === undefined
    ? null
    : { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type };
}

/** A file of these types chosen from this PC; null when the picker is closed. */
export function pickLocalFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}
