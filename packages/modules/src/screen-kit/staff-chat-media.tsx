// What a sent photo, video or document can be handed to, one press each: the app or viewer that
// opens it, a place to keep it, and another app. Each fetches the file as the person who asks, and
// checks it against what its message says, so nobody hands on what they may not read.
import { formatNumber, t } from '@bolusi/i18n';
import {
  documentKind,
  type ChatDocument,
  type ChatLocation,
  type ChatPhoto,
  type ChatVideo,
  type ChatVideoTrouble,
  type DocumentMime,
} from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { LocationAccess } from './media.js';

export type StaffChatSentFile = ChatPhoto | ChatVideo | ChatDocument;
export type StaffChatHandStep = 'open' | 'save' | 'share';

/** What handing a file on came to. `opened`, `shared` and `cancelled` say nothing: it showed. */
export type StaffChatHanded =
  | 'opened'
  | 'shared'
  | 'cancelled'
  | 'savedGallery'
  | 'savedDownloads'
  | 'savedPlace'
  /** Not on the server yet, or not for this person. */
  | 'unavailable'
  /** No app here opens such a file. */
  | 'noApp'
  /** The person did not let the app save to their photos. */
  | 'denied'
  /** The phone's storage is full. */
  | 'noRoom'
  | 'failed';

/** What this device can do with a sent file. */
export interface StaffChatHandoff {
  readonly steps: (file: StaffChatSentFile) => readonly StaffChatHandStep[];
  readonly run: (step: StaffChatHandStep, file: StaffChatSentFile) => Promise<StaffChatHanded>;
}

export const HAND_LABEL = {
  open: 'auth.chat.media.open',
  save: 'auth.chat.media.save',
  share: 'auth.chat.media.share',
} as const satisfies Record<StaffChatHandStep, string>;

function handedText(
  step: StaffChatHandStep,
  outcome: StaffChatHanded,
  file: StaffChatSentFile,
): string | null {
  switch (outcome) {
    case 'opened':
    case 'shared':
    case 'cancelled':
      return null;
    case 'savedGallery':
      return t('auth.chat.media.savedGallery');
    case 'savedDownloads':
      return t('auth.chat.media.savedDownloads');
    case 'savedPlace':
      return t('auth.chat.media.savedPlace');
    case 'unavailable':
      return t('auth.chat.media.unavailable');
    case 'noApp':
      return t('auth.chat.media.noApp');
    case 'denied':
      // Photos and clips go to the gallery, a document to Unduhan.
      return t(
        file.kind === 'file' ? 'auth.chat.media.saveDeniedFile' : 'auth.chat.media.saveDenied',
      );
    case 'noRoom':
      return t('auth.chat.media.noRoom');
    case 'failed':
      return step === 'open'
        ? t('auth.chat.media.openFailed')
        : step === 'save'
          ? t('auth.chat.media.saveFailed')
          : t('auth.chat.media.shareFailed');
  }
}

export interface StaffChatHand {
  readonly steps: readonly StaffChatHandStep[];
  /** The step under way; a second press waits for it. */
  readonly busy: StaffChatHandStep | null;
  /** What the last press came to, in words; null where it needs none. */
  readonly note: {
    readonly text: string;
    readonly failed: boolean;
    /** Only the phone's settings let it be saved. */
    readonly denied: boolean;
  } | null;
  readonly press: (step: StaffChatHandStep) => void;
}

/** One sent file's buttons. What went wrong stays said until the next press or another file. */
export function useStaffChatHand(
  handoff: StaffChatHandoff | undefined,
  file: StaffChatSentFile | null,
): StaffChatHand {
  const [busy, setBusy] = useState<StaffChatHandStep | null>(null);
  const [note, setNote] = useState<StaffChatHand['note']>(null);
  const running = useRef(false);
  const id = file?.mediaId ?? null;
  const shown = useRef(id);
  useEffect(() => {
    shown.current = id;
    setNote(null);
    return () => {
      shown.current = null;
    };
  }, [id]);
  const press = useCallback(
    (step: StaffChatHandStep) => {
      if (running.current || handoff === undefined || file === null) return;
      running.current = true;
      setBusy(step);
      setNote(null);
      handoff
        .run(step, file)
        .catch((): StaffChatHanded => 'failed')
        .then((outcome) => {
          running.current = false;
          setBusy(null);
          if (shown.current !== file.mediaId) return;
          const text = handedText(step, outcome, file);
          setNote(
            text === null
              ? null
              : {
                  text,
                  failed: !outcome.startsWith('saved'),
                  denied: outcome === 'denied',
                },
          );
        })
        .catch(() => undefined);
    },
    [file, handoff],
  );
  return { steps: file === null ? [] : (handoff?.steps(file) ?? []), busy, note, press };
}

/** Why a chosen document or video is not with the message. */
export type StaffChatFileTrouble =
  | 'tooLarge'
  | 'notKept'
  /** A kind of file the chat does not send. */
  | 'notAllowed'
  /** It is not what its name says, or it holds a program. */
  | 'notWhole'
  | StaffChatVideoTrouble;
export type StaffChatVideoTrouble = ChatVideoTrouble | 'videoNotKept';
/** What choosing a saved video came to; null when the person chose none. */
export type StaffChatPickedVideo = ChatVideo | StaffChatVideoTrouble | null;

/** That, in words. `computer`: a PC takes the clips its browser plays too. */
export function fileTroubleText(trouble: StaffChatFileTrouble, computer = false): string {
  switch (trouble) {
    case 'tooLarge':
      return t('auth.chat.file.tooLarge');
    case 'notKept':
      return t('auth.chat.file.notKept');
    case 'notAllowed':
      return t('auth.chat.file.notAllowed');
    case 'notWhole':
      return t('auth.chat.file.notWhole');
    case 'videoTooLong':
      return t('auth.chat.video.tooLong');
    case 'videoTooLarge':
      return t('auth.chat.video.tooLarge');
    case 'notVideo':
      return computer ? t('auth.chat.video.notPc') : t('auth.chat.video.notVideo');
    case 'videoNotKept':
      return t('auth.chat.video.failed');
  }
}

/** A document's kind as a person knows it: "Excel", "Word", "CSV". */
export function documentKindName(mime: DocumentMime): string {
  if (mime === 'text/csv') return t('auth.chat.file.kind.csv');
  return t(`auth.chat.file.kind.${documentKind(mime)}`);
}

/** How long one try to find the place takes at most. */
const PLACE_WAIT_MS = 15_000;
/** A place surer than this is not said to be rough. */
const PLACE_ROUGH_METRES = 100;

export type StaffChatPlace =
  | { readonly kind: 'finding' }
  | { readonly kind: 'found'; readonly place: ChatLocation; readonly rough: boolean }
  /** No leave to read it, location switched off, or no place came in time. */
  | { readonly kind: 'denied' | 'off' | 'none' };

/** How sure a place is, in words: "Bisa meleset sekitar 12 meter". */
export function accuracyText(accuracyMeters: number): string {
  const metres = Math.max(1, Math.round(accuracyMeters));
  return metres < 1000
    ? t('auth.chat.location.accuracy', { metres: formatNumber(metres) })
    : t('auth.chat.location.accuracyKm', { km: formatNumber(Math.round(metres / 100) / 10) });
}

/**
 * Where the person is, looked for once as the question opens (`asking`) and again when asked. It is
 * read at that moment and never followed, and goes nowhere until they send it.
 */
export function useStaffChatPlace(
  access: LocationAccess | undefined,
  asking: boolean,
): { readonly at: StaffChatPlace; readonly again: () => void } {
  const [at, setAt] = useState<StaffChatPlace>({ kind: 'finding' });
  const asked = useRef(0);
  const again = useCallback(() => {
    asked.current += 1;
    const mine = asked.current;
    const say = (next: StaffChatPlace): void => {
      if (asked.current === mine) setAt(next);
    };
    setAt({ kind: 'finding' });
    if (access === undefined) {
      say({ kind: 'none' });
      return;
    }
    access
      .ask()
      .then(async (leave) => {
        if (leave !== 'granted') return say({ kind: leave });
        const fix = await access.fix(PLACE_WAIT_MS);
        if (fix === null) return say({ kind: 'none' });
        // Nothing above zero: the phone could not say how sure it is.
        const accuracyMeters =
          fix.accuracyMeters <= 0 ? 100_000 : Math.min(100_000, fix.accuracyMeters);
        return say({
          kind: 'found',
          place: { lat: fix.lat, lng: fix.lng, accuracyMeters },
          rough: accuracyMeters > PLACE_ROUGH_METRES,
        });
      })
      .catch(() => say({ kind: 'none' }));
  }, [access]);
  useEffect(() => {
    if (asking) again();
    return () => {
      asked.current += 1;
    };
  }, [again, asking]);
  return { at, again };
}
