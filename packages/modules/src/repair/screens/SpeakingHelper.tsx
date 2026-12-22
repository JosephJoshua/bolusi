/** The helper of Latihan, who says the sentence aloud: pressed to hear it again, or to be quiet. */
import { color, Icon, LessonHelper, radius, size as sizes, touch, useLoop } from '@bolusi/ui';
import { Animated, Pressable, StyleSheet, View } from 'react-native';

import { useSpeakerButton } from '../lesson-speaker.js';

const WAVE_MS = 1_100;
const BADGE = 22;

export function SpeakingHelper({
  size,
  calm,
}: {
  readonly size: number;
  /** Not smiling, where the job is to be done over. */
  readonly calm?: boolean | undefined;
}): React.JSX.Element {
  const voice = useSpeakerButton();
  if (voice.state === 'none') return <LessonHelper size={size} calm={calm} />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={voice.label}
      onPress={voice.press}
      hitSlop={Math.max(0, (touch.min - size) / 2)}
      testID="repair.practice.voice"
    >
      {voice.state === 'speaking' ? <Wave size={size} /> : null}
      <LessonHelper size={size} calm={calm} />
      <View style={styles.badge}>
        <Icon
          name={voice.state === 'quiet' ? 'voiceOff' : 'voice'}
          size={sizes.iconChip}
          color={color.onPrimary}
        />
      </View>
    </Pressable>
  );
}

/** A ring that leaves the helper again and again while they speak. */
function Wave({ size }: { readonly size: number }): React.JSX.Element {
  const loop = useLoop(WAVE_MS);
  return (
    <Animated.View
      style={[
        styles.wave,
        {
          width: size,
          height: size,
          opacity: loop.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }),
          transform: [
            { scale: loop.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1.4] }) },
          ],
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  wave: {
    position: 'absolute',
    borderRadius: radius.full,
    borderWidth: 3,
    borderColor: color.warning,
  },
  badge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: BADGE,
    height: BADGE,
    borderRadius: radius.full,
    borderWidth: 2,
    borderColor: color.surface,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.primary,
  },
});
