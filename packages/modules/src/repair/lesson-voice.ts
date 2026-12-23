/** What Latihan says aloud: the recording behind each sentence, and every sentence that has one. */
import type { RepairKey } from './i18n.js';
import type { Lesson } from './lesson.js';
import { DESK_SCREENS } from './lessons-desk.js';

/** Said together, as one recording. */
export type LessonLine = readonly RepairKey[];

export const ableLine = (lesson: Lesson): LessonLine => ['repair.practice.praise', lesson.able];

export const missedLine = (lesson: Lesson): LessonLine => ['repair.practice.missed', lesson.missed];

/** Said when Latihan is offered. */
export const OFFER_LINE: LessonLine = ['repair.practice.offer', 'repair.practice.offerHint'];
/** Said when it is offered on their own phone, for the work done there. */
export const OFFER_OWN_LINE: LessonLine = ['repair.practice.offer', 'repair.practice.offerHintOwn'];

/** Said over the list of lessons: the question, and the one to do now. */
export const chooseLines = (lead: Lesson | null): readonly LessonLine[] => [
  ['repair.practice.choose'],
  ...(lead === null ? [] : [[lead.title]]),
];

/** The name of a sentence's recording, from its Indonesian words: other words, another recording. */
export function recordingOf(sentence: string): string {
  return sentence
    .toLowerCase()
    .replace(/−/gu, ' kurang ')
    .replace(/\+/gu, ' tambah ')
    .replace(/(\d)\.(?=\d)/gu, '$1')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-|-$/gu, '');
}

/** Every line a lesson says, on the phone and the PC. */
export function linesOf(lesson: Lesson): readonly LessonLine[] {
  const steps = [
    ...lesson.screens,
    ...DESK_SCREENS[lesson.id],
    ...(lesson.then ?? []).flatMap(({ screens, desk }) => [...screens, ...desk]),
  ].flatMap((screen) => screen.steps);
  return [
    OFFER_LINE,
    OFFER_OWN_LINE,
    ...chooseLines(lesson),
    [lesson.asks],
    [lesson.intro],
    ...steps.map(({ say }) => [say]),
    ableLine(lesson),
    missedLine(lesson),
  ];
}
