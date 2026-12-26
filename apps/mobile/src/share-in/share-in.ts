// What another app shares into Bolusi, on its way to a chat: sorted into what the chat sends and
// what it does not, then kept and sent once the person has chosen the chats. Until they press
// "Kirim" nothing of it is kept, only the copies the port holds, which it deletes after.
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import type { DocumentKeeping, VideoKeeping } from '@bolusi/device/media/client';
import { t } from '@bolusi/i18n';
import {
  CHAT_BODY_MAX,
  CHAT_FILE_NAME_MAX,
  CHAT_MEDIA_MAX,
  chatVideoTrouble,
  DOCUMENT_MAX_SIZE_BYTES,
  documentMimeOf,
  documentName,
  VIDEO_MAX_SIZE_BYTES,
  type ChatAttachment,
  type ChatPhoto,
  type ChatVideoTrouble,
  type DocumentMime,
} from '@bolusi/schemas';

/** One shared file, copied where only this app reads it. */
export interface SharedPiece {
  readonly uri: string;
  /** What the app it came from calls it; null where it does not say. */
  readonly name: string | null;
  readonly mime: string | null;
}

export interface SharedIn {
  /** New for each share. */
  readonly id: string;
  readonly text: string;
  readonly pieces: readonly SharedPiece[];
  /** Names of those that could not be read (null: unnamed). */
  readonly unread: readonly (string | null)[];
  /** Those too big to copy, each with the limit it is over: its own, or that of all together. */
  readonly tooBig: readonly {
    readonly name: string | null;
    readonly most: number;
    readonly together: boolean;
  }[];
  /** More was shared than goes out at once: the rest was never copied. */
  readonly leftOut: boolean;
}

/** How many files one share brings at most. */
export const SHARED_MOST = CHAT_MEDIA_MAX;
/** How much one share copies at most: three of the biggest videos. */
export const SHARED_TOTAL_BYTES = 3 * VIDEO_MAX_SIZE_BYTES;

/** How much of a shared file is copied at most: a photo is made small later, so it has a clip's room. */
export const sharedMostBytes = (name: string | null, mime: string | null): number =>
  documentMimeOf(name ?? '', mime) === null ? VIDEO_MAX_SIZE_BYTES : DOCUMENT_MAX_SIZE_BYTES;

/** Whether "words" are really the address of a file, which nobody is to be sent. */
export const isFileAddress = (words: string): boolean => /^\s*(content|file):\/\//i.test(words);

/** What hears the shares. Bound to the native side at index.ts. */
export interface ShareInPort {
  /** Hears the share that opened the app, if one did, and each one after it. */
  readonly subscribe: (heard: (share: SharedIn) => void) => () => void;
  readonly sizeOf: (uri: string) => Promise<number>;
  /** How long a clip runs, by its own file; null where that cannot be read. */
  readonly lengthOf: (uri: string) => Promise<number | null>;
  /** The clip as every phone plays it, written anew where it has to be; null where it cannot be. */
  readonly playable: (uri: string) => Promise<string | null>;
  /** The phone has too little room left to keep anything more. */
  readonly full: () => boolean;
  /** Deletes the copies of a share. */
  readonly drop: (share: SharedIn) => void;
}

export type ReadyPiece =
  | { readonly kind: 'photo'; readonly uri: string }
  | {
      readonly kind: 'video';
      readonly uri: string;
      readonly name: string;
      readonly durationMs: number;
    }
  | {
      readonly kind: 'file';
      readonly uri: string;
      readonly name: string;
      readonly mime: DocumentMime;
      readonly sizeBytes: number;
    };

export interface ReadyShare {
  readonly text: string;
  readonly pieces: readonly ReadyPiece[];
  /** What does not go along, each with its reason. */
  readonly refused: readonly string[];
}

const MB = 1024 * 1024;
const PHOTO = /^image\/(?!svg)/;
const PHOTO_NAME = /\.(jpe?g|png|webp|heic|heif)$/i;
// An iPhone's MOV holds what an MP4 does.
const CLIP = new Set(['video/mp4', 'video/quicktime', 'video/x-m4v']);
const CLIP_NAME = /\.(mp4|m4v|mov)$/i;

const plainName = (name: string | null): string => name?.trim() || t('auth.chat.file.name');

const refusedType = (name: string | null): string =>
  name === null
    ? t('auth.chat.shareIn.refusedTypePlain')
    : t('auth.chat.shareIn.refusedType', { name });
const refusedSize = (name: string | null, most: number): string =>
  t('auth.chat.shareIn.refusedSize', { name: plainName(name), size: Math.floor(most / MB) });
const refusedLong = (name: string | null): string =>
  t('auth.chat.shareIn.refusedLong', { name: plainName(name) });
const refusedUnread = (name: string | null): string =>
  t('auth.chat.shareIn.refusedUnread', { name: plainName(name) });

const refusedFormat = (name: string | null): string =>
  t('auth.chat.shareIn.refusedFormat', { name: plainName(name) });

function refusedClip(trouble: ChatVideoTrouble, name: string | null): string {
  if (trouble === 'videoTooLong') return refusedLong(name);
  return trouble === 'videoTooLarge' ? refusedSize(name, VIDEO_MAX_SIZE_BYTES) : refusedType(name);
}

/** What a share is read by. */
export type ShareReader = Pick<ShareInPort, 'sizeOf' | 'lengthOf' | 'playable' | 'full'>;

async function readyPiece(piece: SharedPiece, port: ShareReader): Promise<ReadyPiece | string> {
  const { uri, name } = piece;
  const mime = piece.mime?.toLowerCase() ?? '';
  if (PHOTO.test(mime) || (mime === '' && PHOTO_NAME.test(name ?? ''))) {
    return { kind: 'photo', uri };
  }
  if (mime.startsWith('video/') || CLIP_NAME.test(name ?? '')) {
    if (!CLIP.has(mime) && !CLIP_NAME.test(name ?? '')) return refusedType(name);
    const durationMs = await port.lengthOf(uri);
    // Its length first: a long one is not written anew for nothing, and its size is the new one's.
    const tooLong = chatVideoTrouble({ mime: 'video/mp4', sizeBytes: 1, durationMs });
    if (tooLong !== null || durationMs === null) return refusedClip(tooLong ?? 'notVideo', name);
    const clip = await port.playable(uri).catch(() => null);
    if (clip === null) return refusedFormat(name);
    const sizeBytes = await port.sizeOf(clip);
    const trouble = chatVideoTrouble({ mime: 'video/mp4', sizeBytes, durationMs });
    if (trouble !== null) return refusedClip(trouble, name);
    return { kind: 'video', uri: clip, name: name ?? t('auth.chat.video.name'), durationMs };
  }
  const document = documentMimeOf(name ?? '', mime);
  if (document === null) return refusedType(name);
  const sizeBytes = await port.sizeOf(uri);
  if (sizeBytes > DOCUMENT_MAX_SIZE_BYTES) return refusedSize(name, DOCUMENT_MAX_SIZE_BYTES);
  return {
    kind: 'file',
    uri,
    name: documentName(name ?? '', document, CHAT_FILE_NAME_MAX),
    mime: document,
    sizeBytes,
  };
}

/** What of a share the chat sends. Never rejects: a file that cannot be read says so. */
export async function readyShare(share: SharedIn, port: ShareReader): Promise<ReadyShare> {
  const pieces: ReadyPiece[] = [];
  const full = share.unread.length > 0 && port.full();
  const refused: string[] = [
    ...(full ? [t('auth.chat.media.noRoom')] : share.unread.map(refusedUnread)),
    ...share.tooBig.map(({ name, most, together }) =>
      together
        ? t('auth.chat.shareIn.refusedTotal', {
            name: plainName(name),
            size: Math.floor(most / MB),
          })
        : refusedSize(name, most),
    ),
  ];
  for (const piece of share.pieces) {
    const ready = await readyPiece(piece, port).catch(() => refusedUnread(piece.name));
    if (typeof ready === 'string') refused.push(ready);
    else pieces.push(ready);
  }
  if (share.leftOut) refused.push(t('auth.chat.shareIn.refusedMany', { count: SHARED_MOST }));
  return { text: share.text.trim().slice(0, CHAT_BODY_MAX), pieces, refused };
}

/** What is known of a share so far. */
export interface ShareProgress {
  readonly ready: Promise<ReadyShare>;
  readonly kept: Map<ReadyPiece, Promise<ChatAttachment | string>>;
  /** What the person has written with it and the chats they have ticked; null words: as shared. */
  words: string | null;
  chosen: ReadonlySet<string>;
}

const progress = new WeakMap<SharedIn, ShareProgress>();

/**
 * How far a share has come, by the share itself: the screen goes at a lock and comes back after the
 * PIN, while keeping a piece takes its copy, which can then not be read a second time.
 */
export function shareProgress(share: SharedIn, port: ShareReader): ShareProgress {
  const known = progress.get(share);
  if (known !== undefined) return known;
  const begun: ShareProgress = {
    ready: readyShare(share, port),
    kept: new Map(),
    words: null,
    chosen: new Set(),
  };
  progress.set(share, begun);
  return begun;
}

/** Keeps a ready piece as the signed-in person's own, as its picker in a chat would. */
export interface ShareKeeper {
  readonly photo: (uri: string) => Promise<ChatPhoto>;
  readonly video: (clip: {
    readonly uri: string;
    readonly durationMs: number;
  }) => Promise<VideoKeeping>;
  readonly file: (file: {
    readonly uri: string;
    readonly mime: DocumentMime;
  }) => Promise<DocumentKeeping>;
}

async function keep(
  piece: ReadyPiece,
  keeper: ShareKeeper,
  failed: () => string,
): Promise<ChatAttachment | string> {
  if (piece.kind === 'photo') return keeper.photo(piece.uri);
  if (piece.kind === 'video') {
    const kept = await keeper.video(piece);
    if (typeof kept !== 'string') return { kind: 'video', ...kept };
    return kept === 'videoNotKept' ? failed() : refusedClip(kept, piece.name);
  }
  const kept = await keeper.file(piece);
  if (typeof kept !== 'string') return { kind: 'file', ...kept, name: piece.name };
  if (kept === 'tooLarge') return refusedSize(piece.name, DOCUMENT_MAX_SIZE_BYTES);
  return kept === 'notWhole' ? t('auth.chat.file.notWhole') : failed();
}

/**
 * Sends a share to the chosen chats: its photos in one message, each video and document in one of
 * its own, the words with the first. All of it goes or none: a file that cannot be kept is said and
 * nothing is sent. `kept` holds what an earlier try kept or is still keeping, since keeping one takes its copy.
 */
export async function sendShare({
  chat,
  keeper,
  pieces,
  words,
  conversationIds,
  kept,
  full,
  goesOn,
}: {
  readonly chat: Pick<ChatController, 'send'>;
  readonly keeper: ShareKeeper;
  readonly pieces: readonly ReadyPiece[];
  readonly words: string;
  readonly conversationIds: readonly string[];
  readonly kept: ShareProgress['kept'];
  readonly full: ShareReader['full'];
  /** False once the person let it go: nothing is sent then, and the answer is null. */
  readonly goesOn: () => boolean;
}): Promise<
  { readonly sent: true } | { readonly refused: ReadyPiece; readonly why: string } | null
> {
  const failed = (): string =>
    t(full() ? 'auth.chat.media.noRoom' : 'auth.chat.shareIn.keepFailed');
  const all: ChatAttachment[] = [];
  for (const piece of pieces) {
    const keeping = kept.get(piece) ?? keep(piece, keeper, failed).catch(failed);
    kept.set(piece, keeping);
    const one = await keeping;
    if (typeof one === 'string') {
      kept.delete(piece);
      return { refused: piece, why: one };
    }
    all.push(one);
  }
  if (!goesOn()) return null;
  const photos = all.filter((one) => one.kind === 'image');
  const messages = [
    ...(photos.length === 0 ? [] : [photos]),
    ...all.filter((one) => one.kind !== 'image').map((one) => [one]),
  ];
  const body = words.trim();
  for (const conversationId of conversationIds) {
    if (messages.length === 0) chat.send(conversationId, body);
    messages.forEach((media, at) => chat.send(conversationId, at === 0 ? body : '', null, media));
  }
  return { sent: true };
}
