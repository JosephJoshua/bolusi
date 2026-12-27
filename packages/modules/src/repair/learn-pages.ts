/** The pages few open often, and the lessons offered on each (`learn-here.tsx`). */
import type { Lesson, LessonId } from './lesson.js';

/** The lessons of each such page, in the order to learn them. */
const PAGE_LESSONS = {
  orders: ['order', 'arrive'],
  transfers: ['unpack', 'send'],
  opname: ['count'],
  attendance: ['leave'],
  pay: ['salary', 'kasbon'],
  staff: ['hire', 'limits'],
} as const satisfies Readonly<Record<string, readonly LessonId[]>>;

export type LearnPage = keyof typeof PAGE_LESSONS;

export const LEARN_PAGES = Object.keys(PAGE_LESSONS) as readonly LearnPage[];

/** What notes that a page's lessons were put away; starting Latihan over offers them again. */
export const putAwayMark = (page: LearnPage): string =>
  `putAway${page[0]!.toUpperCase()}${page.slice(1)}`;

/** The lesson to offer on a page, or null: the first of its own they may do and have not done. */
export function lessonOnPage(
  page: LearnPage,
  lessons: readonly Lesson[],
  mine: ReadonlySet<string>,
): Lesson | null {
  if (mine.has(putAwayMark(page))) return null;
  const next = PAGE_LESSONS[page]
    .map((id) => lessons.find((lesson) => lesson.id === id))
    .find((lesson) => lesson !== undefined && !mine.has(lesson.id));
  return next ?? null;
}
