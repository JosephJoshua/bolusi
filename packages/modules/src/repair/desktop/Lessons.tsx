// The pages of Latihan round the real screens on the PC: the lessons to choose from, a lesson's
// opening, and its finish. The same lessons, words and pictures as on the phone.
import { Button, Confetti, LessonRays, LessonScene } from '@bolusi/ui-web';
import { desktopType } from '@bolusi/ui-web/theme';
import {
  ArrowDownToLine,
  BadgeCheck,
  CalendarX2,
  ChartColumn,
  Check,
  ClipboardList,
  Cpu,
  GraduationCap,
  Hand,
  HandCoins,
  Hourglass,
  ListChecks,
  PackageOpen,
  ReceiptText,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Tag,
  Truck,
  UserCheck,
  UserPlus,
  Wallet,
  type LucideIcon,
  Landmark,
  MessageCircle,
  MessagesSquare,
  Phone,
} from 'lucide-react';
import type { ReactNode } from 'react';

import { tn } from '../i18n.js';
import type { Lesson, LessonId, Saved } from '../lesson.js';
import { lessonLines } from '../lesson-lines.js';
import { groupsOf, resultOf } from '../lesson-pages.js';
import { useSpoken } from '../lesson-speaker.js';
import { ableLine, chooseLines, missedLine } from '../lesson-voice.js';
import { SpeakingHelper } from './SpeakingHelper.js';
import { CashRegister, HandPhone, ReceivePhone } from './start-icons.js';
import { Tile } from './Start.js';

const TEST_ID = 'repair.desk.lessons';

const ICON: Readonly<Record<LessonId, LucideIcon>> = {
  receive: ReceivePhone,
  handover: HandPhone,
  sell: ShoppingBag,
  closeKas: CashRegister,
  take: Hand,
  finish: BadgeCheck,
  decide: ListChecks,
  cost: ReceiptText,
  arrive: ArrowDownToLine,
  count: ClipboardList,
  order: ShoppingCart,
  part: Cpu,
  wait: Hourglass,
  price: Tag,
  send: Truck,
  unpack: PackageOpen,
  clock: UserCheck,
  chat: MessagesSquare,
  leave: CalendarX2,
  kasbon: HandCoins,
  salary: Wallet,
  hire: UserPlus,
  limits: ShieldCheck,
  figures: ChartColumn,
  tell: MessageCircle,
  ask: Phone,
  claim: ShieldCheck,
  check: ListChecks,
  deposit: Landmark,
};

export function LessonList({
  lessons,
  atStore,
  finished,
  onLesson,
  onTry,
}: {
  readonly lessons: readonly Lesson[];
  /** Those done at the store, on someone's own phone; they come under a heading of their own. */
  readonly atStore: readonly Lesson[];
  /** The lessons this person has done. */
  readonly finished: ReadonlySet<string>;
  readonly onLesson: (lesson: Lesson) => void;
  /** The made-up store with no lesson: do anything. */
  readonly onTry: () => void;
}): React.JSX.Element {
  // Where the person is on the way: it stands open beside it. Any other can be opened too.
  const now = lessons.find((lesson) => !finished.has(lesson.id)) ?? null;
  const done = lessons.filter((lesson) => finished.has(lesson.id)).length;
  useSpoken(chooseLines(now));
  const stand = (lesson: Lesson): Stand =>
    lesson === now ? 'now' : finished.has(lesson.id) ? 'done' : 'later';
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        <div className="mx-auto flex max-w-6xl animate-rise-in items-start gap-10">
          <div className="sticky top-0 flex w-[42%] shrink-0 flex-col gap-4 pt-3">
            <div className="flex items-center gap-3">
              <SpeakingHelper size={44} />
              <h1 className="text-title font-bold text-text">{tn('repair.practice.choose')}</h1>
            </div>
            <div className="flex flex-col gap-2" data-testid={`${TEST_ID}.progress`}>
              <p className="text-body text-text-muted">
                {tn('repair.practice.progress', { done, count: lessons.length })}
              </p>
              <div aria-hidden className="h-2 overflow-hidden rounded-full bg-border">
                <div
                  className="h-full rounded-full bg-success"
                  style={{ width: `${String((100 * done) / lessons.length)}%` }}
                />
              </div>
            </div>
            {now === null ? null : (
              <button
                type="button"
                onClick={() => onLesson(now)}
                data-testid={`${TEST_ID}.now`}
                className="flex cursor-pointer flex-col overflow-hidden rounded-md bg-primary text-left text-on-primary transition-colors hover:bg-primary-pressed [@media(max-height:800px)]:flex-row [@media(max-height:800px)]:items-center"
              >
                <span className="block w-full [@media(max-height:800px)]:w-40 [@media(max-height:800px)]:shrink-0">
                  <LessonScene scene={now.scene} />
                </span>
                <span className="flex min-w-0 flex-col gap-1 p-4">
                  <span className="text-title font-bold">{tn(now.title)}</span>
                  <span className="text-heading [@media(max-height:800px)]:text-body">
                    {tn(now.hint)}
                  </span>
                </span>
              </button>
            )}
            <Tile
              icon={GraduationCap}
              label={tn('repair.practice.try')}
              hint={tn('repair.practice.tryHint')}
              lead={now === null}
              onClick={onTry}
              testId={`${TEST_ID}.try`}
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-5 pt-5">
            {groupsOf(lessons, atStore)
              .flatMap(({ parts }) => parts)
              .map(({ chapter, lessons: part }) => (
                <section key={chapter} className="flex flex-col">
                  <h2 className="pb-1 text-heading font-bold text-text">
                    {tn(`repair.practice.chapter.${chapter}`)}
                  </h2>
                  {part.map(({ lesson, number }, index) => (
                    <Stop
                      key={lesson.id}
                      lesson={lesson}
                      number={number}
                      before={index === 0 ? null : stand(part[index - 1]!.lesson)}
                      last={index === part.length - 1}
                      stand={stand(lesson)}
                      onOpen={() => onLesson(lesson)}
                    />
                  ))}
                </section>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Behind the person, where they are, or still to come. */
type Stand = 'done' | 'now' | 'later';

/** One lesson on the way: its number, ticked once done, and the line on to the next. */
function Stop({
  lesson,
  number,
  stand,
  before,
  last,
  onOpen,
}: {
  readonly lesson: Lesson;
  readonly number: number;
  readonly stand: Stand;
  /** How it stands with the one before in its part, where the line comes from. */
  readonly before: Stand | null;
  /** The last of its part, where the line ends. */
  readonly last: boolean;
  readonly onOpen: () => void;
}): React.JSX.Element {
  const Icon = ICON[lesson.id];
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid={`${TEST_ID}.${lesson.id}`}
      className={`relative flex cursor-pointer items-center gap-4 rounded-md px-3 py-2.5 text-left transition-colors ${stand === 'now' ? 'bg-info-bg' : 'hover:bg-surface-alt'}`}
    >
      {/* Runs behind the numbers from one to the next. */}
      {before === null ? null : (
        <span
          aria-hidden
          className={`absolute bottom-1/2 left-[27px] top-0 w-0.5 ${before === 'done' ? 'bg-success' : 'bg-border'}`}
        />
      )}
      {last ? null : (
        <span
          aria-hidden
          className={`absolute bottom-0 left-[27px] top-1/2 w-0.5 ${stand === 'done' ? 'bg-success' : 'bg-border'}`}
        />
      )}
      <span
        className={`relative flex size-8 shrink-0 items-center justify-center rounded-full border-2 text-body font-bold ${
          stand === 'done'
            ? 'border-success bg-success text-white'
            : stand === 'now'
              ? 'border-primary bg-primary text-on-primary'
              : 'border-border bg-surface text-text-muted'
        }`}
      >
        {stand === 'done' ? <Check size={18} aria-hidden /> : number}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-heading font-semibold text-text">{tn(lesson.title)}</span>
        <span className="text-body text-text-muted">{tn(lesson.hint)}</span>
      </span>
      {stand === 'done' ? (
        <span className="text-body font-semibold text-success">{tn('repair.practice.done')}</span>
      ) : (
        <Icon size={22} aria-hidden className="shrink-0 text-text-muted" />
      )}
    </button>
  );
}

/** The opening: the customer or colleague says what they need, and the job is named. */
export function LessonIntro({
  lesson,
  onBegin,
}: {
  readonly lesson: Lesson;
  readonly onBegin: () => void;
}): React.JSX.Element {
  useSpoken([[lesson.asks], [lesson.intro]]);
  return (
    <div className="flex min-h-0 flex-1 overflow-y-auto p-6" data-testid={`${TEST_ID}.intro`}>
      <div className="m-auto flex w-full max-w-4xl items-center gap-8">
        <div className="min-w-0 flex-1 overflow-hidden rounded-md">
          <LessonScene scene={lesson.scene} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col items-start gap-6">
          <h1 className="text-display font-bold text-text">{tn(lesson.title)}</h1>
          <p className="relative animate-pop-in whitespace-pre-line rounded-md bg-info-bg p-4 text-title font-semibold text-text">
            <span aria-hidden className="absolute -left-2 top-1/2 size-4 rotate-45 bg-info-bg" />
            {lessonLines(tn(lesson.asks), 400, desktopType.title.size)}
          </p>
          <div className="flex items-center gap-3">
            <SpeakingHelper size={48} />
            <p className="whitespace-pre-line text-heading text-text">
              {lessonLines(tn(lesson.intro), 372, desktopType.heading.size)}
            </p>
          </div>
          <Button
            label={tn('repair.practice.begin')}
            size="lg"
            variant="primary"
            className="w-full"
            autoFocus
            onClick={onBegin}
            data-testid={`${TEST_ID}.begin`}
          />
        </div>
      </div>
    </div>
  );
}

/** A lesson's last page: the helper, what is said, and where to go from here. */
function Ending({
  testId,
  onPrimary,
  children,
}: {
  readonly testId: string;
  readonly onPrimary: boolean;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <div
      className={`relative min-h-0 flex-1 overflow-y-auto ${onPrimary ? 'bg-primary text-on-primary' : 'text-text'}`}
      data-testid={testId}
    >
      {/* Cut at the page's edge, so the light and the confetti never make it scroll. */}
      <div className="relative flex min-h-full overflow-clip px-6 py-4 [@media(max-height:600px)]:py-2">
        {onPrimary ? <Confetti /> : null}
        <div className="relative m-auto flex w-full max-w-lg flex-col items-center gap-6 text-center [@media(max-height:600px)]:gap-3">
          <span className="relative">
            {onPrimary ? <LessonRays size={2600} /> : null}
            <span className="relative block animate-stamp">
              <SpeakingHelper size={88} calm={!onPrimary} />
            </span>
          </span>
          {children}
        </div>
      </div>
    </div>
  );
}

interface EndingProps {
  /** To the lessons. */
  readonly onNext: () => void;
  readonly onAgain: () => void;
}

/** The finish: what was made, and what comes next. */
export function LessonDone({
  lesson,
  saved,
  next,
  left,
  onContinue,
  onNext,
  onAgain,
}: EndingProps & {
  readonly lesson: Lesson;
  readonly saved: Saved;
  /** The lesson to go on with; null once this device's own are done. */
  readonly next: Lesson | null;
  /** Some are left, done on another device. */
  readonly left: boolean;
  readonly onContinue: (next: Lesson) => void;
}): React.JSX.Element {
  useSpoken([ableLine(lesson)]);
  const [first, ...rest] = resultOf(lesson, saved);
  return (
    <Ending testId={`${TEST_ID}.done`} onPrimary>
      {/* On white, where no falling paper takes a letter away. */}
      <div className="relative flex w-full animate-stamp flex-col gap-4 rounded-lg bg-surface p-5 text-text [@media(max-height:600px)]:gap-2 [@media(max-height:600px)]:p-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-display font-bold">{tn('repair.practice.praise')}</h1>
          <p className="whitespace-pre-line text-heading">
            {lessonLines(tn(lesson.able), 470, desktopType.heading.size)}
          </p>
        </div>
        <div className="flex items-center gap-4 rounded-md bg-success-bg p-4 text-left [@media(max-height:600px)]:py-2">
          <div className="min-w-0 flex-1">
            {first === undefined ? null : <p className="text-title font-bold">{first}</p>}
            {rest.map((line) => (
              <p key={line} className="text-body">
                {line}
              </p>
            ))}
          </div>
          <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-surface text-on-success-bg">
            <Check size={32} aria-hidden />
          </span>
        </div>
      </div>
      <div className="relative flex w-full flex-col gap-3">
        {next === null ? (
          <p className="text-heading font-semibold">
            {tn(left ? 'repair.practice.hereDone' : 'repair.practice.allDone')}
          </p>
        ) : (
          <Button
            label={tn('repair.practice.continue', { title: tn(next.title) })}
            size="lg"
            variant="secondary"
            className="w-full"
            autoFocus
            onClick={() => onContinue(next)}
            data-testid={`${TEST_ID}.continue`}
          />
        )}
        <div className="flex gap-3">
          <Quiet
            label={tn('repair.practice.again')}
            onClick={onAgain}
            testId={`${TEST_ID}.again`}
          />
          <Quiet label={tn('repair.practice.next')} onClick={onNext} testId={`${TEST_ID}.next`} />
        </div>
      </div>
    </Ending>
  );
}

/** A button on the page's own blue, where only its edge stands out beside the way on. */
function Quiet({
  label,
  onClick,
  testId,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className="h-11 flex-1 cursor-pointer rounded-md border border-on-primary px-4 text-body font-semibold text-on-primary transition-colors hover:bg-primary-pressed"
    >
      {label}
    </button>
  );
}

/** The job was saved with another answer than the one asked, so it is not praised but done over. */
export function LessonMissed({
  lesson,
  onNext,
  onAgain,
}: EndingProps & { readonly lesson: Lesson }): React.JSX.Element {
  useSpoken([missedLine(lesson)]);
  return (
    <Ending testId={`${TEST_ID}.missed`} onPrimary={false}>
      <div className="flex flex-col gap-1">
        <h1 className="text-display font-bold">{tn('repair.practice.missed')}</h1>
        <p className="whitespace-pre-line text-heading">
          {lessonLines(tn(lesson.missed), 512, desktopType.heading.size)}
        </p>
      </div>
      <div className="flex w-full gap-3">
        <Button
          label={tn('repair.practice.next')}
          size="lg"
          variant="secondary"
          className="flex-1"
          onClick={onNext}
          data-testid={`${TEST_ID}.next`}
        />
        <Button
          label={tn('repair.practice.again')}
          size="lg"
          variant="primary"
          className="flex-1"
          autoFocus
          onClick={onAgain}
          data-testid={`${TEST_ID}.again`}
        />
      </div>
    </Ending>
  );
}
