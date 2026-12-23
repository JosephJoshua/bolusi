/** Latihan offered to someone new on the phone, and what a colleague has done of it. */
import { t } from '@bolusi/i18n';
import {
  Chip,
  ConfirmSheet,
  LessonScene,
  radius,
  size,
  space,
  Text,
  TextButton,
  color,
  type,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { useDoneNote } from '../../screen-kit/index.js';
import { tn } from '../i18n.js';
import { useSpoken } from '../lesson-speaker.js';
import { OFFER_LINE, OFFER_OWN_LINE } from '../lesson-voice.js';
import { usePracticeOffer, usePracticeProgress } from '../practice-marks.js';
import type { PracticeStart } from '../start.js';
import { SpeakingHelper } from './SpeakingHelper.js';

const SCENE_WIDTH = 220;

/** Asked once of each person at the store and once on their own phone, over the place they land on; "Nanti saja" leaves it to its button. */
export function PracticeOffer({
  start,
  onPractice,
}: {
  readonly start: PracticeStart;
  readonly onPractice: () => void;
}): React.JSX.Element | null {
  const { first, answered } = usePracticeOffer(start);
  useSpoken(first === null ? [] : [start.ownPhone ? OFFER_OWN_LINE : OFFER_LINE]);
  if (first === null) return null;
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
      message={tn(start.ownPhone ? 'repair.practice.offerHintOwn' : 'repair.practice.offerHint')}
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
  name,
  ask,
}: {
  readonly userId: string;
  readonly name: string;
  /** Puts a question over the whole page, and with null takes it away. */
  readonly ask: (sheet: React.JSX.Element | null) => void;
}): React.JSX.Element | null {
  const progress = usePracticeProgress(userId);
  const { note, say } = useDoneNote();
  if (progress === null) return null;
  const { done, left, restart, failed } = progress;
  return (
    <View style={styles.progress} testID="repair.practice.progress">
      <View style={styles.head}>
        <Text style={styles.label}>{tn('repair.practice.title')}</Text>
        {restart === null ? null : (
          <TextButton
            label={tn('repair.practice.restart')}
            icon="restart"
            edge="end"
            onPress={() =>
              ask(
                <ConfirmSheet
                  title={tn('repair.practice.restartAsk', { name })}
                  message={
                    done.length === 0
                      ? tn('repair.practice.restartHint', { name })
                      : tn('repair.practice.restartClears', { name, done: String(done.length) })
                  }
                  confirmLabel={tn('repair.practice.restart')}
                  tone="primary"
                  onConfirm={() => {
                    ask(null);
                    restart(() => say(tn('repair.practice.restarted', { name })));
                  }}
                  cancelLabel={t('core.action.back')}
                  onCancel={() => ask(null)}
                  testID="repair.practice.restart.ask"
                />,
              )
            }
            testID="repair.practice.restart"
          />
        )}
      </View>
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
      {note === null ? null : <Text style={styles.count}>{note}</Text>}
      {failed ? (
        <Text accessibilityRole="alert" style={styles.failed}>
          {t('core.errors.UNEXPECTED')}
        </Text>
      ) : null}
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
  head: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: space.md,
  },
  failed: { ...type.bodySm, color: color.danger, marginTop: space.xs },
  count: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  lessons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm },
});
