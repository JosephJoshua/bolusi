/** "Latihan" on the PC: the same counter over the made-up store, with nothing kept when it is left. */
import { practiceControls } from '@bolusi/device/practice';
import { practiceNames, PRACTICE_STORE_NAME, usePractice } from '@bolusi/modules/repair/practice';
import {
  LESSON_READ,
  LessonCoach,
  LessonDone,
  LessonIntro,
  LessonList,
  LessonMissed,
  PracticeBar,
  RepairRuntimeProvider,
  useLessonOutcome,
  useLessonPages,
  type IntakeDraft,
  type LearnPage,
  type Lesson,
  type LessonPages,
  type PracticePort,
  type PracticeStart,
} from '@bolusi/modules/repair/desktop';
import { parseSalesDraft, type SaleDraftKeeping } from '@bolusi/modules/sales/desktop';
import { useCallback, useMemo, useRef, useState, type ComponentProps } from 'react';

import { Counter, type CounterPerson } from './Counter.js';
import { TitleBar } from './TitleBar.js';

/** The unfinished intake and the carts at Jual, held only as long as this window shows them. */
export function useWindowDrafts(): {
  readonly restoredDraft: IntakeDraft | null;
  readonly onDraftChange: (draft: IntakeDraft | null) => void;
  readonly salesKeeping: SaleDraftKeeping;
} {
  // One intake for the whole PC, as the core keeps it: whoever is here may carry on with it.
  const [restoredDraft, onDraftChange] = useState<IntakeDraft | null>(null);
  // The carts at Jual, kept for the PC as the core keeps them, so leaving Jual keeps them too.
  const [salesDraft, setSalesDraft] = useState<unknown>(null);
  const salesKept = useRef<unknown>(null);
  const salesKeeping = useMemo<SaleDraftKeeping>(
    () => ({
      restored: parseSalesDraft(salesDraft),
      onChange: (next) => {
        if (JSON.stringify(salesKept.current) === JSON.stringify(next)) return;
        salesKept.current = next;
        setSalesDraft(next);
      },
    }),
    [salesDraft],
  );
  return { restoredDraft, onDraftChange, salesKeeping };
}

/** Whether this window practises, and the page a lesson was opened from, to go back to once. */
export function usePractising(): {
  readonly practising: PracticeStart | null;
  readonly leave: () => void;
} & Pick<ComponentProps<typeof Counter>, 'onPractice' | 'learnedOn' | 'onLearnedOn'> {
  const [practising, setPractising] = useState<PracticeStart | null>(null);
  const [learnedOn, setLearnedOn] = useState<LearnPage | null>(null);
  const onLearnedOn = useCallback(() => setLearnedOn(null), []);
  return {
    practising,
    leave: () => {
      setLearnedOn(practising?.from?.page ?? null);
      setPractising(null);
    },
    onPractice: setPractising,
    learnedOn,
    onLearnedOn,
  };
}

interface PractisingProps {
  readonly start: PracticeStart;
  readonly person: CounterPerson;
  readonly onLeave: () => void;
  /** The real store's records, where a lesson done is noted. */
  readonly records: PracticePort;
}

/** Latihan: its lessons, and the made-up store each is done in, as new each time. */
export function PracticeCounter({
  start,
  person,
  onLeave,
  records,
}: PractisingProps): React.JSX.Element {
  const { page, lessons, atStore, finished, after, show, back, end } = useLessonPages(
    start,
    onLeave,
    records,
  );
  if (page.kind === 'store') {
    return (
      <PracticeStore
        start={start}
        person={person}
        lesson={page.lesson}
        onLeave={back}
        onEnd={end}
      />
    );
  }
  const again = (lesson: Lesson): void => show({ kind: 'intro', lesson });
  return (
    <div className="flex h-full flex-col bg-surface">
      <TitleBar storeName={PRACTICE_STORE_NAME} />
      <PracticeBar practice={{ said: 'repair.practice.safe' }} onLeave={back} />
      {page.kind === 'list' ? (
        <LessonList
          lessons={lessons}
          atStore={atStore}
          finished={finished}
          onLesson={again}
          onTry={() => show({ kind: 'store', lesson: null })}
        />
      ) : page.kind === 'intro' ? (
        <LessonIntro
          lesson={page.lesson}
          onBegin={() => show({ kind: 'store', lesson: page.lesson })}
        />
      ) : page.kind === 'done' ? (
        <LessonDone
          lesson={page.lesson}
          saved={page.saved}
          next={after(page.lesson)}
          left={lessons.some(({ id }) => !finished.has(id))}
          onContinue={again}
          onNext={back}
          onAgain={() => again(page.lesson)}
        />
      ) : (
        <LessonMissed lesson={page.lesson} onNext={back} onAgain={() => again(page.lesson)} />
      )}
    </div>
  );
}

function PracticeStore({
  start,
  person,
  lesson,
  onLeave,
  onEnd,
}: {
  readonly start: PracticeStart;
  readonly person: CounterPerson;
  /** The lesson being done here; null to do anything. */
  readonly lesson: Lesson | null;
  readonly onLeave: () => void;
  readonly onEnd: LessonPages['end'];
}): React.JSX.Element {
  const { ended, progress, hear } = useLessonOutcome(lesson, onEnd);
  const practice = usePractice(start, Date.now, hear, lesson?.as);
  const drafts = useWindowDrafts();
  const names = useMemo(
    () => practiceNames(practice.userId, person.name),
    [practice.userId, person.name],
  );
  const [{ staff, overview, chat }] = useState(() =>
    practiceControls({
      hasPermission: start.hasPermission,
      chats: start.chats,
      name: person.name,
      names,
      storeName: PRACTICE_STORE_NAME,
      now: Date.now,
      hear,
    }),
  );
  return (
    <RepairRuntimeProvider runtime={practice.runtime}>
      <Counter
        storeName={PRACTICE_STORE_NAME}
        storeKind="store"
        person={{ ...person, userId: practice.userId }}
        nameOf={(userId) => names[userId] ?? null}
        settings={{ staff }}
        overview={overview}
        chat={chat}
        chatAnnounces={false}
        chatOversees={false}
        menuItems={[]}
        {...drafts}
        practiceBar={
          // In a lesson what was printed or sent is part of the story, so the strip does not deny it.
          <PracticeBar
            practice={lesson === null ? practice : { said: 'repair.practice.safe' }}
            onLeave={onLeave}
          />
        }
      />
      {lesson === null || ended ? null : (
        <LessonCoach
          lesson={lesson}
          progress={progress}
          onRead={(say) => hear(LESSON_READ, { say })}
        />
      )}
    </RepairRuntimeProvider>
  );
}
