// The intake's photos while they are taken: each angle's photo is kept in the background and joins
// the draft by itself, so the counter goes on with the next photo or the next field meanwhile. Both
// apps' intake screens read from here what is still on its way, and save only once it has arrived.
import { useEffect, useRef, useState } from 'react';

import type { useCapture } from '../screen-kit/index.js';
import type { IntakeDraft, IntakeProblem } from './flows.js';
import type { IntakeOption } from './intake-options.js';
import type { RepairKey } from './i18n.js';
import { optionLabel } from './labels.js';
import { useRepairRuntime } from './runtime.js';

/** Being kept here; taken on a paired phone and not here yet; or not kept, to take again. */
export type PhotoProgress = 'saving' | 'waiting' | 'failed';

export const PHOTO_PROGRESS_KEY: Readonly<Record<PhotoProgress, RepairKey>> = {
  saving: 'repair.photo.saving',
  waiting: 'repair.photo.waiting',
  failed: 'repair.photo.failed',
};

export interface IntakePhotos {
  readonly progress: ReadonlyMap<string, PhotoProgress>;
  /** Some are still owed by the paired phone: the servisan cannot be saved without them. */
  readonly waiting: boolean;
  /** Angles with no photo and none on its way, in the order the counter walks round the phone. */
  readonly missing: readonly IntakeOption[];
  /** Opens the camera for these, one after another. */
  readonly take: (angles: readonly IntakeOption[]) => void;
  /**
   * Whether the save may go on now. While photos are still being kept it may not: `resume` is
   * called once they are, with `holding` true until then.
   */
  readonly settled: () => boolean;
  readonly holding: boolean;
}

/** What blocks the photos step, by what is still on its way rather than by the draft alone. */
export function withPhotoProgress(
  problems: readonly IntakeProblem[],
  photos: Pick<IntakePhotos, 'missing' | 'waiting'>,
): IntakeProblem[] {
  const left = problems.filter((problem) => problem !== 'photos' || photos.missing.length > 0);
  return photos.waiting ? [...left, 'photosComing'] : left;
}

export function useIntakePhotos({
  draft,
  angles,
  setDraft,
  media,
  resume,
}: {
  readonly draft: IntakeDraft;
  readonly angles: readonly IntakeOption[];
  readonly setDraft: (change: (draft: IntakeDraft) => IntakeDraft) => void;
  readonly media: ReturnType<typeof useCapture>;
  readonly resume: () => void;
}): IntakePhotos {
  const { capturePhotos } = useRepairRuntime();
  const [progress, setProgress] = useState<ReadonlyMap<string, PhotoProgress>>(new Map());
  const [holding, setHolding] = useState(false);
  /** The last take of each angle: an earlier one that is kept later changes nothing. */
  const latest = useRef(new Map<string, Promise<unknown>>());
  const gone = useRef<AbortController | null>(null);
  useEffect(() => {
    const leaving = new AbortController();
    gone.current = leaving;
    return () => leaving.abort();
  }, []);

  const mark = (key: string, next: PhotoProgress | null): void =>
    setProgress((current) => {
      const changed = new Map(current);
      if (next === null) changed.delete(key);
      else changed.set(key, next);
      return changed;
    });

  const take = (asked: readonly IntakeOption[]): void => {
    const shots = asked.map((angle) => ({
      key: angle.id,
      title: optionLabel('photoAngles', angle),
    }));
    void media.capture(() =>
      capturePhotos(
        shots,
        (key, kept, from) => {
          latest.current.set(key, kept);
          mark(key, from === 'here' ? 'saving' : 'waiting');
          const last = (): boolean => latest.current.get(key) === kept;
          kept.then(
            (photo) => {
              if (!last()) return;
              if (photo !== null) {
                setDraft((current) => ({
                  ...current,
                  photos: { ...current.photos, [key]: photo.mediaRef },
                }));
              }
              mark(key, null);
            },
            () => {
              if (last()) mark(key, 'failed');
            },
          );
        },
        gone.current?.signal,
      ),
    );
  };

  const saving = [...progress.values()].includes('saving');
  const go = useRef(resume);
  go.current = resume;
  const missing = angles.filter(({ id }) => {
    const state = progress.get(id);
    return draft.photos[id] === undefined && (state === undefined || state === 'failed');
  });
  /** A new take was not kept while the photo it was to replace still is. */
  const replacing = missing.length === 0 && [...progress.values()].includes('failed');
  useEffect(() => {
    if (!holding || saving) return;
    setHolding(false);
    // Said on its tile: whether the old photo will do is for the person to decide.
    if (!replacing) go.current();
  }, [holding, saving, replacing]);

  return {
    progress,
    waiting: [...progress.values()].includes('waiting'),
    missing,
    take,
    settled: () => {
      if (saving) setHolding(true);
      return !saving;
    },
    holding,
  };
}
