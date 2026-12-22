/** Which page of Latihan is shown, and how a lesson ends: the same for the phone and the PC. */
import { useEffect, useMemo, useState } from 'react';

import { outcomeOf, type Lesson } from './lesson.js';
import { lessonsFor } from './lessons.js';
import { useMyPractice, type PracticePort } from './practice-marks.js';
import type { PracticeStart } from './start.js';

export type LessonPage =
  | { readonly kind: 'list' }
  | { readonly kind: 'intro' | 'done' | 'missed'; readonly lesson: Lesson }
  /** The made-up store, for a lesson or to do anything. */
  | { readonly kind: 'store'; readonly lesson: Lesson | null };

export interface LessonPages {
  readonly page: LessonPage;
  readonly lessons: readonly Lesson[];
  /** The lessons this person has done, now or before. */
  readonly finished: ReadonlySet<string>;
  readonly show: (page: LessonPage) => void;
  /** Back to the lessons, or out where there are none. */
  readonly back: () => void;
  /** The job was saved: as asked, or with another answer. */
  readonly end: (lesson: Lesson, outcome: 'done' | 'missed') => void;
}

export function useLessonPages(
  start: PracticeStart,
  onLeave: () => void,
  /** The real store's records, where a lesson done is noted. */
  port: PracticePort,
): LessonPages {
  const lessons = useMemo(() => lessonsFor(start), [start]);
  const [page, show] = useState<LessonPage>(
    lessons.length === 0 ? { kind: 'store', lesson: null } : { kind: 'list' },
  );
  const { done: finished, note } = useMyPractice(port);
  return {
    page,
    lessons,
    finished,
    show,
    back: page.kind === 'list' || lessons.length === 0 ? onLeave : () => show({ kind: 'list' }),
    end: (lesson, outcome) => {
      if (outcome === 'done') note(lesson);
      show({ kind: outcome, lesson });
    },
  };
}

/** How long the finished job stays in sight before the lesson says so. */
const FINISH_MS = 1_200;

/** Listens to the practice store for the command that ends the lesson. */
export function useLessonOutcome(
  lesson: Lesson | null,
  onEnd: (lesson: Lesson, outcome: 'done' | 'missed') => void,
): {
  /** The lesson's job is saved, so there is nothing more to point at. */
  readonly ended: boolean;
  readonly hear: (command: string, input: Readonly<Record<string, unknown>>) => void;
} {
  const [outcome, setOutcome] = useState<'done' | 'missed' | null>(null);
  useEffect(() => {
    if (lesson === null || outcome === null) return undefined;
    const timer = setTimeout(() => onEnd(lesson, outcome), FINISH_MS);
    return () => clearTimeout(timer);
    // Once: the page this leads to replaces the store.
  }, [outcome]);
  return {
    ended: outcome !== null,
    hear: (command, input) => {
      if (lesson !== null) setOutcome((before) => before ?? outcomeOf(lesson, command, input));
    },
  };
}
