/** Latihan offered to someone new on the phone, and what a colleague has done of it. */
import {
  Chip,
  ConfirmSheet,
  LessonScene,
  radius,
  size,
  space,
  Text,
  color,
  type,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { tn } from '../i18n.js';
import { useSpoken } from '../lesson-speaker.js';
import { OFFER_LINE } from '../lesson-voice.js';
import { lessonsFor } from '../lessons.js';
import { usePracticeOffer, usePracticeProgress } from '../practice-marks.js';
import type { PracticeStart } from '../start.js';
import { SpeakingHelper } from './SpeakingHelper.js';

const SCENE_WIDTH = 220;

/** Asked once of each person, over the place they land on; "Nanti saja" leaves it to its button. */
export function PracticeOffer({
  start,
  onPractice,
}: {
  readonly start: PracticeStart;
  readonly onPractice: () => void;
}): React.JSX.Element | null {
  const { offered, answered } = usePracticeOffer();
  const first = lessonsFor(start)[0];
  const shown = offered && first !== undefined;
  useSpoken(shown ? [OFFER_LINE] : []);
  if (!shown) return null;
  return (
    <ConfirmSheet
      picture={
        <View style={styles.picture}>
          <View style={styles.scene}>
            <LessonScene scene={first.scene} width={SCENE_WIDTH} />
          </View>
          <View style={styles.helper}>
            <SpeakingHelper size={size.iconState} />
          </View>
        </View>
      }
      title={tn('repair.practice.offer')}
      message={tn('repair.practice.offerHint')}
      confirmLabel={tn('repair.practice.offerYes')}
      tone="primary"
      onConfirm={() => {
        answered();
        onPractice();
      }}
      cancelLabel={tn('repair.practice.offerLater')}
      onCancel={answered}
      testID="repair.practice.offer"
    />
  );
}

/** On a colleague's page in Karyawan: how many of their lessons are done, and which. */
export function PracticeProgress({
  userId,
}: {
  readonly userId: string;
}): React.JSX.Element | null {
  const progress = usePracticeProgress(userId);
  if (progress === null) return null;
  const { done, left } = progress;
  return (
    <View style={styles.progress} testID="repair.practice.progress">
      <Text style={styles.label}>{tn('repair.practice.title')}</Text>
      <Text style={styles.count}>
        {done.length === 0
          ? tn('repair.practice.progressNone')
          : tn('repair.practice.progress', {
              done: String(done.length),
              count: String(done.length + left.length),
            })}
      </Text>
      <View style={styles.lessons}>
        {done.map((lesson) => (
          <Chip key={lesson.id} label={tn(lesson.title)} icon="success" tone="success" />
        ))}
        {left.map((lesson) => (
          <Chip key={lesson.id} label={tn(lesson.title)} icon="practice" />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  picture: { alignSelf: 'center', marginBottom: space.xl },
  scene: { borderRadius: radius.md, overflow: 'hidden' },
  // Half over the picture's corner, as whoever is asking.
  helper: { position: 'absolute', right: -space.md, bottom: -space.md },
  label: { ...type.bodyBold, color: color.text },
  progress: { marginBottom: space.lg },
  count: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  lessons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm },
});
