/** The app, and "Latihan" in its place while the person signed in is practising. */
import { practiceNames, PRACTICE_STORE_NAME, usePractice } from '@bolusi/modules/repair/practice';
import {
  LESSON_READ,
  LessonCoach,
  LessonDone,
  LessonIntro,
  LessonList,
  LessonMissed,
  PracticeBar,
  type LearnPage,
  type Lesson,
  LessonSpeakerProvider,
  type LessonVoice,
  type LessonPages,
  type LessonSaid,
  type PracticeStart,
  useLessonOutcome,
  useLessonPages,
} from '@bolusi/modules/repair/screens';
import { CoachProvider, CoachRegistry } from '@bolusi/ui';
import { practiceControls } from '@bolusi/device/practice';
import { systemClock } from '@bolusi/device/ports/clock';
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import App, { topInset, type AppProps } from '../../App.js';
import { useHardwareBack } from '../navigation/useHardwareBack.js';
import { HeldApp } from '../bootstrap/HeldApp.js';

interface Practising {
  readonly userId: string;
  readonly start: PracticeStart;
}

export function AppWithPractice({
  lessonVoice,
  ...props
}: AppProps & {
  /** The recordings of Latihan; absent where the app has no player. */
  readonly lessonVoice?: LessonVoice | undefined;
  /** Whether the person signed in sees here only what this phone keeps anyway (`HeldApp`). */
  readonly keepsThroughLock: boolean;
}): React.JSX.Element {
  const [practising, setPractising] = useState<Practising | null>(null);
  // The page a lesson was opened from, to go back to once.
  const [learnedOn, setLearnedOn] = useState<LearnPage | null>(null);
  const signedIn = props.locked ? null : (props.session?.userId ?? null);
  // A lock, someone else signing in, or a tapped notification or something shared in (both are
  // about the real store) ends it.
  const goesOn =
    practising !== null &&
    practising.userId === signedIn &&
    (props.pushRoute === null || props.pushRoute === undefined) &&
    (props.sharedIn === null || props.sharedIn === undefined);
  useEffect(() => {
    if (!goesOn) setPractising(null);
  }, [goesOn]);
  return (
    // Round the app too, where Latihan is offered aloud.
    <LessonSpeakerProvider voice={lessonVoice}>
      {goesOn ? (
        <Practice
          {...props}
          start={practising.start}
          onLeave={() => {
            setLearnedOn(practising.start.from?.page ?? null);
            setPractising(null);
          }}
        />
      ) : (
        <HeldApp
          {...props}
          learnedOn={signedIn === null ? null : learnedOn}
          onLearnedOn={() => setLearnedOn(null)}
          onPractice={
            signedIn === null ? undefined : (start) => setPractising({ userId: signedIn, start })
          }
        />
      )}
    </LessonSpeakerProvider>
  );
}

const nothing = (): void => undefined;
const nothingDone = (): Promise<void> => Promise.resolve();

/** Latihan: its lessons, and the made-up store each is done in, as new each time. */
function Practice(
  props: AppProps & { readonly start: PracticeStart; readonly onLeave: () => void },
): React.JSX.Element {
  const { page, lessons, atStore, finished, after, show, back, end } = useLessonPages(
    props.start,
    props.onLeave,
    props.repair?.conflicts,
  );
  const top = topInset(useContext(SafeAreaInsetsContext));
  // The made-up store's own app answers back while it is shown.
  useHardwareBack(() => {
    if (page.kind === 'store') return false;
    back();
    return true;
  });
  if (page.kind === 'store') {
    return <PracticeApp {...props} lesson={page.lesson} onLeave={back} onEnd={end} />;
  }
  const again = (lesson: Lesson): void => show({ kind: 'intro', lesson });
  return (
    <View style={{ flex: 1 }}>
      <PracticeBar practice={{ said: 'repair.practice.safe' }} topInset={top} onLeave={back} />
      {page.kind === 'missed' ? (
        <LessonMissed lesson={page.lesson} onNext={back} onAgain={() => again(page.lesson)} />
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
      ) : page.kind === 'list' ? (
        <LessonList
          lessons={lessons}
          atStore={atStore}
          finished={finished}
          onLesson={again}
          onTry={() => show({ kind: 'store', lesson: null })}
        />
      ) : (
        <LessonIntro
          lesson={page.lesson}
          onBegin={() => show({ kind: 'store', lesson: page.lesson })}
        />
      )}
    </View>
  );
}

/**
 * The same screens over the made-up store. Only what the phone itself is (its language, its state)
 * comes from the real app; everything that reads or writes the store or the person stays behind.
 */
function PracticeApp({
  start,
  lesson,
  onLeave,
  onEnd,
  ...real
}: AppProps & {
  readonly start: PracticeStart;
  /** The lesson being done here; null to do anything. */
  readonly lesson: Lesson | null;
  readonly onLeave: () => void;
  readonly onEnd: LessonPages['end'];
}): React.JSX.Element {
  const { ended, progress, hear } = useLessonOutcome(lesson, onEnd);
  const practice = usePractice(start, real.clock ?? systemClock.now, hear, lesson?.as);
  const [registry] = useState(() => new CoachRegistry());
  const [said, setSaid] = useState<LessonSaid | null>(null);
  const say = useCallback(
    (next: LessonSaid) => setSaid((before) => (before?.say === next.say ? before : next)),
    [],
  );
  const me = real.users?.find((user) => user.id === real.session?.userId);
  const users = useMemo(
    () => (me === undefined ? [] : [{ ...me, id: practice.userId }]),
    [me, practice.userId],
  );
  const names = useMemo(
    () => practiceNames(practice.userId, me?.name ?? ''),
    [practice.userId, me?.name],
  );
  const [{ staff, overview, chat }] = useState(() =>
    practiceControls({
      hasPermission: start.hasPermission,
      chats: start.chats,
      name: me?.name ?? '',
      names,
      storeName: PRACTICE_STORE_NAME,
      now: real.clock ?? systemClock.now,
      hear,
    }),
  );
  const [deviceDrafts, setDeviceDrafts] = useState<Readonly<Record<string, unknown>>>({});
  const app = (
    <App
      practice={{
        bar: (topInset) => (
          <PracticeBar
            practice={practice}
            onLeave={onLeave}
            topInset={topInset}
            // A lesson goes on: what was held back is for whoever tries things alone.
            lesson={practice.held && lesson === null ? null : said}
          />
        ),
        onLeave,
      }}
      device={real.device}
      users={users}
      usersError={null}
      names={names}
      pinRow={() => null}
      now={real.now}
      clock={real.clock}
      session={{ userId: practice.userId }}
      locked={false}
      repair={practice.runtime}
      staff={staff}
      overview={overview}
      chat={chat}
      deviceDrafts={deviceDrafts}
      onDeviceDraftChange={(moduleId, draft) =>
        setDeviceDrafts((drafts) => ({ ...drafts, [moduleId]: draft }))
      }
      sync={real.sync}
      onSyncNow={nothing}
      onRetryMedia={nothing}
      onRetryUsers={nothing}
      onSubmitPin={nothing}
      onChangePin={nothingDone}
      canUnlock={false}
      listPinTargets={() => Promise.resolve([])}
      onClearLockout={nothingDone}
      canReset={false}
      onResetPin={nothingDone}
      onSelectLocale={nothing}
      locale={real.locale}
      deviceInfo={{ ...real.deviceInfo, storeName: PRACTICE_STORE_NAME, storeKind: 'store' }}
      enrollment={real.enrollment}
    />
  );
  if (lesson === null) return app;
  return (
    <CoachProvider value={registry}>
      {app}
      {ended ? null : (
        <LessonCoach
          lesson={lesson}
          progress={progress}
          registry={registry}
          onSay={say}
          onRead={(read) => hear(LESSON_READ, { say: read })}
        />
      )}
    </CoachProvider>
  );
}
