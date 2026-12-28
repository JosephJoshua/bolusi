// Photos sent with a question to Tanya AI (docs/ai.md, "Photos in a question"). A photo is taken or
// picked as any other, and is sent as a small copy inside the question: the file itself stays on
// this device, unattached to anything, unless the person saves work it is the receipt of.
import { ASK_ATTACHED_MAX, type AiDraft, type AskPhoto, type MediaRef } from '@bolusi/schemas';
import { useCallback, useRef, useState } from 'react';

import { useLive } from './charts.js';
import { useShare, useStaged, type PickedFile, type Places } from './chat-files.js';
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
  /** Chooses a PDF, Excel or CSV file on the device; null when the person backs out. */
  readonly pickFile?: (() => Promise<PickedFile | null>) | undefined;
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
  /** Those staged and on their way. */
  readonly held: number;
  /** What more can be added now; none while the question holds the most. */
  readonly sources: readonly ChatPhotoSource[];
  readonly add: (source: ChatPhotoSource) => void;
  /** Takes in a pasted picture; false where the device or the question has no room for it. */
  readonly paste: (picture: Blob) => boolean;
  readonly remove: (key: string) => void;
  /** One is being taken in: the question waits for it. */
  readonly reading: boolean;
  /** The last photo could not be taken in: said by the field until the next try. */
  readonly failed: boolean;
  readonly clear: () => void;
}

/** `others`: how many files the question holds beside them, of the same `places`. */
export function useChatPhotos(
  parts: ChatPhotoParts | undefined,
  places: Places,
  others: number,
): ChatPhotos {
  const share = useShare(places);
  const [staged, setStaged] = useStaged<QuestionPhoto>('assistant.photos', share);
  const keys = useRef(new Set(staged.map((photo) => photo.key)));
  // Those being taken, picked or made ready; each has its place among the most a question holds.
  const [coming, setComing] = useState(0);
  const [failed, setFailed] = useState(false);
  const live = useLive();
  // Bumped when the photos are cleared: one still being read then belongs to no question.
  const generation = useRef(0);

  const stage = useCallback(
    (source: ChatPhotoSource, take: () => Promise<CapturedMedia | null>) => {
      if (parts === undefined || !share.take()) return false;
      const asked = generation.current;
      const current = () => live.current && generation.current === asked;
      setFailed(false);
      setComing((was) => was + 1);
      let kept = false;
      void (async () => {
        const taken = await take();
        if (taken === null || !current()) return;
        const ref = taken.mediaRef;
        const sent = await parts.read(ref);
        if (!current()) return;
        if (sent === null) {
          setFailed(true);
          return;
        }
        const photo: QuestionPhoto = {
          key: ref.mediaId,
          load: () => parts.load(capturedThumbnailRef(ref)),
          own: { ref, source, sent },
        };
        kept = true;
        keys.current.add(photo.key);
        setStaged((was) => [...was, photo]);
      })()
        .catch(() => {
          if (current()) setFailed(true);
        })
        .finally(() => {
          if (!current()) return;
          setComing((was) => was - 1);
          if (!kept) share.give(1);
        });
      return true;
    },
    [live, parts, setStaged, share],
  );
  const add = useCallback(
    (source: ChatPhotoSource) => {
      const take = source === 'camera' ? parts?.capture : parts?.pick;
      if (take !== undefined) stage(source, () => take());
    },
    [parts, stage],
  );
  const remove = useCallback(
    (key: string) => {
      if (keys.current.delete(key)) share.give(1);
      setStaged((was) => was.filter((photo) => photo.key !== key));
    },
    [setStaged, share],
  );
  const clear = useCallback(() => {
    generation.current += 1;
    share.clear();
    keys.current.clear();
    setStaged(() => []);
    setComing(0);
    setFailed(false);
  }, [setStaged, share]);

  const held = staged.length + coming;
  const full = held + others >= ASK_ATTACHED_MAX;
  const keep = parts?.keep;
  return {
    staged,
    held,
    sources: full
      ? []
      : [
          ...(parts?.capture === undefined ? [] : (['camera'] as const)),
          ...(parts?.pick === undefined ? [] : (['file'] as const)),
        ],
    add,
    paste: (picture) => keep !== undefined && stage('file', () => keep(picture)),
    remove,
    reading: coming > 0,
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
 * drafted it, with the one before when that was asked back first, or with an earlier one it
 * corrects. One picked from the device's files is no receipt,
 * and of two, or for two costs, it is not known which.
 */
export function draftReceipt(
  turns: readonly {
    readonly key: string;
    readonly photos: readonly QuestionPhoto[];
    readonly askedBack: boolean;
    /** The work its answer filled in, each by what it is known by. */
    readonly work: readonly { readonly turnId: string | null; readonly draft: { kind: string } }[];
  }[],
  {
    turnId,
    draft,
  }: {
    readonly turnId: string | null;
    readonly draft: AiDraft;
  },
): MediaRef | null {
  const earlier = draft.kind === 'repair.message' ? [] : (draft.replaces ?? []);
  const answerOf = (id: string | null) =>
    turns.findIndex((turn) => turn.key === id || turn.work.some((one) => one.turnId === id));
  const at = answerOf(turnId);
  const askedOf = turns[at - 1]?.askedBack === true ? [at - 1] : [];
  const ofKind = (work: readonly { readonly draft: { kind: string } }[]): number =>
    work.filter((other) => other.draft.kind === draft.kind).length;
  if (ofKind(turns[at]?.work ?? []) > 1) return null;
  for (const one of [at, ...askedOf, ...earlier.map(answerOf)]) {
    const { photos = [], work = [] } = turns[one] ?? {};
    const [only, ...others] = photos;
    if (only === undefined) continue;
    if (ofKind(work) > 1) return null;
    return only.own?.source === 'camera' && others.length === 0 ? only.own.ref : null;
  }
  return null;
}
