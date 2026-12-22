// The pages of Latihan round the real screens on the PC: the lessons to choose from, a lesson's
// opening, and its finish. The same lessons, words and pictures as on the phone.
import { Button, Chip, Confetti, LessonScene } from '@bolusi/ui-web';
import {
  ArrowDownToLine,
  BadgeCheck,
  CalendarX2,
  ChartColumn,
  Check,
  CircleCheck,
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
} from 'lucide-react';
import type { ReactNode } from 'react';

import { tn } from '../i18n.js';
import type { Lesson, LessonId, Saved } from '../lesson.js';
import { sentenceLines } from '../lesson-lines.js';
import { resultOf } from '../lesson-pages.js';
import { useSpoken } from '../lesson-speaker.js';
import { ableLine, chooseLines, missedLine } from '../lesson-voice.js';
import { SpeakingHelper } from './SpeakingHelper.js';
import { CashRegister, HandPhone, ReceivePhone } from './start-icons.js';
import { Tile, TILES } from './Start.js';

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
  leave: CalendarX2,
  kasbon: HandCoins,
  salary: Wallet,
  hire: UserPlus,
  limits: ShieldCheck,
  figures: ChartColumn,
};

export function LessonList({
  lessons,
  finished,
  onLesson,
  onTry,
}: {
  readonly lessons: readonly Lesson[];
  /** The lessons this person has done. */
  readonly finished: ReadonlySet<string>;
  readonly onLesson: (lesson: Lesson) => void;
  /** The made-up store with no lesson: do anything. */
  readonly onTry: () => void;
}): React.JSX.Element {
  // The one to do now leads with its picture; the rest wait as tiles.
  const lead = lessons.find((lesson) => !finished.has(lesson.id)) ?? null;
  useSpoken(chooseLines(lead));
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        <div className="mx-auto flex max-w-6xl animate-rise-in flex-col gap-4">
          <div className="-mb-2 flex items-center gap-3 pt-3">
            <SpeakingHelper size={44} />
            <h1 className="text-title font-bold text-text">{tn('repair.practice.choose')}</h1>
          </div>
          {lead === null ? null : (
            <button
              type="button"
              onClick={() => onLesson(lead)}
              data-testid={`${TEST_ID}.${lead.id}`}
              className="flex cursor-pointer items-center gap-6 overflow-hidden rounded-md bg-primary text-left text-on-primary transition-colors hover:bg-primary-pressed"
            >
              <span className="block w-72 shrink-0 [@media(max-height:600px)]:w-44">
                <LessonScene scene={lead.scene} />
              </span>
              <span className="flex min-w-0 flex-col gap-1 py-4 pr-6">
                <span className="text-display font-bold">{tn(lead.title)}</span>
                <span className="text-heading">{tn(lead.hint)}</span>
              </span>
            </button>
          )}
          <div className={TILES}>
            {lessons
              .filter((lesson) => lesson !== lead)
              .map((lesson) => (
                <Tile
                  key={lesson.id}
                  icon={ICON[lesson.id]}
                  label={tn(lesson.title)}
                  hint={tn(lesson.hint)}
                  onClick={() => onLesson(lesson)}
                  testId={`${TEST_ID}.${lesson.id}`}
                >
                  {finished.has(lesson.id) ? (
                    <Chip label={tn('repair.practice.done')} icon={CircleCheck} tone="success" />
                  ) : null}
                </Tile>
              ))}
            <Tile
              icon={GraduationCap}
              label={tn('repair.practice.try')}
              hint={tn('repair.practice.tryHint')}
              lead={lead === null}
              wide={lead === null}
              onClick={onTry}
              testId={`${TEST_ID}.try`}
            />
          </div>
        </div>
      </div>
    </div>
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
            {sentenceLines(tn(lesson.asks))}
          </p>
          <div className="flex items-center gap-3">
            <SpeakingHelper size={48} />
            <p className="whitespace-pre-line text-heading text-text">
              {sentenceLines(tn(lesson.intro))}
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
      className={`relative flex min-h-0 flex-1 overflow-y-auto px-6 py-4 ${onPrimary ? 'bg-primary text-on-primary' : 'text-text'}`}
      data-testid={testId}
    >
      {onPrimary ? <Confetti /> : null}
      <div className="relative m-auto flex w-full max-w-lg flex-col items-center gap-6 text-center [@media(max-height:600px)]:gap-4">
        <span className="animate-stamp">
          <SpeakingHelper size={88} calm={!onPrimary} />
        </span>
        {children}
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
  onNext,
  onAgain,
}: EndingProps & { readonly lesson: Lesson; readonly saved: Saved }): React.JSX.Element {
  useSpoken([ableLine(lesson)]);
  const [first, ...rest] = resultOf(lesson, saved);
  return (
    <Ending testId={`${TEST_ID}.done`} onPrimary>
      <div className="flex flex-col gap-1">
        <h1 className="text-display font-bold">{tn('repair.practice.praise')}</h1>
        <p className="text-heading">{tn(lesson.able)}</p>
      </div>
      <div className="flex w-full animate-stamp items-center gap-4 rounded-md bg-surface p-4 text-left text-text">
        <div className="min-w-0 flex-1">
          {first === undefined ? null : <p className="text-title font-bold">{first}</p>}
          {rest.map((line) => (
            <p key={line} className="text-body">
              {line}
            </p>
          ))}
        </div>
        <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-success-bg text-on-success-bg">
          <Check size={32} aria-hidden />
        </span>
      </div>
      <div className="flex w-full gap-3">
        <Button
          label={tn('repair.practice.again')}
          size="lg"
          variant="primary"
          // On the page's own blue a filled button has only this edge.
          className="flex-1 ring-2 ring-on-primary"
          onClick={onAgain}
          data-testid={`${TEST_ID}.again`}
        />
        <Button
          label={tn('repair.practice.next')}
          size="lg"
          variant="secondary"
          className="flex-1"
          autoFocus
          onClick={onNext}
          data-testid={`${TEST_ID}.next`}
        />
      </div>
    </Ending>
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
        <p className="text-heading">{tn(lesson.missed)}</p>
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
