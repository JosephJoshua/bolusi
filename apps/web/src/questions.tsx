// What the pages that ask a customer something are built from (a store's booking page, the report
// behind its counter sign): one question at a time, each with its own place in the phone's history,
// answers to tap with a picture, and one big button that always says what comes next.
import {
  PAGE_PROBLEMS,
  pageProblemLabel,
  tn,
  type PageProblem,
} from '@bolusi/modules/repair/booking-page';
import { clsx } from 'clsx';
import {
  ArrowLeft,
  ArrowRight,
  BatteryLow,
  Camera,
  Check,
  CircleAlert,
  Droplets,
  PlugZap,
  PowerOff,
  Send,
  Smartphone,
  Volume2,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { BigButton } from './page-parts.js';

/**
 * Which question is open. One press of the phone's back button goes one question back: each has its
 * own place in the browser's history, and the page itself moves along it too.
 */
export function useQuestions({
  count,
  unanswered,
  onMove,
}: {
  readonly count: number;
  readonly unanswered: (index: number) => boolean;
  readonly onMove: () => void;
}): {
  readonly index: number;
  readonly goBackTo: (index: number) => void;
  readonly goOn: () => void;
} {
  const [index, setIndex] = useState(0);
  const now = useRef({ index, count, unanswered, onMove });
  now.current = { index, count, unanswered, onMove };
  const show = useCallback((to: number): void => {
    setIndex(to);
    now.current.onMove();
    window.scrollTo(0, 0);
  }, []);
  const moving = useRef(false);
  /** Shows question `to`, taking the history, now at question `from`, along. */
  const move = useCallback(
    (from: number, to: number): void => {
      if (to < from) {
        moving.current = true;
        window.history.go(to - from);
      }
      show(to);
    },
    [show],
  );
  useEffect(() => {
    // Opened anew where it was left, it starts at the first question with nothing filled in.
    window.history.replaceState({ question: 0 }, '');
    const onBack = (event: PopStateEvent): void => {
      if (moving.current) {
        moving.current = false;
        return;
      }
      const to = (event.state as { question?: number } | null)?.question ?? 0;
      // Never past a question that has no answer yet (forward, after a new request began).
      const { count: total, unanswered: open } = now.current;
      const first = Array.from({ length: total }, (_, at) => at).find((at) => open(at));
      move(to, first === undefined ? to : Math.min(to, first));
    };
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, [move]);
  return {
    index,
    goBackTo: (to) => move(index, to),
    goOn: () => {
      window.history.pushState({ question: index + 1 }, '');
      show(index + 1);
    },
  };
}

const PROBLEM_ICON: Readonly<Record<PageProblem, LucideIcon>> = {
  screen: Smartphone,
  battery: BatteryLow,
  charging: PlugZap,
  dead: PowerOff,
  camera: Camera,
  sound: Volume2,
  water: Droplets,
  other: CircleAlert,
};

/** Brings the first answer still missing into sight: on a small screen it may stand far above the button. */
export function showFirstProblem(form: HTMLFormElement): void {
  setTimeout(() => {
    form.querySelector('[role="alert"]')?.scrollIntoView?.({ block: 'center' });
  });
}

export function Progress({
  index,
  total,
}: {
  readonly index: number;
  readonly total: number;
}): React.JSX.Element {
  return (
    <div
      role="progressbar"
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={index + 1}
      aria-label={tn('repair.bookingPage.progress', { step: index + 1, total })}
      className="flex flex-col gap-2"
    >
      <div className="flex gap-1.5" aria-hidden>
        {Array.from({ length: total }, (_, at) => (
          <span
            key={at}
            className={clsx(
              'h-1.5 flex-1 rounded-full transition-colors duration-300',
              at <= index ? 'bg-primary' : 'bg-border',
            )}
          />
        ))}
      </div>
      <span className="text-small text-text-muted">
        {tn('repair.bookingPage.progress', { step: index + 1, total })}
      </span>
    </div>
  );
}

/** Back, and the button that goes on or sends, in reach of the thumb whatever the question holds. */
export function QuestionNav({
  first,
  sendLabel,
  busy,
  quiet = false,
  testId,
}: {
  readonly first: boolean;
  /** What the last question's button sends; null on the questions before it. */
  readonly sendLabel: string | null;
  readonly busy: boolean;
  /** Another button leads the page now. */
  readonly quiet?: boolean;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div className="sticky bottom-0 z-20 -mx-4 -mb-6 mt-auto flex gap-3 border-t bg-surface px-4 pb-4 pt-3 [border-image:linear-gradient(var(--b-border),var(--b-border))_1/1px_0_0/0_100vw]">
      {first ? null : (
        <button
          type="button"
          aria-label={tn('repair.bookingPage.back')}
          title={tn('repair.bookingPage.back')}
          disabled={busy}
          onClick={() => window.history.back()}
          className="flex min-h-14 w-14 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-text transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
          data-testid={`${testId}-back`}
        >
          <ArrowLeft size={24} aria-hidden />
        </button>
      )}
      <BigButton
        type="submit"
        label={sendLabel ?? tn('repair.bookingPage.next')}
        icon={sendLabel === null ? ArrowRight : Send}
        busy={busy}
        quiet={quiet}
        disabled={busy}
        data-testid={`${testId}-next`}
      />
    </div>
  );
}

/** A group of answers to tap, named above them, with what is still missing under the name. */
export function Choices({
  label,
  error,
  multiple = false,
  scrolls = false,
  className,
  children,
}: {
  readonly label: string;
  readonly error?: string | undefined;
  readonly multiple?: boolean;
  /** The answers stand in one row that is swiped sideways on a phone. */
  readonly scrolls?: boolean;
  readonly className: string;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <div
      role={multiple ? 'group' : 'radiogroup'}
      aria-label={label}
      className="@container flex flex-col gap-2"
    >
      <p className="text-body font-semibold text-text">{label}</p>
      {error === undefined ? null : <Problem text={error} />}
      <div data-scroll-x={scrolls || undefined} className={className}>
        {children}
      </div>
    </div>
  );
}

function Problem({ text }: { readonly text: string }): React.JSX.Element {
  return (
    <p role="alert" className="flex animate-shake items-center gap-2 text-body text-danger">
      <CircleAlert size={20} aria-hidden className="shrink-0" />
      {text}
    </p>
  );
}

export function Choice({
  picked,
  multiple = false,
  onPick,
  className,
  children,
  testId,
}: {
  readonly picked: boolean;
  readonly multiple?: boolean;
  readonly onPick: () => void;
  readonly className?: string;
  readonly children: ReactNode;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      role={multiple ? 'checkbox' : 'radio'}
      aria-checked={picked}
      onClick={onPick}
      data-testid={testId}
      className={clsx(
        'relative flex min-h-14 items-center rounded-md border px-3 py-2 text-body text-text',
        'transition-[transform,background-color,border-color] duration-150 ease-out active:scale-[0.97]',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        picked
          ? 'border-primary bg-info-bg font-semibold ring-1 ring-primary'
          : 'border-border bg-surface',
        className,
      )}
    >
      {children}
    </button>
  );
}

/** What is wrong with the phone, each with its picture; several may be true at once. */
export function ProblemChoices({
  label,
  error,
  picked,
  onChange,
  testId,
}: {
  readonly label: string;
  readonly error: string | undefined;
  readonly picked: readonly PageProblem[];
  readonly onChange: (picked: readonly PageProblem[]) => void;
  readonly testId: string;
}): React.JSX.Element {
  const toggle = (problem: PageProblem): void =>
    onChange(
      picked.includes(problem)
        ? picked.filter((one) => one !== problem)
        : PAGE_PROBLEMS.filter((one) => one === problem || picked.includes(one)),
    );
  return (
    <Choices
      label={label}
      error={error}
      multiple
      className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-2"
    >
      {PAGE_PROBLEMS.map((problem) => {
        const on = picked.includes(problem);
        const Icon = PROBLEM_ICON[problem];
        return (
          <Choice
            key={problem}
            multiple
            picked={on}
            onPick={() => toggle(problem)}
            className="min-h-24 flex-col items-start justify-between gap-2 text-left @max-[19rem]:min-h-14 @max-[19rem]:flex-row @max-[19rem]:items-center @max-[19rem]:justify-start @max-[19rem]:gap-3"
            testId={`${testId}-${problem}`}
          >
            <Icon size={28} aria-hidden className={on ? 'text-primary' : 'text-text-muted'} />
            {on ? (
              <Check
                size={20}
                strokeWidth={3}
                aria-hidden
                className="absolute right-3 top-3 animate-pop-in text-primary"
              />
            ) : null}
            {pageProblemLabel(problem)}
          </Choice>
        );
      })}
    </Choices>
  );
}

export function Line({
  icon: Icon,
  text,
}: {
  readonly icon: LucideIcon;
  readonly text: string;
}): React.JSX.Element {
  return (
    <li className="flex items-start gap-3">
      <Icon size={20} aria-hidden className="mt-0.5 shrink-0 text-text-muted" />
      <span className="min-w-0 break-words">{text}</span>
    </li>
  );
}
