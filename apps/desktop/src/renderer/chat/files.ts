// Files in the chat on the PC: a document or a saved clip is chosen from this PC and kept by the
// core like any capture; a sent photo, clip or document is fetched, checked against what its
// message says, and then opened in the PC's own program or saved where the person says. A browser
// shows what it can itself and downloads the rest.
import { base64ToBytes, bytesToBase64 } from '@bolusi/core';
import type { DocumentKeeping, VideoKeeping } from '@bolusi/device/media/client';
import type {
  BroughtFile,
  StaffChatFiles,
  StaffChatHanded,
  StaffChatHandoff,
  StaffChatPickedFile,
  StaffChatPickedVideo,
  StaffChatSentFile,
  ThumbnailState,
} from '@bolusi/modules/screen-kit';
import { openInTab, saveAsDownload } from '@bolusi/modules/repair/desktop';
import {
  CHAT_FILE_NAME_MAX,
  chatVideoTrouble,
  DOCUMENT_MAX_SIZE_BYTES,
  DOCUMENT_MIMES,
  documentMimeOf,
  documentName,
  isVideoMime,
  MEDIA_EXTENSION,
  type VideoMime,
} from '@bolusi/schemas';

import type { DesktopBridge, SentFilesBridge } from '../../main/bridge.js';
import type { CoreVideoLoad } from '../../core/api.js';
import { pickLocalFile } from '../capture.js';
import type { CoreClient } from '../core-client.js';

/** A saved clip's type by its own, else by its name: a phone's .mov holds what an MP4 does. */
export function clipMimeOf(file: {
  readonly type: string;
  readonly name: string;
}): VideoMime | null {
  if (isVideoMime(file.type)) return file.type;
  if (file.type === 'video/quicktime' || /\.(mp4|m4v|mov)$/i.test(file.name)) return 'video/mp4';
  return /\.webm$/i.test(file.name) ? 'video/webm' : null;
}

/** How long a clip runs, as this window's player reads it; null for one it cannot play. */
export function clipLength(clip: Blob): Promise<number | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(clip);
    const done = (seconds: number | null): void => {
      video.onloadedmetadata = null;
      video.ondurationchange = null;
      video.onerror = null;
      video.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(seconds === null || !Number.isFinite(seconds) ? null : seconds * 1000);
    };
    video.preload = 'metadata';
    video.muted = true;
    video.onerror = () => done(null);
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration)) return done(video.duration);
      // A clip a browser recorded says its length only once its end was looked for.
      video.ondurationchange = () => {
        if (Number.isFinite(video.duration)) done(video.duration);
      };
      video.currentTime = Number.MAX_SAFE_INTEGER;
      return undefined;
    };
    video.src = url;
  });
}

/** The name a sent file is opened and saved under; a photo and a clip have none of their own. */
export function sentName(file: StaffChatSentFile): string {
  return file.kind === 'file'
    ? documentName(file.name, file.mime, CHAT_FILE_NAME_MAX)
    : `${file.kind === 'image' ? 'Foto' : 'Video'} ${file.mediaId.slice(-6)}.${MEDIA_EXTENSION[file.mime]}`;
}

const sentFilesBridge = (): SentFilesBridge | undefined =>
  (window as { bolusi?: Partial<DesktopBridge> }).bolusi?.sentFiles;

/** How often the person here locked or left: a file still loading then is no longer theirs to see. */
let leaves = 0;

/**
 * The copies of sent files the person opened leave this PC with them, and one still loading opens
 * nowhere: at a lock and at a switch.
 */
export function forgetOpenedFiles(bridge: SentFilesBridge | undefined = sentFilesBridge()): void {
  leaves += 1;
  void bridge?.clear().catch(() => undefined);
}

const fileOf = (file: StaffChatSentFile, bytes: Uint8Array): File =>
  new File([bytes as BlobPart], sentName(file), { type: file.mime });

const maySend = (file: File): boolean =>
  typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });

/** Hands a file to another app through the phone's share sheet. */
async function send(file: File): Promise<StaffChatHanded> {
  try {
    await navigator.share({ files: [file] });
    return 'shared';
  } catch (error) {
    return error instanceof DOMException && error.name === 'AbortError' ? 'cancelled' : 'failed';
  }
}

type SentBytes = (file: StaffChatSentFile) => Promise<Uint8Array | 'unavailable' | 'failed'>;

/** What this window does with a sent file, once `load` has fetched and checked it. */
export function windowHandoff(
  load: SentBytes,
  bridge: SentFilesBridge | undefined = sentFilesBridge(),
  /** Offer the phone's own "Bagikan", in a browser that has it. */
  shares = false,
): StaffChatHandoff {
  const inBrowser = async (
    step: 'open' | 'save',
    file: StaffChatSentFile,
    bytes: Uint8Array,
  ): Promise<StaffChatHanded> => {
    if (step === 'save') {
      await saveAsDownload({ name: sentName(file), mime: file.mime, bytes });
      return 'savedDownloads';
    }
    const shown = openInTab(new Blob([bytes as BlobPart], { type: file.mime }));
    return shown ? 'opened' : 'failed';
  };
  return {
    // A browser shows a PDF, a photo and a clip itself; any other document it only downloads.
    steps: (file) => [
      ...(bridge !== undefined || file.kind !== 'file' || file.mime === 'application/pdf'
        ? (['open'] as const)
        : []),
      'save',
      ...(shares && maySend(fileOf(file, new Uint8Array())) ? (['share'] as const) : []),
    ],
    run: async (step, file) => {
      const before = leaves;
      const bytes = await load(file);
      if (leaves !== before) return 'cancelled';
      if (typeof bytes === 'string') return bytes;
      if (step === 'share') return send(fileOf(file, bytes));
      if (bridge === undefined) return inBrowser(step, file, bytes);
      const outcome = await bridge[step === 'open' ? 'open' : 'saveAs'](sentName(file), bytes);
      return outcome === 'saved' ? 'savedPlace' : outcome;
    },
  };
}

const VIDEO_TYPES = 'video/mp4,video/webm,video/quicktime,.mp4,.m4v,.mov,.webm';
const DOCUMENT_TYPES = [
  ...DOCUMENT_MIMES,
  ...DOCUMENT_MIMES.map((mime) => `.${MEDIA_EXTENSION[mime]}`),
].join(',');

export function createWindowChatFiles(
  client: CoreClient,
  userId: string,
  shares = false,
): StaffChatFiles {
  const keep = async (file: BroughtFile): Promise<StaffChatPickedFile> => {
    const mime = documentMimeOf(file.name, file.type);
    if (mime === null) return 'notAllowed';
    // Refused here too, so a file too big to send is never read or crosses to the core.
    if (file.size > DOCUMENT_MAX_SIZE_BYTES) return 'tooLarge';
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kept = await client
      .call<DocumentKeeping>('chat.keepDocument', userId, {
        mimeType: mime,
        base64: bytesToBase64(bytes),
      })
      .catch((): DocumentKeeping => 'notKept');
    return typeof kept === 'string'
      ? kept
      : { kind: 'file', ...kept, name: documentName(file.name, mime, CHAT_FILE_NAME_MAX) };
  };
  const keepVideo = async (clip: BroughtFile): Promise<StaffChatPickedVideo> => {
    const mime = clipMimeOf(clip);
    if (mime === null) return 'notVideo';
    // Its length is read by a player told it is what it says.
    const durationMs = await clipLength(new Blob([clip], { type: mime }));
    const trouble = chatVideoTrouble({ mime, sizeBytes: clip.size, durationMs });
    if (trouble !== null) return trouble;
    const kept = await client
      .call<VideoKeeping>('chat.keepVideo', userId, {
        bytes: new Uint8Array(await clip.arrayBuffer()),
        mime,
        durationMs,
      })
      .catch((): VideoKeeping => 'videoNotKept');
    return typeof kept === 'string' ? kept : { kind: 'video', ...kept };
  };
  return {
    pick: async () => {
      const picked = await pickLocalFile(DOCUMENT_TYPES);
      return picked === null ? null : keep(picked);
    },
    keep,
    pickVideo: async () => {
      const picked = await pickLocalFile(VIDEO_TYPES);
      return picked === null ? null : keepVideo(picked);
    },
    keepVideo,
    handoff: windowHandoff(
      async (file) => {
        if (file.kind === 'video') {
          const { mediaId, sha256, mime } = file;
          const clip = await client.call<CoreVideoLoad>('media.loadVideo', userId, {
            mediaId,
            sha256,
            mime,
          });
          return clip.kind === 'ready' ? clip.bytes : clip.kind;
        }
        const here = await client.call<ThumbnailState>('repair.loadThumbnail', userId, {
          kind: 'signed',
          mediaId: file.mediaId,
          sha256: file.sha256,
          mime: file.mime,
        });
        if (here.kind === 'unavailable') return 'unavailable';
        if (here.kind !== 'ready') return 'failed';
        // The core hands the window a data uri.
        return base64ToBytes(here.uri.slice(here.uri.indexOf(',') + 1));
      },
      sentFilesBridge(),
      shares,
    ),
  };
}
