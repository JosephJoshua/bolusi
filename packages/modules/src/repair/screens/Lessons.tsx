/** The pages of Latihan around the real screens: the lessons to choose from, a lesson's opening, its finish. */
import {
  AppShell,
  border,
  Button,
  Chip,
  Confetti,
  color,
  Icon,
  type IconName,
  radius,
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
import { sentenceLines } from '../lesson-lines.js';
import { resultOf } from '../lesson-pages.js';
import { useSpoken } from '../lesson-speaker.js';
import { ableLine, chooseLines, missedLine } from '../lesson-voice.js';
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
  leave: 'calendar',
  kasbon: 'money',
  salary: 'bill',
  hire: 'staff',
  limits: 'limits',
  figures: 'report',
};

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
  const enter = useEntrance();
  // The one to do now leads with its picture; the rest wait as rows.
  const lead = lessons.find((lesson) => !finished.has(lesson.id)) ?? null;
  useSpoken(chooseLines(lead));
  return (
    <AppShell
      title={tn('repair.practice.choose')}
      titleVariant="root"
      scrollable
      syncChip={null}
      avatar={<SpeakingHelper size={size.iconState} />}
      testID={TEST_ID}
    >
      <Animated.View style={[styles.list, enter]}>
        {lead === null ? null : (
          <Pressable
            accessibilityRole="button"
            onPress={() => onLesson(lead)}
            testID={`${TEST_ID}.${lead.id}`}
            style={styles.lead}
          >
            <Scene scene={lead.scene} />
            <View style={styles.leadWords}>
              <Text style={[styles.title, styles.onLead]}>{tn(lead.title)}</Text>
              <Text style={[styles.said, styles.onLead]}>{tn(lead.hint)}</Text>
            </View>
          </Pressable>
        )}
        {lessons
          .filter((lesson) => lesson !== lead)
          .map((lesson) => (
            <Row
              key={lesson.id}
              icon={ICON[lesson.id]}
              label={tn(lesson.title)}
              hint={tn(lesson.hint)}
              done={finished.has(lesson.id)}
              onPress={() => onLesson(lesson)}
              testID={`${TEST_ID}.${lesson.id}`}
            />
          ))}
        <Row
          icon="practice"
          label={tn('repair.practice.try')}
          hint={tn('repair.practice.tryHint')}
          leads={lead === null}
          onPress={onTry}
          testID={`${TEST_ID}.try`}
        />
      </Animated.View>
    </AppShell>
  );
}

function Row({
  icon,
  label,
  hint,
  done = false,
  leads = false,
  onPress,
  testID,
}: {
  readonly icon: IconName;
  readonly label: string;
  readonly hint: string;
  readonly done?: boolean | undefined;
  readonly leads?: boolean | undefined;
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      testID={testID}
      style={[styles.tile, leads ? styles.tileLead : null]}
    >
      <View style={[styles.picture, leads ? styles.pictureLead : null]}>
        <Icon name={icon} size={size.iconTile} color={color.primary} />
      </View>
      <View style={styles.words}>
        <Text style={[styles.label, leads ? styles.onLead : null]}>{label}</Text>
        <Text style={[styles.hint, leads ? styles.onLead : null]}>{hint}</Text>
        {done ? (
          <View style={styles.chip}>
            <Chip
              label={tn('repair.practice.done')}
              icon="success"
              tone="success"
              testID={`${testID}.finished`}
            />
          </View>
        ) : null}
      </View>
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
        <Text style={styles.asks}>{sentenceLines(tn(lesson.asks))}</Text>
        <View style={[styles.tail, ALONE.has(lesson.scene) ? styles.tailMiddle : null]} />
      </Animated.View>
      <Scene
        scene={lesson.scene}
        tallest={Math.max(SCENE_MIN, height - INTRO_FRAME - asks - intro)}
      />
      <View style={styles.task} onLayout={(event) => setIntro(event.nativeEvent.layout.height)}>
        <SpeakingHelper size={size.iconState} />
        <Text style={[styles.said, styles.words]}>{sentenceLines(tn(lesson.intro))}</Text>
      </View>
    </AppShell>
  );
}

/** The finish: what was made, and what comes next. */
export function LessonDone({
  lesson,
  saved,
  onNext,
  onAgain,
}: {
  readonly lesson: Lesson;
  readonly saved: Saved;
  /** To the lessons. */
  readonly onNext: () => void;
  readonly onAgain: () => void;
}): React.JSX.Element {
  useSpoken([ableLine(lesson)]);
  const card = useStamp();
  const tick = usePop(420);
  const helper = usePop(160);
  const [first, ...rest] = resultOf(lesson, saved);
  return (
    <View style={styles.done} testID={`${TEST_ID}.done`}>
      <Confetti />
      <View style={styles.doneBody}>
        <Animated.View style={helper}>
          <SpeakingHelper size={112} />
        </Animated.View>
        <View style={styles.doneWords}>
          <Text style={[styles.title, styles.onLead]}>{tn('repair.practice.praise')}</Text>
          <Text style={[styles.said, styles.onLead, styles.able]}>{tn(lesson.able)}</Text>
        </View>
        <Animated.View style={[styles.result, card]}>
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
        </Animated.View>
      </View>
      <View style={styles.doneActions}>
        <Button
          label={tn('repair.practice.next')}
          variant="secondary"
          onPress={onNext}
          testID={`${TEST_ID}.next`}
        />
        <Button label={tn('repair.practice.again')} onPress={onAgain} testID={`${TEST_ID}.again`} />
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
          <Text style={styles.title}>{tn('repair.practice.missed')}</Text>
          <Text style={[styles.said, styles.able]}>{tn(lesson.missed)}</Text>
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

const styles = StyleSheet.create({
  missed: { flex: 1, padding: space.lg, backgroundColor: color.surface },
  list: { gap: space.md },
  scene: { alignItems: 'center' },
  lead: { borderRadius: radius.md, overflow: 'hidden', backgroundColor: color.primary },
  leadWords: { padding: space.lg, gap: space.xs },
  tile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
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
  chip: { marginTop: space.sm, alignItems: 'flex-start' },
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
  doneBody: { zIndex: 1, flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.xl },
  doneWords: { alignItems: 'center', gap: space.sm },
  able: { textAlign: 'center' },
  result: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    padding: space.lg,
    borderRadius: radius.md,
    backgroundColor: color.surface,
  },
  tick: {
    width: touch.primary,
    height: touch.primary,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.successBg,
  },
  doneActions: { gap: space.md },
});
