// `mediaRef`, the shared payload fragment any module embeds when it attaches media. Defined once
// here and never per module.
import { z } from 'zod';

import { zLocation } from './envelope.js';
import { zMsEpoch, zSha256Hex, zUuid, zUuidV7 } from './primitives.js';

/**
 * v0 media object types (06 §3.2). `video` is deliberately ABSENT, not merely unused: 06 §1
 * defers video to v1 ("v0 ships no video capture UI, no video compression path, and no video
 * tests") and §3.2's own column reads `"image" | "signature"` with `"video"` reserved. "Reserved"
 * means the identifier is spoken for — it does not mean a v0 client accepts one. The parallel
 * `mime` column is explicit about the same split ("v1 adds `video/mp4`"), so admitting `video`
 * here while rejecting `video/mp4` in `zMediaRefMime` would let a ref through that no v0 code
 * path can render.
 *
 * NOTE the deliberate asymmetry with two neighbours that DO carry `video`, because both answer a
 * different question: `10-db §9.4`'s CHECK and `apps/server`'s `zMediaType` describe what the ROW
 * and the WIRE reserve across versions, whereas this describes what a v0 payload may CONTAIN.
 */
export const MEDIA_REF_TYPES = ['image', 'signature'] as const;
export const zMediaRefType = z.enum(MEDIA_REF_TYPES);

/** v0 mime allowlist (06 §3.2; api/03-media §3.1 enforces the same set server-side). */
export const MEDIA_REF_MIMES = ['image/jpeg', 'image/png'] as const;
export const zMediaRefMime = z.enum(MEDIA_REF_MIMES);
export type MediaRefMime = z.infer<typeof zMediaRefMime>;

/**
 * `mediaRef` (06 §3.2) — strict; unknown keys reject.
 *
 * Absent-vs-null (05 §3): `location` is ALWAYS present, explicitly null when there is no fix.
 * `.nullable()` only — `.optional()` must never appear, because a mediaRef rides INSIDE a module
 * payload that is JCS-canonicalized and Ed25519-signed (05 §2–§4), and the hash preimage has no
 * optional keys. An absent key must FAIL parse rather than be defaulted.
 *
 * `location` REUSES `zLocation` from the envelope rather than restating `{lat,lng,accuracyMeters}`
 * — mandatory on two counts. (1) §2.8: one definition. (2) `bolusi/no-float-money` allowlists
 * `z.float64()` to `packages/schemas/src/envelope.ts` AND the property names lat/lng/accuracyMeters
 * (tooling/eslint/src/index.js); retyping them here fires the rule. That the carve-out is
 * file-scoped to the envelope is precisely why the import is the only compliant route: 05 §3's
 * no-floats rule IS scoped to payloads, and mediaRef is a payload fragment — so these floats are
 * admissible here only because they are the envelope's own definition, arriving by reference.
 *
 * `userId`/`deviceId` duplicate the op envelope in v0 (capture and attach happen in one command),
 * but the ref must be self-describing: v1 flows may attach previously-captured media from a
 * different session (06 §3.2).
 *
 * Deliberately NOT enforced here: any mime↔type cross-field rule (e.g. signature ⇒ image/png per
 * 06 §2.3). 06 §3.2's table states the two columns independently, and inventing a constraint the
 * spec does not state would be a spec edit smuggled into an implementation (CLAUDE.md §4). The
 * binding that actually matters is cryptographic and is checked where it belongs: the server
 * magic-byte-sniffs the assembled bytes against the declared mime at `complete` (api/03 §3.4).
 */
export const zMediaRef = z.strictObject({
  /** The `MediaItem.id`. Client-generated at capture (06 §3.2). */
  mediaId: zUuidV7,
  /** Hash of the FINAL file bytes, post-compression (06 §2.2 step 6). */
  sha256: zSha256Hex,
  mime: zMediaRefMime,
  type: zMediaRefType,
  /** Final file size in bytes. Integer — 06 §3.2: "no floats except lat/lng/accuracyMeters". */
  sizeBytes: z.number().int().min(1),
  /** ms epoch, device clock at capture (06 §3.2). */
  capturedAt: zMsEpoch,
  location: zLocation.nullable(),
  userId: zUuid,
  deviceId: zUuid,
});
export type MediaRef = z.infer<typeof zMediaRef>;

/**
 * How every photo is made smaller before it is kept or sent, on any device: the first pass, and the
 * second where the first came out past `budgetBytes`, each from the original. Cracks and serial
 * numbers must stay readable, and a shop's uplink is slow.
 */
export const PHOTO_ENCODING = {
  passes: [
    { maxLongEdge: 1600, qualityPercent: 70 },
    { maxLongEdge: 1280, qualityPercent: 50 },
  ],
  budgetBytes: 307_200,
} as const;

/**
 * A video clip (v1: the ownership video a repair type can ask for, docs/product-scope.md "Warranty,
 * phones not collected and customer messages"). Its own ref rather than wider enums on `mediaRef`,
 * so a photo slot can never be signed with a clip in it. Phones record MP4; a counter PC's webcam
 * records WebM, which Chromium's recorder writes natively, so neither side transcodes.
 */
export const VIDEO_MIMES = ['video/mp4', 'video/webm'] as const;
export const zVideoMime = z.enum(VIDEO_MIMES);
export type VideoMime = z.infer<typeof zVideoMime>;

export const zVideoRef = zMediaRef.extend({ mime: zVideoMime, type: z.literal('video') });
export type VideoRef = z.infer<typeof zVideoRef>;

/**
 * A voice note in the staff chat (docs/product-scope.md "Internal chat"). Phones record AAC in an
 * MP4 file; a PC or a browser records Opus in WebM. Nothing transcodes it, and every phone and PC
 * plays both. Never part of a signed `mediaRef`: a voice note rides a chat message, not an op.
 */
export const AUDIO_MIMES = ['audio/mp4', 'audio/webm'] as const;
export const zAudioMime = z.enum(AUDIO_MIMES);
export type AudioMime = z.infer<typeof zAudioMime>;

/** A kept voice note. Its own ref, outside `zAnyMediaRef`: no op may carry one. */
export const zVoiceRef = zMediaRef.extend({ mime: zAudioMime, type: z.literal('audio') });
export type VoiceRef = z.infer<typeof zVoiceRef>;

/** How long one voice note may run. */
export const VOICE_NOTE_MAX_SECONDS = 300;

/**
 * A voice note's cap: five minutes of speech at the recorders' bitrate is well under 2 MB, so this
 * leaves room for a recorder that ignored the bitrate without letting a device park a song.
 */
export const AUDIO_MAX_SIZE_BYTES = 8 * 1024 * 1024;

/**
 * A document sent in the staff chat (docs/product-scope.md "Internal chat"): a PDF, an Office file
 * or plain text, kept and uploaded as it is. Never one that runs or can hold a program: no app, no
 * web page or SVG, no archive, no Office file with macros, and no old PowerPoint (ppt), whose macros
 * cannot be told from its slides. Never part of a signed `mediaRef`: it
 * rides a chat message, not an op.
 */
export const DOCUMENT_MIMES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/csv',
  'text/plain',
] as const;
export const zDocumentMime = z.enum(DOCUMENT_MIMES);
export type DocumentMime = z.infer<typeof zDocumentMime>;

/** A kept document. Its own ref, outside `zAnyMediaRef`: no op may carry one. */
export const zDocumentRef = zMediaRef.extend({ mime: zDocumentMime, type: z.literal('document') });
export type DocumentRef = z.infer<typeof zDocumentRef>;

/** A document's cap: a scanned nota or a price list of many pages, not an archive. */
export const DOCUMENT_MAX_SIZE_BYTES = 16 * 1024 * 1024;

/** Every mime a media item may have: what the pipeline stores and uploads, and the server accepts. */
export const MEDIA_MIMES = [
  ...MEDIA_REF_MIMES,
  ...VIDEO_MIMES,
  ...AUDIO_MIMES,
  ...DOCUMENT_MIMES,
] as const;
export type MediaMime = (typeof MEDIA_MIMES)[number];

/** Any signed media fragment: a photo or signature `mediaRef`, or a video clip. */
export const zAnyMediaRef = z.union([zMediaRef, zVideoRef]);
export type AnyMediaRef = z.infer<typeof zAnyMediaRef>;

/** Anything the media pipeline keeps and uploads: what an op may carry, a voice note or a document. */
export type KeptMediaRef = AnyMediaRef | VoiceRef | DocumentRef;

/** The file extension a media item is kept under, by mime. */
export const MEDIA_EXTENSION: Readonly<Record<MediaMime, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/webm': 'weba',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/csv': 'csv',
  'text/plain': 'txt',
};

/** The kinds of document a person knows apart, whichever Office version wrote the file. */
export type DocumentKind = 'pdf' | 'sheet' | 'text' | 'words' | 'slides';
export function documentKind(mime: DocumentMime): DocumentKind {
  switch (MEDIA_EXTENSION[mime]) {
    case 'xlsx':
    case 'xls':
    case 'csv':
      return 'sheet';
    case 'docx':
    case 'doc':
      return 'words';
    case 'pptx':
      return 'slides';
    case 'txt':
      return 'text';
    default:
      return 'pdf';
  }
}

/**
 * Which document a chosen file is, by the end of its name, else by the type its app gave it; null
 * for one that is not sent in chat. What it really is, its bytes say (core `isDocumentContent`).
 */
export function documentMimeOf(name: string, mime?: string | null): DocumentMime | null {
  const end = name.trim().toLowerCase();
  const named = DOCUMENT_MIMES.find((known) => end.endsWith(`.${MEDIA_EXTENSION[known]}`));
  return named ?? (typeof mime === 'string' && isDocumentMime(mime) ? mime : null);
}

// Marks a name may not hold: ones that break a path, that no screen draws, and that turn the
// reading direction, by which "nota\u202Efdp.exe" would read as a PDF.

const NOT_IN_A_NAME = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

/** A document's name, safe to save a file under, ending as its type does. */
export function documentName(name: string, mime: DocumentMime, most: number): string {
  const extension = `.${MEDIA_EXTENSION[mime]}`;
  const clean = name
    .replace(NOT_IN_A_NAME, '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .trim()
    .replace(/^\.+/, '');
  const bare = clean.toLowerCase().endsWith(extension) ? clean.slice(0, -extension.length) : clean;
  const kept = [...bare].reduce(
    (all, char) => (all.length + char.length > most - extension.length ? all : all + char),
    '',
  );
  return `${kept.trim() || 'Dokumen'}${extension}`;
}

/**
 * A video clip's cap: a 60 s ownership video at 720p is about 15 to 25 MB from a phone or a
 * webcam, so this leaves room for a high-bitrate camera without letting a device park anything.
 * The server refuses a bigger upload for good, so a device refuses to keep one.
 */
export const VIDEO_MAX_SIZE_BYTES = 48 * 1024 * 1024;

/**
 * How a browser records a clip (the PC's webcam, or a store phone's page through the handoff):
 * 720p at about 2 Mbit/s, as the phone app records, so a minute is some 15 MB. MP4 (H.264 and AAC)
 * first, the phones' own format, which every phone and PC plays back; WebM where the recorder
 * cannot. The server checks the file's header against the type.
 */
export const VIDEO_RECORDING = {
  width: 1280,
  height: 720,
  videoBitsPerSecond: 2_000_000,
  audioBitsPerSecond: 64_000,
  types: [
    { type: 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', mime: 'video/mp4' },
    { type: 'video/mp4', mime: 'video/mp4' },
    { type: 'video/webm;codecs=vp8,opus', mime: 'video/webm' },
    { type: 'video/webm', mime: 'video/webm' },
  ],
} as const satisfies {
  readonly types: readonly { readonly type: string; readonly mime: VideoMime }[];
  readonly [key: string]: unknown;
};

export function isVideoMime(mime: string): mime is VideoMime {
  return (VIDEO_MIMES as readonly string[]).includes(mime);
}

export function isAudioMime(mime: string): mime is AudioMime {
  return (AUDIO_MIMES as readonly string[]).includes(mime);
}

export function isDocumentMime(mime: string): mime is DocumentMime {
  return (DOCUMENT_MIMES as readonly string[]).includes(mime);
}

/** The one media item type each mime may be stored as, and the size cap that goes with it. */
export const MEDIA_ITEM_TYPES = ['image', 'signature', 'video', 'audio', 'document'] as const;

/**
 * What a renderer hands the media client to resolve one attachment (06 §6).
 *
 * Two arms, because an attachment is NOT always accompanied by a signed hash, and the difference
 * decides whether fetching is permissible at all:
 *
 *  - `signed` (schemaVersion 3 payloads): the `sha256` rode inside the op payload under the
 *    originating device's Ed25519 signature (05 §2), so bytes fetched from the server can be
 *    verified against it before display — the whole of 06 §6.
 *  - `legacy` (schemaVersion 1/2 payloads): an id, and NO signed hash — there never was one. Such a
 *    note is resolvable only from a local file. It must never be fetched, because there would be
 *    nothing to check the bytes against, and "shown unverified" is indistinguishable to the user
 *    from "shown verified".
 *
 * A discriminated union rather than `{mediaId, sha256: string | null}` so that "fetch these bytes
 * and trust them" has NO INHABITANT: the `legacy` arm has no `sha256` field, so a caller cannot
 * physically reach the verifying fetch without producing a hash. The type is the enforcement — not
 * a comment asking the next author to remember (CLAUDE.md §2.11).
 */
export type ThumbnailRef =
  | {
      readonly kind: 'signed';
      readonly mediaId: string;
      readonly sha256: string;
      /**
       * A picture, or a voice note, a clip or a document the same checked download fetches for its
       * player or for the app that opens it.
       */
      readonly mime: MediaMime;
    }
  | { readonly kind: 'legacy'; readonly mediaId: string };
