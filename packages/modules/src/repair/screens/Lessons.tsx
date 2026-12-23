/** The pages of Latihan around the real screens: the lessons to choose from, a lesson's opening, its finish. */
import {
  AppShell,
  border,
  Button,
  Confetti,
  color,
  Icon,
  type IconName,
  radius,
  LessonRays,
  LessonScene,
  size,
  space,
  Text,
  touch,
  type,
  useEntrance,
  usePop,
  useStamp,
} from '@bolusi/ui';
import { useState } from 'react';
import { Animated, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { tn } from '../i18n.js';
import type { Lesson, LessonId, Saved } from '../lesson.js';
import { groupsOf, resultOf } from '../lesson-pages.js';
import { useSpoken } from '../lesson-speaker.js';
import { ableLine, chooseLines, missedLine } from '../lesson-voice.js';
import { LessonText } from './LessonText.js';
import { SpeakingHelper } from './SpeakingHelper.js';

const TEST_ID = 'repair.lessons';

const ICON: Readonly<Record<LessonId, IconName>> = {
  receive: 'receivePhone',
  handover: 'handPhone',
  sell: 'sell',
  closeKas: 'closeKas',
  take: 'takeWork',
  finish: 'success',
  decide: 'attention',
  cost: 'bill',
  arrive: 'parts',
  count: 'count',
  order: 'buy',
  part: 'repair',
  wait: 'clock',
  price: 'money',
  send: 'shipping',
  unpack: 'unpacked',
  clock: 'clock',
  chat: 'chat',
  leave: 'calendar',
  kasbon: 'money',
  salary: 'bill',
  hire: 'staff',
  limits: 'limits',
  figures: 'report',
  tell: 'chat',
  ask: 'money',
  claim: 'repair',
  check: 'count',
  deposit: 'buy',
};

/** A stop on the way. */
const DOT = 36;
/** The picture of the lesson to do now, small enough that the way itself stays in sight. */
const LEAD_SCENE = 124;

/** The drawing's widest, so on a tablet it leaves room for the words. */
const SCENE_MAX = 480;

/** The pictures with one person in them, who does the talking. */
const ALONE: ReadonlySet<Lesson['scene']> = new Set([
  'count',
  'photograph',
  'mended',
  'approve',
  'spend',
  'delivery',
  'shelf',
  'request',
  'message',
  'clock',
  'pay',
  'calendar',
  'badge',
  'chart',
]);

/** What stands round the words and the picture of an opening: the strip, the title, the button. */
const INTRO_FRAME = 360;
/** Smaller than this the picture says nothing, and the page scrolls instead. */
const SCENE_MIN = 160;

/** A picture that spans its card or page, whatever that is wide. */
function Scene({
  scene,
  tallest = Infinity,
}: Pick<Lesson, 'scene'> & { readonly tallest?: number }): React.JSX.Element {
  const [width, setWidth] = useState(0);
  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={styles.scene}>
      {width === 0 ? null : (
        <View style={styles.framed}>
          <LessonScene scene={scene} width={Math.min(width, SCENE_MAX, (tallest * 340) / 300)} />
        </View>
      )}
    </View>
  );
}

/** How the way stands at a lesson: behind the person, where they are, or still to come. */
type Stand = 'done' | 'now' | 'later';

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
  const enter = useEntrance();
  // Where the person is on the way: it stands open with its picture. Any other can be opened too.
  const now = lessons.find((lesson) => !finished.has(lesson.id)) ?? null;
  const done = lessons.filter((lesson) => finished.has(lesson.id)).length;
  useSpoken(chooseLines(now));
  const stand = (lesson: Lesson): Stand =>
    lesson === now ? 'now' : finished.has(lesson.id) ? 'done' : 'later';
  return (
    <AppShell
      title={tn('repair.practice.choose')}
      titleVariant="root"
      scrollable
      syncChip={null}
      avatar={<SpeakingHelper size={size.iconState} />}
      testID={TEST_ID}
    >
      <Animated.View style={enter}>
        <View style={styles.progress} testID={`${TEST_ID}.progress`}>
          <Text style={styles.progressText}>
            {tn('repair.practice.progress', { done, count: lessons.length })}
          </Text>
          <View style={styles.track}>
            <View style={[styles.filled, { width: `${(100 * done) / lessons.length}%` }]} />
          </View>
        </View>
        {groupsOf(lessons, atStore).map((group) => (
          <View key={String(group.atStore)}>
            {atStore.length === 0 ? null : group.atStore ? (
              <View style={[styles.group, styles.groupNext]} testID={`${TEST_ID}.atStore`}>
                <Text style={styles.groupTitle}>{tn('repair.practice.atStore')}</Text>
                <Text style={styles.hint}>{tn('repair.practice.atStoreHint')}</Text>
              </View>
            ) : (
              <Text style={[styles.group, styles.groupTitle]}>{tn('repair.practice.onPhone')}</Text>
            )}
            {group.parts.map(({ chapter, lessons: part }) => (
              <View key={chapter}>
                <Text style={[styles.chapter, atStore.length === 0 ? null : styles.chapterIn]}>
                  {tn(`repair.practice.chapter.${chapter}`)}
                </Text>
                {part.map(({ lesson, number }, index) => (
                  <Stop
                    key={lesson.id}
                    lesson={lesson}
                    number={number}
                    stand={stand(lesson)}
                    before={index === 0 ? null : stand(part[index - 1]!.lesson)}
                    last={index === part.length - 1}
                    onPress={() => onLesson(lesson)}
                  />
                ))}
              </View>
            ))}
          </View>
        ))}
        <Pressable
          accessibilityRole="button"
          onPress={onTry}
          testID={`${TEST_ID}.try`}
          style={[styles.tile, now === null ? styles.tileLead : null]}
        >
          <View style={[styles.picture, now === null ? styles.pictureLead : null]}>
            <Icon name="practice" size={size.iconTile} color={color.primary} />
          </View>
          <View style={styles.words}>
            <Text style={[styles.label, now === null ? styles.onLead : null]}>
              {tn('repair.practice.try')}
            </Text>
            <Text style={[styles.hint, now === null ? styles.onLead : null]}>
              {tn('repair.practice.tryHint')}
            </Text>
          </View>
        </Pressable>
      </Animated.View>
    </AppShell>
  );
}

/** One lesson on the way: its number, ticked once done, and the line on to the next. */
function Stop({
  lesson,
  number,
  stand,
  before,
  last,
  onPress,
}: {
  readonly lesson: Lesson;
  readonly number: number;
  readonly stand: Stand;
  /** How it stands with the one before in its part, where the line comes from. */
  readonly before: Stand | null;
  /** The last of its part, where the line ends. */
  readonly last: boolean;
  readonly onPress: () => void;
}): React.JSX.Element {
  const testID = `${TEST_ID}.${lesson.id}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ checked: stand === 'done' }}
      onPress={onPress}
      testID={testID}
      style={styles.stop}
    >
      <View style={styles.rail}>
        {before === null ? null : (
          <View style={[styles.line, styles.lineIn, before === 'done' ? styles.lineDone : null]} />
        )}
        {last ? null : (
          <View style={[styles.line, styles.lineOut, stand === 'done' ? styles.lineDone : null]} />
        )}
        <View
          style={[
            styles.dot,
            stand === 'done' ? styles.dotDone : stand === 'now' ? styles.dotNow : null,
          ]}
        >
          {stand === 'done' ? (
            <View accessibilityLabel={tn('repair.practice.done')} testID={`${testID}.finished`}>
              <Icon name="check" size={size.iconInline} color={color.onPrimary} />
            </View>
          ) : (
            <Text style={[styles.number, stand === 'now' ? styles.onLead : null]}>{number}</Text>
          )}
        </View>
      </View>
      {stand === 'now' ? (
        <View style={styles.lead}>
          <LessonScene scene={lesson.scene} width={LEAD_SCENE} />
          <View style={styles.leadWords}>
            <Text style={[styles.label, styles.onLead]}>{tn(lesson.title)}</Text>
            <Text style={[styles.hint, styles.onLead]}>{tn(lesson.hint)}</Text>
          </View>
        </View>
      ) : (
        <View style={styles.stopWords}>
          <View style={styles.words}>
            <Text style={styles.label}>{tn(lesson.title)}</Text>
            <Text style={styles.hint}>{tn(lesson.hint)}</Text>
          </View>
          <Icon name={ICON[lesson.id]} size={size.iconInline} color={color.textMuted} />
        </View>
      )}
    </Pressable>
  );
}

/** The opening: the customer at the counter says what they need, and the job is named. */
export function LessonIntro({
  lesson,
  onBegin,
}: {
  readonly lesson: Lesson;
  readonly onBegin: () => void;
}): React.JSX.Element {
  useSpoken([[lesson.asks], [lesson.intro]]);
  const bubble = usePop(350);
  const { height } = useWindowDimensions();
  // The words come first: the picture takes the room they leave, at any text size.
  const [asks, setAsks] = useState(0);
  const [intro, setIntro] = useState(0);
  return (
    <AppShell
      title={tn(lesson.title)}
      titleVariant="root"
      scrollable
      syncChip={null}
      avatar={null}
      bottomAction={
        <Button label={tn('repair.practice.begin')} onPress={onBegin} testID={`${TEST_ID}.begin`} />
      }
      testID={`${TEST_ID}.intro`}
    >
      <Animated.View
        style={[styles.bubble, bubble]}
        onLayout={(event) => setAsks(event.nativeEvent.layout.height)}
      >
        <LessonText text={tn(lesson.asks)} beside={space.lg * 4} style={styles.asks} />
        <View style={[styles.tail, ALONE.has(lesson.scene) ? styles.tailMiddle : null]} />
      </Animated.View>
      <Scene
        scene={lesson.scene}
        tallest={Math.max(SCENE_MIN, height - INTRO_FRAME - asks - intro)}
      />
      <View style={styles.task} onLayout={(event) => setIntro(event.nativeEvent.layout.height)}>
        <SpeakingHelper size={size.iconState} />
        <View style={styles.words}>
          <LessonText
            text={tn(lesson.intro)}
            beside={space.lg * 2 + space.md + size.iconState}
            style={styles.said}
          />
        </View>
      </View>
    </AppShell>
  );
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
}: {
  readonly lesson: Lesson;
  readonly saved: Saved;
  /** The lesson to go on with; null once this device's own are done. */
  readonly next: Lesson | null;
  /** Some are left, done on another device. */
  readonly left: boolean;
  readonly onContinue: (next: Lesson) => void;
  /** To the lessons. */
  readonly onNext: () => void;
  readonly onAgain: () => void;
}): React.JSX.Element {
  useSpoken([ableLine(lesson)]);
  const card = useStamp();
  const tick = usePop(420);
  const helper = usePop(160);
  const [first, ...rest] = resultOf(lesson, saved);
  // The words come first: at a large text size the helper takes the room they leave, or none.
  const [room, setRoom] = useState(0);
  const [words, setWords] = useState(0);
  const helperSize = Math.min(112, room - words - space.lg);
  return (
    <View style={styles.done} testID={`${TEST_ID}.done`}>
      <Confetti />
      <View style={styles.doneBody} onLayout={(event) => setRoom(event.nativeEvent.layout.height)}>
        <Animated.View style={[styles.star, helper]}>
          <LessonRays />
          {helperSize < size.iconState ? null : <SpeakingHelper size={helperSize} />}
        </Animated.View>
        {/* On white, where no falling paper takes a letter away. */}
        <Animated.View
          style={[styles.praise, card]}
          onLayout={(event) => setWords(event.nativeEvent.layout.height)}
        >
          <View style={styles.doneWords}>
            <Text style={[styles.title, styles.able]}>{tn('repair.practice.praise')}</Text>
            <LessonText
              text={tn(lesson.able)}
              beside={space.lg * 4}
              style={[styles.said, styles.able]}
            />
          </View>
          <View style={styles.result}>
            <View style={styles.words}>
              {first === undefined ? null : <Text style={styles.label}>{first}</Text>}
              {rest.map((line) => (
                <Text key={line} style={styles.said}>
                  {line}
                </Text>
              ))}
            </View>
            <Animated.View style={[styles.tick, tick]}>
              <Icon name="check" size={size.iconTile} color={color.onSuccessBg} />
            </Animated.View>
          </View>
        </Animated.View>
      </View>
      <View style={styles.doneActions}>
        {next === null ? (
          <Text style={[styles.label, styles.onLead, styles.able]}>
            {tn(left ? 'repair.practice.hereDone' : 'repair.practice.allDone')}
          </Text>
        ) : (
          <Button
            label={tn('repair.practice.continue', { title: tn(next.title) })}
            variant="secondary"
            onPress={() => onContinue(next)}
            testID={`${TEST_ID}.continue`}
          />
        )}
        <View style={styles.pair}>
          <Quiet
            label={tn('repair.practice.again')}
            onPress={onAgain}
            testID={`${TEST_ID}.again`}
          />
          <Quiet label={tn('repair.practice.next')} onPress={onNext} testID={`${TEST_ID}.next`} />
        </View>
      </View>
    </View>
  );
}

/** The job was saved with another answer than the one asked, so it is not praised but done over. */
export function LessonMissed({
  lesson,
  onNext,
  onAgain,
}: {
  readonly lesson: Lesson;
  readonly onNext: () => void;
  readonly onAgain: () => void;
}): React.JSX.Element {
  useSpoken([missedLine(lesson)]);
  const helper = usePop(160);
  return (
    <View style={styles.missed} testID={`${TEST_ID}.missed`}>
      <View style={styles.doneBody}>
        <Animated.View style={helper}>
          <SpeakingHelper size={112} calm />
        </Animated.View>
        <View style={styles.doneWords}>
          <Text style={[styles.title, styles.able]}>{tn('repair.practice.missed')}</Text>
          <LessonText
            text={tn(lesson.missed)}
            beside={space.lg * 2}
            style={[styles.said, styles.able]}
          />
        </View>
      </View>
      <View style={styles.doneActions}>
        <Button label={tn('repair.practice.again')} onPress={onAgain} testID={`${TEST_ID}.again`} />
        <Button
          label={tn('repair.practice.next')}
          variant="secondary"
          onPress={onNext}
          testID={`${TEST_ID}.next`}
        />
      </View>
    </View>
  );
}

/** A button on the page's own blue, where only its edge stands out beside the way on. */
function Quiet({
  label,
  onPress,
  testID,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.quiet, pressed ? styles.quietPressed : null]}
      testID={testID}
    >
      <Text style={styles.quietLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  missed: { flex: 1, padding: space.lg, backgroundColor: color.surface },
  scene: { alignItems: 'center' },
  progress: { gap: space.sm },
  progressText: { ...type.bodySm, color: color.textMuted },
  track: {
    height: space.sm,
    borderRadius: radius.full,
    overflow: 'hidden',
    backgroundColor: color.border,
  },
  filled: { height: '100%', borderRadius: radius.full, backgroundColor: color.success },
  chapter: { ...type.heading, color: color.text, marginTop: space.xl, marginBottom: space.sm },
  // Under a group's own title it is the smaller of the two.
  chapterIn: { ...type.bodyBold, color: color.textMuted, marginTop: space.lg },
  group: { marginTop: space.xl },
  groupNext: {
    paddingTop: space.xl,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
  },
  groupTitle: { ...type.title, color: color.text },
  stop: { flexDirection: 'row', gap: space.md, minHeight: touch.row },
  rail: { width: DOT, alignItems: 'center' },
  // Runs behind the dots from one to the next.
  line: { position: 'absolute', width: 3, backgroundColor: color.border },
  lineIn: { top: 0, height: space.md + DOT / 2 },
  lineOut: { top: space.md + DOT / 2, bottom: 0 },
  lineDone: { backgroundColor: color.success },
  dot: {
    width: DOT,
    height: DOT,
    marginTop: space.md,
    borderRadius: radius.full,
    borderWidth: 2,
    borderColor: color.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.surface,
  },
  dotDone: { backgroundColor: color.success, borderColor: color.success },
  dotNow: { backgroundColor: color.primary, borderColor: color.primary },
  number: { ...type.bodyBold, color: color.textMuted },
  stopWords: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
  },
  lead: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: space.sm,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: color.primary,
  },
  leadWords: { flex: 1, paddingHorizontal: space.md, paddingVertical: space.sm, gap: space.xs },
  tile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    marginTop: space.xl,
    padding: space.lg,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  tileLead: { backgroundColor: color.primary, borderColor: color.primary },
  picture: {
    width: touch.primary,
    height: touch.primary,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.infoBg,
  },
  pictureLead: { backgroundColor: color.onPrimary },
  words: { flex: 1 },
  label: { ...type.heading, color: color.text },
  hint: { ...type.bodySm, color: color.textMuted },
  onLead: { color: color.onPrimary },
  title: { ...type.title, color: color.text },
  said: { ...type.body, color: color.text },
  bubble: {
    padding: space.lg,
    marginBottom: space.lg,
    borderRadius: radius.md,
    backgroundColor: color.infoBg,
  },
  asks: { ...type.heading, color: color.text },
  // Points at the customer, who stands on the left of the picture.
  tail: {
    position: 'absolute',
    left: space.xl * 2,
    bottom: -space.sm,
    width: space.lg,
    height: space.lg,
    backgroundColor: color.infoBg,
    transform: [{ rotate: '45deg' }],
  },
  // Over the head of someone who stands alone, in the middle.
  tailMiddle: { left: '50%', marginLeft: -space.sm },
  framed: { borderRadius: radius.md, overflow: 'hidden' },
  task: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.lg },
  done: { flex: 1, padding: space.lg, backgroundColor: color.primary, overflow: 'hidden' },
  // Over the falling paper, so the words stay readable.
  doneBody: {
    zIndex: 1,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.lg,
    marginBottom: space.lg,
  },
  doneWords: { alignSelf: 'stretch', gap: space.sm },
  able: { textAlign: 'center' },
  praise: {
    alignSelf: 'stretch',
    gap: space.lg,
    padding: space.lg,
    borderRadius: radius.md,
    backgroundColor: color.surface,
  },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    padding: space.lg,
    borderRadius: radius.md,
    backgroundColor: color.successBg,
  },
  tick: {
    width: touch.primary,
    height: touch.primary,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.surface,
  },
  // The light behind it reaches past the words, under them.
  star: { alignItems: 'center', justifyContent: 'center' },
  doneActions: { zIndex: 1, gap: space.md },
  // Side by side while both fit whole, else one under the other.
  quiet: {
    flexGrow: 1,
    minHeight: touch.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.onPrimary,
  },
  quietPressed: { backgroundColor: color.primaryPressed },
  quietLabel: { ...type.bodyBold, color: color.onPrimary, textAlign: 'center' },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
});
