/** The strip that stays over every screen while practising: this is not the store, and the way back. */
import {
  Button,
  CoachedView,
  color,
  Icon,
  radius,
  size,
  space,
  Text,
  TextButton,
  touch,
  type,
  useEntrance,
} from '@bolusi/ui';
import { useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

import { tn } from '../i18n.js';
import type { Practice } from '../practice.js';
import { useSpoken } from '../lesson-speaker.js';
import { SpeakingHelper } from './SpeakingHelper.js';
import { LESSON_READ_ID, type LessonSaid } from '../lesson-walk.js';

export function PracticeBar({
  practice,
  onLeave,
  topInset,
  lesson,
}: {
  readonly practice: Pick<Practice, 'said'>;
  readonly onLeave: () => void;
  /** Room for the phone's own status bar, which takes the strip's colour. */
  readonly topInset: number;
  /** The lesson's sentence now; absent when practising freely. */
  readonly lesson?: LessonSaid | null | undefined;
}): React.JSX.Element {
  useSpoken(lesson === undefined || lesson === null ? [] : [[lesson.say]]);
  if (lesson !== undefined && lesson !== null) {
    return (
      <View
        style={{ paddingTop: topInset, backgroundColor: color.warningBg }}
        testID="repair.practice"
      >
        <View style={styles.standing}>
          <Icon name="practice" size={size.iconChip} color={color.warning} />
          <Text style={styles.reminder}>
            {tn('repair.practice.title')} · {tn('repair.practice.safe')}
          </Text>
          <TextButton
            label={tn('repair.practice.leave')}
            onPress={onLeave}
            testID="repair.practice.leave"
          />
        </View>
        <Told key={lesson.say} said={lesson} />
      </View>
    );
  }
  return (
    <View style={[styles.bar, { paddingTop: topInset + space.sm }]} testID="repair.practice">
      <View style={styles.picture}>
        <Icon name="practice" size={size.iconInline} color={color.onPrimary} />
      </View>
      <View style={styles.words}>
        <Text style={styles.title}>{tn('repair.practice.title')}</Text>
        <Text style={styles.said} accessibilityLiveRegion="polite" testID="repair.practice.said">
          {tn(practice.said)}
        </Text>
      </View>
      <Button
        label={tn('repair.practice.leave')}
        variant="secondary"
        size="compact"
        onPress={onLeave}
        testID="repair.practice.leave"
      />
    </View>
  );
}

/** Taller than two lines beside its button, a sentence takes the whole width and the button goes under. */
const LONG = type.heading.lineHeight * 2.6;

/** The helper with the sentence, and for something only to be read the button that says it was. */
function Told({ said: { say, onRead } }: { readonly said: LessonSaid }): React.JSX.Element {
  const [long, setLong] = useState(false);
  const read =
    onRead === undefined ? null : (
      <Button
        label={tn('repair.practice.oke')}
        variant="secondary"
        size="compact"
        onPress={onRead}
        testID={LESSON_READ_ID}
      />
    );
  return (
    <View style={[styles.bar, styles.lesson]}>
      <SpeakingHelper size={size.iconState} />
      <View
        style={styles.told}
        onLayout={(event) => {
          if (read !== null && event.nativeEvent.layout.height > LONG) setLong(true);
        }}
      >
        <Said text={tn(say)} />
        {long ? read : null}
      </View>
      {long ? null : read}
    </View>
  );
}

/** The sentence, which rises in each time there is a new one. */
function Said({ text }: { readonly text: string }): React.JSX.Element {
  const enter = useEntrance({ from: 'below' });
  return (
    <Animated.View style={enter}>
      {/* Known to the lesson's hand, which keeps off the words. */}
      <CoachedView testID="repair.practice.sentence">
        <Text
          style={styles.sentence}
          accessibilityLiveRegion="polite"
          testID="repair.practice.said"
        >
          {text}
        </Text>
      </CoachedView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
    backgroundColor: color.warningBg,
  },
  picture: {
    width: size.control,
    height: size.control,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.warning,
  },
  words: { flex: 1 },
  told: { flex: 1, gap: space.sm },
  standing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingLeft: space.lg,
    paddingRight: space.sm,
    paddingTop: space.xs,
  },
  reminder: { ...type.caption, color: color.warning, flex: 1 },
  lesson: { minHeight: touch.row },
  sentence: { ...type.heading, color: color.warning },
  title: { ...type.bodyBold, color: color.warning },
  said: { ...type.bodySm, color: color.warning },
});
