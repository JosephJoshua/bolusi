// Photos sent with a question to Tanya AI (docs/ai.md, "Photos in a question"). A photo is taken or
// picked as any other, and is sent as a small copy inside the question: the file itself stays on
// this device, unattached to anything, unless the person saves work it is the receipt of.
import { ASK_PHOTOS_MAX, type AiDraft, type AskPhoto, type MediaRef } from '@bolusi/schemas';
import { useCallback, useRef, useState } from 'react';

import { useLive } from './charts.js';
import { capturedThumbnailRef, type CapturedMedia, type PhotoCapture } from './media.js';
import { useThumbnailState, type ThumbnailLoader, type ThumbnailState } from './thumbnail.js';

export type ChatPhotoSource = 'camera' | 'file';

/** What the device gives Tanya AI for photos; a part it lacks is absent and not offered. */
export interface ChatPhotoParts {
  /** The camera. */
  readonly capture?: PhotoCapture | undefined;
  /** A picture already on the device. */
  readonly pick?: PhotoCapture | undefined;
  /** Keeps a picture pasted into the page. */
  readonly keep?: ((picture: Blob) => Promise<CapturedMedia>) | undefined;
  /** A photo just taken or picked, to show. */
  readonly load: ThumbnailLoader;
  /** The same photo as it is sent; null when it cannot be read. */
  readonly read: (photo: MediaRef) => Promise<AskPhoto | null>;
}

/** A photo of a question, in this conversation or one opened again. */
export interface QuestionPhoto {
  readonly key: string;
  readonly load: () => Promise<ThumbnailState>;
  /** Taken or picked on this device since the page opened; null for one read from the server. */
  readonly own: {
    readonly ref: MediaRef;
    readonly source: ChatPhotoSource;
    readonly sent: AskPhoto;
  } | null;
}

/** The photos waiting to go with the next question. */
export interface ChatPhotos {
  readonly staged: readonly QuestionPhoto[];
  /** What more can be added now; none while the question holds the most. */
  readonly sources: readonly ChatPhotoSource[];
  readonly add: (source: ChatPhotoSource) => void;
  /** Takes in a pasted picture; false where the device or the question has no room for it. */
  readonly paste: (picture: Blob) => boolean;
  readonly remove: (key: string) => void;
  /** One is being made ready to send. */
  readonly reading: boolean;
  /** The last photo could not be taken in: said by the field until the next try. */
  readonly failed: boolean;
  readonly clear: () => void;
}

export function useChatPhotos(parts: ChatPhotoParts | undefined): ChatPhotos {
  const [staged, setStaged] = useState<readonly QuestionPhoto[]>([]);
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = useLive();
  // Bumped when the photos are cleared: one still being read then belongs to no question.
  const generation = useRef(0);

  const stage = useCallback(
    (source: ChatPhotoSource, take: () => Promise<CapturedMedia | null>) => {
      if (parts === undefined) return;
      const asked = generation.current;
      const current = () => live.current && generation.current === asked;
      setFailed(false);
      void (async () => {
        const taken = await take();
        if (taken === null || !current()) return;
        setReading(true);
        const ref = taken.mediaRef;
        const sent = await parts.read(ref);
        if (!current()) return;
        setReading(false);
        if (sent === null) {
          setFailed(true);
          return;
        }
        const photo: QuestionPhoto = {
          key: ref.mediaId,
          load: () => parts.load(capturedThumbnailRef(ref)),
          own: { ref, source, sent },
        };
        setStaged((was) => (was.length >= ASK_PHOTOS_MAX ? was : [...was, photo]));
      })().catch(() => {
        if (!current()) return;
        setReading(false);
        setFailed(true);
      });
    },
    [live, parts],
  );
  const add = useCallback(
    (source: ChatPhotoSource) => {
      const take = source === 'camera' ? parts?.capture : parts?.pick;
      if (take !== undefined) stage(source, () => take());
    },
    [parts, stage],
  );
  const remove = useCallback(
    (key: string) => setStaged((was) => was.filter((photo) => photo.key !== key)),
    [],
  );
  const clear = useCallback(() => {
    generation.current += 1;
    setStaged([]);
    setReading(false);
    setFailed(false);
  }, []);

  const full = staged.length >= ASK_PHOTOS_MAX || reading;
  const keep = parts?.keep;
  return {
    staged,
    sources: full
      ? []
      : [
          ...(parts?.capture === undefined ? [] : (['camera'] as const)),
          ...(parts?.pick === undefined ? [] : (['file'] as const)),
        ],
    add,
    paste: (picture) => {
      if (keep === undefined || full) return false;
      stage('file', () => keep(picture));
      return true;
    },
    remove,
    reading,
    failed,
    clear,
  };
}

/** A photo of a question as far as it is here. */
export function useQuestionPhoto(photo: QuestionPhoto): ThumbnailState {
  return useThumbnailState(photo.load, { kind: 'legacy', mediaId: photo.key });
}

/** The photos of a question opened again, each read from the server as it is shown. */
export function keptPhotos(
  ids: readonly string[],
  read: (photoId: string) => Promise<string | null>,
): readonly QuestionPhoto[] {
  return ids.map((id) => ({
    key: id,
    load: async () => {
      const uri = await read(id);
      return uri === null ? { kind: 'unavailable' } : { kind: 'ready', uri };
    },
    own: null,
  }));
}

/**
 * The photo a drafted cost can be saved with: the one taken by the camera with the question that
 * drafted it, or with an earlier one it corrects. One picked from the device's files is no receipt,
 * and of two it is not known which.
 */
export function draftReceipt(
  turns: readonly { readonly key: string; readonly photos: readonly QuestionPhoto[] }[],
  {
    turnId,
    draft,
  }: {
    readonly turnId: string | null;
    readonly draft: AiDraft;
  },
): MediaRef | null {
  const earlier = draft.kind === 'repair.message' ? [] : (draft.replaces ?? []);
  for (const id of [turnId, ...earlier]) {
    const photos = turns.find(({ key }) => key === id)?.photos ?? [];
    const [only, ...others] = photos;
    if (only === undefined) continue;
    return only.own?.source === 'camera' && others.length === 0 ? only.own.ref : null;
  }
  return null;
}
