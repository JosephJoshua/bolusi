/** Which page of Latihan is shown, and how a lesson ends: the same for the phone and the PC. */
import { useEffect, useMemo, useRef, useState } from 'react';

import { tn } from './i18n.js';
import {
  endsStage,
  LESSON_CHAPTER,
  type LessonProgress,
  outcomeOf,
  type Lesson,
  type LessonChapter,
  type Saved,
  lessonAfter,
} from './lesson.js';
import { lessonsHere } from './lessons.js';
import { useMyPractice, type PracticePort } from './practice-marks.js';
import type { PracticeStart } from './start.js';

export type LessonPage =
  | { readonly kind: 'list' }
  | { readonly kind: 'intro' | 'missed'; readonly lesson: Lesson }
  | { readonly kind: 'done'; readonly lesson: Lesson; readonly saved: Saved }
  /** The made-up store, for a lesson or to do anything. */
  | { readonly kind: 'store'; readonly lesson: Lesson | null };

export interface LessonPages {
  readonly page: LessonPage;
  /** This device's own work, and on someone's own phone the store's after it. */
  readonly lessons: readonly Lesson[];
  /** Those of the lessons that are done at the store, on someone's own phone. */
  readonly atStore: readonly Lesson[];
  /** The lessons this person has done, now or before. */
  readonly finished: ReadonlySet<string>;
  /** The lesson to go on with after one: the first of the same work not done, else of this phone's own. */
  readonly after: (lesson: Lesson) => Lesson | null;
  readonly show: (page: LessonPage) => void;
  /** Back to the lessons, or out where there are none. */
  readonly back: () => void;
  /** The job was saved: as asked, or with another answer. */
  readonly end: (lesson: Lesson, outcome: 'done' | 'missed', saved: Saved) => void;
}

export function useLessonPages(
  start: PracticeStart,
  onLeave: () => void,
  /** The real store's records, where a lesson done is noted. */
  port: PracticePort,
): LessonPages {
  const { here, atStore } = useMemo(() => lessonsHere(start), [start]);
  const lessons = useMemo(() => [...here, ...atStore], [here, atStore]);
  const asked = lessons.find(({ id }) => id === start.from?.lesson);
  const [page, show] = useState<LessonPage>(
    asked !== undefined
      ? { kind: 'intro', lesson: asked }
      : lessons.length === 0
        ? { kind: 'store', lesson: null }
        : { kind: 'list' },
  );
  const { done: finished, note } = useMyPractice(port);
  return {
    page,
    lessons,
    atStore,
    finished,
    after: (lesson) =>
      (atStore.includes(lesson) ? lessonAfter(lesson, atStore, finished) : null) ??
      lessonAfter(lesson, here, finished),
    show,
    back:
      page.kind === 'list' ||
      lessons.length === 0 ||
      // Straight back to the page it was opened from.
      (page.kind === 'intro' && page.lesson === asked)
        ? onLeave
        : () => show({ kind: 'list' }),
    end: (lesson, outcome, saved) => {
      if (outcome === 'done') {
        note(lesson);
        show({ kind: 'done', lesson, saved });
      } else show({ kind: 'missed', lesson });
    },
  };
}

export interface LessonPart {
  readonly chapter: LessonChapter;
  /** Each with its number on the way. */
  readonly lessons: readonly { readonly lesson: Lesson; readonly number: number }[];
}

/** The way through the lessons, part by part. */
export function partsOf(
  lessons: readonly Lesson[],
  /** How many come before them on the way. */
  before = 0,
): readonly LessonPart[] {
  const numbered = lessons.map((lesson, index) => ({ lesson, number: before + index + 1 }));
  return [...new Set(lessons.map(({ id }) => LESSON_CHAPTER[id]))].map((chapter) => ({
    chapter,
    lessons: numbered.filter(({ lesson }) => LESSON_CHAPTER[lesson.id] === chapter),
  }));
}

/** The way in its groups: this device's own work, then under a heading of its own the store's. */
export function groupsOf(
  lessons: readonly Lesson[],
  atStore: readonly Lesson[],
): readonly { readonly atStore: boolean; readonly parts: readonly LessonPart[] }[] {
  const here = lessons.filter((lesson) => !atStore.includes(lesson));
  return [
    { atStore: false, parts: partsOf(here) },
    ...(atStore.length === 0 ? [] : [{ atStore: true, parts: partsOf(atStore, here.length) }]),
  ];
}

/** What stands finished, in words. */
export const resultOf = (lesson: Lesson, saved: Saved): readonly string[] =>
  lesson.result.map((line) => (typeof line === 'string' ? tn(line) : line(saved)));

/** How long the finished job stays in sight before the lesson says so. */
const FINISH_MS = 1_200;

/** Listens to the practice store for the command that ends the lesson. */
export function useLessonOutcome(
  lesson: Lesson | null,
  onEnd: LessonPages['end'],
): {
  /** The lesson's job is saved and all after it done, so there is nothing more to point at. */
  readonly ended: boolean;
  /** 0 until the job is saved, then the stage after it that is being done. */
  readonly progress: LessonProgress;
  readonly hear: (command: string, saved: Saved) => void;
} {
  // Kept beside the state too: two commands can go through before the page draws again.
  const at = useRef<{ progress: LessonProgress; saved: Saved | null }>({
    progress: 0,
    saved: null,
  });
  const [progress, setProgress] = useState<LessonProgress>(0);
  const [ending, setEnding] = useState<{
    readonly outcome: 'done' | 'missed';
    readonly saved: Saved;
  } | null>(null);
  useEffect(() => {
    if (lesson === null || ending === null) return undefined;
    const timer = setTimeout(() => onEnd(lesson, ending.outcome, ending.saved), FINISH_MS);
    return () => clearTimeout(timer);
    // Once: the page this leads to replaces the store.
  }, [ending]);
  return {
    ended: ending !== null,
    progress,
    hear: (command, input) => {
      if (lesson === null) return;
      const stages = lesson.then ?? [];
      const { current } = at;
      if (current.saved === null) {
        const outcome = outcomeOf(lesson, command, input);
        if (outcome === null) return;
        if (outcome === 'missed' || stages.length === 0) {
          setEnding((before) => before ?? { outcome, saved: input });
          return;
        }
        current.saved = input;
      } else if (
        current.progress === 0 ||
        !endsStage(stages[current.progress - 1]!, command, input)
      ) {
        return;
      }
      if (current.progress === stages.length) {
        const { saved } = current;
        setEnding((before) => before ?? { outcome: 'done', saved });
        return;
      }
      current.progress += 1;
      setProgress(current.progress);
    },
  };
}
