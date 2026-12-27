/**
 * The lesson of a page few people open often, offered on the page itself: one line, gone once that
 * person has done it or put it away. What they open every day is taught by Latihan and by doing it.
 */
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';

import { lessonOnPage, putAwayMark, type LearnPage } from './learn-pages.js';
import type { Lesson } from './lesson.js';
import { lessonsFor } from './lessons.js';
import { useMyPractice, type PracticePort } from './practice-marks.js';
import type { PracticeStart } from './start.js';

interface LearnHere {
  readonly lessonOn: (page: LearnPage) => Lesson | null;
  readonly open: (page: LearnPage, lesson: Lesson) => void;
  readonly putAway: (page: LearnPage) => void;
}

const LearnHereContext = createContext<LearnHere | null>(null);

/** Round the app of one person. While practising, or where nothing keeps the marks, nothing is offered. */
export function LearnHereProvider({
  start,
  port,
  onPractice,
  children,
}: {
  readonly start: PracticeStart | undefined;
  readonly port: PracticePort;
  /** Opens Latihan on the lesson the start comes from. */
  readonly onPractice: ((start: PracticeStart) => void) | undefined;
  readonly children: ReactNode;
}): React.JSX.Element {
  const { done, read, note } = useMyPractice(port);
  const putAway = useCallback((page: LearnPage) => note({ id: putAwayMark(page) }), [note]);
  const value = useMemo<LearnHere | null>(() => {
    if (start === undefined || onPractice === undefined || !read) return null;
    return {
      lessonOn: (page) => lessonOnPage(page, lessonsFor(start), done),
      open: (page, { id }) => onPractice({ ...start, from: { page, lesson: id } }),
      putAway,
    };
  }, [start, onPractice, read, done, putAway]);
  return <LearnHereContext.Provider value={value}>{children}</LearnHereContext.Provider>;
}

/** The lesson offered on this page now, and the two answers to it. */
export function useLearnHere(page: LearnPage): {
  readonly lesson: Lesson;
  readonly open: () => void;
  readonly putAway: () => void;
} | null {
  const here = useContext(LearnHereContext);
  const lesson = here?.lessonOn(page) ?? null;
  if (here === null || lesson === null) return null;
  return { lesson, open: () => here.open(page, lesson), putAway: () => here.putAway(page) };
}
