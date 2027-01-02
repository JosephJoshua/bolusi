// Evidence capture for module screens (06 §2). The platform owns the camera and the signature pad;
// a screen asks for one and gets back the signed `mediaRef` its command will carry, or `null` when
// the user backed out. A failure rejects; `null` is only ever a cancel.
import type { Location, MediaRef, ThumbnailRef, VideoMime, VideoRef } from '@bolusi/schemas';

/**
 * What a capture hands back: the whole `mediaRef`, not just the id. The op's signed payload is the
 * only tamper-evident place the hash can live (05 §2), so every other device verifies against it.
 */
export interface CapturedMedia {
  readonly mediaRef: MediaRef;
}

/** Already-localized copy for the capture screen, so the user knows which shot is being asked for. */
export interface CaptureRequest {
  readonly title: string;
  /**
   * Which camera opens: the back one (the default, for a phone or a nota) or the one facing the
   * person holding the device (a photo of themselves at "Absen"). A PC has one camera, and takes
   * no saved picture for a photo of the person themselves.
   */
  readonly facing?: 'back' | 'front' | undefined;
  /** Already-localized: what to do instead on a PC with no camera to take it with. */
  readonly otherwise?: string | undefined;
  /** Picks a logo: small, and a see-through one stays so. Any other picture is kept legible. */
  readonly logo?: true | undefined;
}

/** Open the in-app camera (06 §2.1). */
export type PhotoCapture = (request?: CaptureRequest) => Promise<CapturedMedia | null>;

/** One photo of several asked for together: the screen's name for it and its localized title. */
export interface PhotoShot {
  readonly key: string;
  readonly title: string;
}

/**
 * Takes several photos in a row: the camera stays open and moves on to the next by itself. Each
 * photo is handed to `taken` the moment it is taken, as the promise of it being kept (null when it
 * was let go, a rejection when it could not be kept), so the person goes on meanwhile; a shot taken
 * again is handed over again. `phone`: not taken yet, a paired phone is still at it. Resolves when
 * the camera closes, with photos still on their way. `signal` lets go of those the phone still owes.
 */
export type PhotosCapture = (
  shots: readonly PhotoShot[],
  taken: (key: string, kept: Promise<CapturedMedia | null>, from: 'here' | 'phone') => void,
  signal?: AbortSignal,
) => Promise<void>;

/** Several photos with a camera that opens for one at a time; backing out of one ends them. */
export const onePhotoAtATime =
  (capturePhoto: PhotoCapture): PhotosCapture =>
  async (shots, taken) => {
    for (const { key, title } of shots) {
      const photo = await capturePhoto({ title });
      if (photo === null) return;
      taken(key, Promise.resolve(photo), 'here');
    }
  };

/** What a code scan is for: which codes end it, and the line that says what to aim at. */
export interface ScanRequest {
  /** A code this returns false for is passed over and the camera keeps looking. */
  readonly accept?: (code: string) => boolean;
  /** Already-localized. */
  readonly hint?: string;
  /** What a typed code `accept` refuses is told, saying what to type instead. Already-localized. */
  readonly refused?: string;
  /** The code is digits only (an IMEI): typing opens the number pad. */
  readonly digits?: boolean;
  /**
   * The code may also be read from printed text (the IMEI printed under a box's barcode): the
   * scanner then offers to read the text in view, on this device. Absent ⇒ codes only.
   */
  readonly fromText?: ScanTextRead;
}

/** How a scan takes its code from text read off the camera. */
export interface ScanTextRead {
  /** The code in the lines read, top to bottom; undefined when they hold none. */
  readonly pick: (lines: readonly string[]) => string | undefined;
  /** The button that reads the text, naming what it reads ("Baca angka IMEI"). Already-localized. */
  readonly label: string;
  /** What the person is told when the text read holds no code, saying what to aim at. Already-localized. */
  readonly missing: string;
}

/**
 * Open the in-app code scanner: the first code read (and accepted) ends it, `null` is a cancel.
 * Nothing is stored, so no media ref comes back.
 */
export type ScanCode = (request?: ScanRequest) => Promise<string | null>;

/** Open the in-app signature pad (06 §2.3). */
export type SignatureCapture = (request: CaptureRequest) => Promise<CapturedMedia | null>;

/** A recorded clip: its signed ref, like a photo's. */
export interface CapturedVideo {
  readonly videoRef: VideoRef;
  /** How long it runs, as the recorder timed it; null where the recorder did not say. */
  readonly durationMs: number | null;
}

/** Open the in-app video recorder, for at most `maxMs`. `null` is only ever a cancel. */
export type VideoCapture = (
  request: CaptureRequest & {
    readonly maxMs: number;
    /** Already-localized: what the clip must show, read out before recording. */
    readonly hint: string;
  },
) => Promise<CapturedVideo | null>;

/** A stored clip as the platform resolves it: its hash rode in the signed op (06 §6). */
export interface VideoMediaRef {
  readonly mediaId: string;
  readonly sha256: string;
  readonly mime: VideoMime;
}

/**
 * Play a stored clip full screen; resolves when the viewer closes it. The platform shows its own
 * loading, not-here-yet and failed states.
 */
export type VideoPlayback = (ref: VideoMediaRef, request: CaptureRequest) => Promise<void>;

/** A just-captured photo shown before its command runs; the ref carries the signed hash already. */
export function capturedThumbnailRef(ref: MediaRef): ThumbnailRef {
  return { kind: 'signed', mediaId: ref.mediaId, sha256: ref.sha256, mime: ref.mime };
}

/**
 * Where the device is, asked for only where a feature needs it ("Absen"): the runtime stamps the
 * device's best fix on every op, and this makes that fix fresh. Absent on a device with no location
 * (a PC), where everything is recorded without one.
 */
export interface LocationAccess {
  /** Ask the person, in context, to let the app read the device's location. */
  ask(): Promise<'granted' | 'denied' | 'off'>;
  /** Wait at most `timeoutMs` for a fresh fix, which the next op then carries; null when none came. */
  fix(timeoutMs: number): Promise<Location | null>;
}
