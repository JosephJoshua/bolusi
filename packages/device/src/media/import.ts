// A picture chosen from the device's gallery (a photo, the store logo) entering the media pipeline: the same
// free-space refusal before anything is written and the same finalization tail as a camera capture
// (06 §2.2 steps 5–8), so the signed ref describes the bytes actually on disk. The gallery port has
// already resized the picture into the cache; a PNG stays a PNG so a logo keeps its transparency.
// A recorded video clip enters the same way: the recorder has written it to the cache, and this keeps
// it (sealed, hashed, queued) as it is. Nothing transcodes a clip.
import {
  isCaptureRefused,
  isDocumentContent,
  type ClockPort,
  type IdSource,
  type LocationPort,
} from '@bolusi/core';
import {
  AUDIO_MAX_SIZE_BYTES,
  DOCUMENT_MAX_SIZE_BYTES,
  MEDIA_EXTENSION,
  VIDEO_MAX_SIZE_BYTES,
  type AudioMime,
  type DocumentMime,
  type DocumentRef,
  type MediaRef,
  type VideoMime,
  type VideoRef,
  type VoiceRef,
} from '@bolusi/schemas';

import type { CaptureOutcome } from './capture.js';
import { finalizeMediaCapture, type FinalizeMediaDeps } from './finalize.js';

/** A picked picture, already resized into the app cache. */
export interface PickedImage {
  readonly uri: string;
  readonly mime: MediaRef['mime'];
}

/** The gallery seam: resolves null when the person backs out of the picker. */
export interface GalleryPort {
  pick(use: 'logo' | 'photo'): Promise<PickedImage | null>;
  /** Photos picked together, in the order picked; each is resized only when it is asked for. */
  pickSeveral(most: number): Promise<readonly (() => Promise<PickedImage>)[]>;
}

export interface ImportDeps<DB> extends FinalizeMediaDeps<DB> {
  readonly location: LocationPort;
  readonly clock: ClockPort;
  readonly newId: IdSource;
  readonly freeSpaceBytes: () => number;
}

export async function importImage<DB>(
  deps: ImportDeps<DB>,
  picked: PickedImage,
): Promise<Exclude<CaptureOutcome, { kind: 'captured' }> | { kind: 'imported'; ref: MediaRef }> {
  const freeBytes = deps.freeSpaceBytes();
  if (isCaptureRefused(freeBytes)) return { kind: 'refused_low_storage', freeBytes };
  const { ref } = await finalizeMediaCapture<DB, MediaRef>(deps, {
    sourceUri: picked.uri,
    mediaId: deps.newId(),
    extension: MEDIA_EXTENSION[picked.mime],
    type: 'image',
    mime: picked.mime,
    capturedAt: deps.clock.now(),
    location: deps.location.getBestFix(),
  });
  return { kind: 'imported', ref };
}

/** A recorded clip, still in the app cache (or the PC's capture scratch). */
export interface RecordedVideo {
  readonly uri: string;
  readonly mime: VideoMime;
}

type RecordingOutcome<R> =
  | Exclude<CaptureOutcome, { kind: 'captured' }>
  | { kind: 'refused_too_large'; sizeBytes: number }
  | { kind: 'imported'; ref: R };

async function importRecording<DB, R extends VideoRef | VoiceRef | DocumentRef>(
  deps: ImportDeps<DB>,
  recorded: { readonly uri: string; readonly mime: R['mime'] },
  type: R['type'],
  maxSizeBytes: number,
): Promise<RecordingOutcome<R>> {
  // A recording not kept is a person on camera or on tape, unencrypted: it goes at once.
  const drop = (): Promise<void> => deps.files.deleteFile(recorded.uri).catch(() => undefined);
  const freeBytes = deps.freeSpaceBytes();
  if (isCaptureRefused(freeBytes)) {
    await drop();
    return { kind: 'refused_low_storage', freeBytes };
  }
  // A recorder that ignored the bitrate asked for: the server would refuse it for good.
  const sizeBytes = await deps.files.sizeOf(recorded.uri);
  if (sizeBytes > maxSizeBytes) {
    await drop();
    return { kind: 'refused_too_large', sizeBytes };
  }
  try {
    const { ref } = await finalizeMediaCapture<DB, R>(deps, {
      sourceUri: recorded.uri,
      mediaId: deps.newId(),
      extension: MEDIA_EXTENSION[recorded.mime],
      type,
      mime: recorded.mime,
      capturedAt: deps.clock.now(),
      location: deps.location.getBestFix(),
    });
    return { kind: 'imported', ref };
  } catch (error) {
    await drop();
    throw error;
  }
}

export function importVideo<DB>(
  deps: ImportDeps<DB>,
  recorded: RecordedVideo,
): Promise<RecordingOutcome<VideoRef>> {
  return importRecording<DB, VideoRef>(deps, recorded, 'video', VIDEO_MAX_SIZE_BYTES);
}

/** A recorded voice note, still in the app cache (or the PC's capture scratch). */
export interface RecordedAudio {
  readonly uri: string;
  readonly mime: AudioMime;
}

export function importAudio<DB>(
  deps: ImportDeps<DB>,
  recorded: RecordedAudio,
): Promise<RecordingOutcome<VoiceRef>> {
  return importRecording<DB, VoiceRef>(deps, recorded, 'audio', AUDIO_MAX_SIZE_BYTES);
}

/** A document a person chose, copied to the app cache (or the PC's capture scratch). */
export interface PickedDocument {
  readonly uri: string;
  readonly mime: DocumentMime;
}

/** How much of a text is read to tell it is one: the server reads all of it. */
const TEXT_READ_BYTES = 256 * 1024;

/**
 * Keeps a document, once its bytes say it is the kind its name does and holds no program. The
 * server asks the same again; asked here first, the person hears it while they still have the file.
 */
export async function importDocument<DB>(
  deps: ImportDeps<DB>,
  picked: PickedDocument,
): Promise<RecordingOutcome<DocumentRef> | { kind: 'refused_content' }> {
  const sizeBytes = await deps.files.sizeOf(picked.uri);
  if (sizeBytes <= DOCUMENT_MAX_SIZE_BYTES) {
    const words = picked.mime === 'text/plain' || picked.mime === 'text/csv';
    const bytes = await deps.files.readChunk(
      picked.uri,
      0,
      words ? Math.min(sizeBytes, TEXT_READ_BYTES) : sizeBytes,
    );
    if (!isDocumentContent(bytes, picked.mime)) {
      await deps.files.deleteFile(picked.uri).catch(() => undefined);
      return { kind: 'refused_content' };
    }
  }
  return importRecording<DB, DocumentRef>(deps, picked, 'document', DOCUMENT_MAX_SIZE_BYTES);
}
