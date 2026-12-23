/**
 * A guided lesson in Latihan: one job done on the real screens, one sentence at a time. A lesson is
 * data; what to point at is worked out from what is on screen, so a person who goes back, skips a
 * field or answers in another order is still told the right next thing.
 */

import type { RepairKey } from './i18n.js';

/** One thing to do: the control it is done on, and the sentence that says it. */
export interface LessonStep {
  /**
   * The control's testID; a closing `*` takes any control that starts so (the first row of a list).
   * Of several, any one answers the step and the first there is pointed at.
   */
  readonly target: string | readonly string[];
  readonly say: RepairKey;
  /** What it must hold to be right, as shown on it without its "Rp"; any answer will do when left out. */
  readonly is?: string;
  /** The least and the most a number may be to be right. */
  readonly atLeast?: number;
  readonly atMost?: number;
  /** The other answer the person may choose: both are ringed, and the hand picks neither. */
  readonly or?: string;
  /** Every control of the target is to be done (all the photos), not just one. */
  readonly each?: boolean;
  /** What it holds counts only once sent with Enter, so it is never answered by standing there. */
  readonly sent?: boolean;
  /** Only to be read or said aloud: the person says when they have. */
  readonly look?: boolean;
}

/** The picture a lesson opens on. */
export type LessonPicture =
  | 'receive'
  | 'claim'
  | 'handover'
  | 'sell'
  | 'count'
  | 'photograph'
  | 'mended'
  | 'approve'
  | 'spend'
  | 'delivery'
  | 'shelf'
  | 'request'
  | 'message'
  | 'clock'
  | 'pay'
  | 'calendar'
  | 'badge'
  | 'chart';

export interface LessonScreen {
  /** A control only this screen has: it is the one being looked at while that is drawn. */
  readonly on: string;
  readonly steps: readonly LessonStep[];
}

export type LessonId =
  | 'receive'
  | 'handover'
  | 'sell'
  | 'closeKas'
  | 'take'
  | 'finish'
  | 'decide'
  | 'cost'
  | 'arrive'
  | 'count'
  | 'order'
  | 'part'
  | 'wait'
  | 'price'
  | 'send'
  | 'unpack'
  | 'clock'
  | 'chat'
  | 'leave'
  | 'kasbon'
  | 'salary'
  | 'hire'
  | 'limits'
  | 'figures'
  | 'tell'
  | 'ask'
  | 'claim'
  | 'check'
  | 'deposit';

/** The parts of the way through Latihan, each a kind of work. */
export type LessonChapter = 'open' | 'repair' | 'sell' | 'stock' | 'team' | 'decide';

export const LESSON_CHAPTER: Readonly<Record<LessonId, LessonChapter>> = {
  clock: 'open',
  chat: 'open',
  receive: 'repair',
  take: 'repair',
  part: 'repair',
  wait: 'repair',
  price: 'repair',
  ask: 'repair',
  finish: 'repair',
  tell: 'repair',
  handover: 'repair',
  claim: 'repair',
  check: 'repair',
  sell: 'sell',
  cost: 'sell',
  deposit: 'sell',
  closeKas: 'sell',
  order: 'stock',
  arrive: 'stock',
  send: 'stock',
  unpack: 'stock',
  count: 'stock',
  hire: 'team',
  limits: 'team',
  leave: 'team',
  kasbon: 'team',
  salary: 'team',
  decide: 'decide',
  figures: 'decide',
};

/** The lessons of each part, in the order they are done in a store. */
const ORDER = Object.keys(LESSON_CHAPTER) as readonly LessonId[];

/** What people do on a phone of their own; the rest is work with the store's customers, cash and goods. */
const OWN_PHONE: ReadonlySet<LessonId> = new Set(['clock', 'chat', 'leave', 'figures', 'decide']);

export const forOwnPhone = ({ id }: Pick<Lesson, 'id'>): boolean => OWN_PHONE.has(id);

/** The way through Latihan: the parts in the order given, each with its lessons in the order of the work. */
export function inOrder(
  lessons: readonly Lesson[],
  chapters: readonly LessonChapter[],
): readonly Lesson[] {
  const place = ({ id }: Lesson): number =>
    chapters.indexOf(LESSON_CHAPTER[id]) * ORDER.length + ORDER.indexOf(id);
  return [...lessons].sort((a, b) => place(a) - place(b));
}

/** The lesson to go on with after one: the first not done, as on the way itself; null when all are. */
export function lessonAfter(
  lesson: Lesson,
  lessons: readonly Lesson[],
  finished: ReadonlySet<string>,
): Lesson | null {
  return lessons.find((one) => one !== lesson && !finished.has(one.id)) ?? null;
}

/** Told when something only to be read was read. */
export const LESSON_READ = 'lessonRead';

export interface Lesson {
  readonly id: LessonId;
  /** The job's name, as on Mulai. */
  readonly title: RepairKey;
  /** What the job is for, as on Mulai. */
  readonly hint: RepairKey;
  /** The picture it opens on. */
  readonly scene: LessonPicture;
  /** Who it is done as in the made-up store: whoever has that work waiting there. */
  readonly as: 'counter' | 'technician' | 'manager' | 'owner';
  /** What the customer or a colleague says over the opening picture. */
  readonly asks: RepairKey;
  /** What the person is about to do for them. */
  readonly intro: RepairKey;
  /** What they can do now, said at the finish. */
  readonly able: RepairKey;
  /** What stands finished at the end, the most telling line first. */
  readonly result: readonly ResultLine[];
  /** What the job had to be, said when it was saved with another answer. */
  readonly missed: RepairKey;
  /** The screens it is done on, on the phone; the PC's are in `lessons-desk.ts`. */
  readonly screens: readonly LessonScreen[];
  /**
   * The commands that mean the job is done, and for one saved on the way, which one. A lesson that
   * only reads is done with `LESSON_READ`, told the sentence (`say`) just read.
   */
  readonly done: {
    readonly command: string | readonly string[];
    /** Saved with another answer, whether the job can be done over in the same store. */
    readonly retry?: (saved: Saved) => boolean;
    readonly when?: (saved: Saved) => boolean;
  };
  /**
   * What still belongs to the job once it is saved, in order: the slip printed, given to the
   * customer, the phone put away. None of it can go wrong, so the lesson only waits for it.
   */
  readonly then?: readonly LessonStage[] | undefined;
}

export interface LessonStage {
  /** The command that ends it, or null once every step of it has been read. */
  readonly command: string | null;
  /** Its screens on the phone, and on the PC. */
  readonly screens: readonly LessonScreen[];
  readonly desk: readonly LessonScreen[];
}

/** How far a lesson has come: 0 until its job is saved, then one more for each stage after it. */
export type LessonProgress = number;

/** What the command that ended a lesson was given. */
export type Saved = Readonly<Record<string, unknown>>;

/** A line of what was made: always the same words, or what the person wrote themselves. */
export type ResultLine = RepairKey | ((saved: Saved) => string);

/** A control on screen now, as the lesson needs it. */
export interface LessonControl {
  readonly id: string;
  readonly filled: boolean;
  readonly value?: string | null | undefined;
  readonly ready: boolean;
}

/** Whether a control's testID is one the target names. */
export const matchesTarget = (target: string, id: string): boolean =>
  target.endsWith('*') ? id.startsWith(target.slice(0, -1)) : id === target;

/** The controls of a step, in the order its targets are written. */
function controlsOf<C extends LessonControl>(
  { target }: LessonStep,
  controls: readonly C[],
): readonly C[] {
  return [target].flat().flatMap((one) => controls.filter(({ id }) => matchesTarget(one, id)));
}

/** Whether an answer is the one the step asks for. */
function right({ is, atLeast, atMost }: LessonStep, value: string): boolean {
  if (is !== undefined && value.replace(/^Rp\s/, '') !== is) return false;
  if (atLeast !== undefined && Number(value) < atLeast) return false;
  return atMost === undefined || Number(value) <= atMost;
}

/**
 * What to do next, among the controls drawn now: on the furthest screen of the lesson being shown,
 * the first step still to answer. Null while nothing of the lesson is on screen.
 */
export function nextStep<C extends LessonControl>(
  screens: readonly LessonScreen[],
  controls: readonly C[],
  /** The steps to read that the person has read. */
  seen: ReadonlySet<LessonStep>,
): { readonly step: LessonStep; readonly control: C } | null {
  const screen = [...screens]
    .reverse()
    .find(({ on }) => controls.some(({ id }) => matchesTarget(on, id)));
  for (const step of screen?.steps ?? []) {
    const here = controlsOf(step, controls);
    if (step.look === true) {
      // Of a set, the answer picked is the one to read out.
      const control = here.find(({ filled }) => filled) ?? here[0];
      if (control === undefined || seen.has(step)) continue;
      return { step, control };
    }
    const answered = (control: C): boolean =>
      step.sent !== true && control.filled && right(step, control.value ?? '');
    const filled = here.filter(answered);
    if (step.each === true ? filled.length === here.length : filled.length > 0) continue;
    const control = here.find((one) => one.ready && !answered(one));
    if (control !== undefined) return { step, control };
  }
  return null;
}

/** Whether a command ends the stage a lesson is at after its job was saved. */
export function endsStage(stage: LessonStage, command: string, saved: Saved): boolean {
  if (stage.command !== null) return command === stage.command;
  const last = [stage.screens, stage.desk].map(
    (screens) => screens.flatMap(({ steps }) => steps).at(-1)?.say,
  );
  return command === LESSON_READ && last.some((say) => say === saved['say']);
}

/** What a command that went through means for the lesson; null when it is not about its job. */
export function outcomeOf(
  { done }: Pick<Lesson, 'done'>,
  command: string,
  saved: Saved,
): 'done' | 'missed' | null {
  if (![done.command].flat().includes(command)) return null;
  if (done.when === undefined || done.when(saved)) return 'done';
  return done.retry?.(saved) === true ? null : 'missed';
}
