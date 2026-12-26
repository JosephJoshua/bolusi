/**
 * A short video in a conversation, drawn as a voice note is: one round play button, the word
 * "Video" and its length. The app keeps no picture of a clip, so the row shows none. Pressing the
 * row plays the clip full screen; the file is fetched only then. Under it is what else the phone
 * can do with the clip.
 */
import { voiceLength } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import { useStaffChatHand, type StaffChatHandoff } from '@bolusi/modules/screen-kit';
import type { ChatVideo } from '@bolusi/schemas';
import { Icon, Text, border, color, radius, size, space, touch, type } from '@bolusi/ui';
import { Pressable, StyleSheet, View } from 'react-native';

import { ChatHandRow } from './hand.js';
import { CHAT_VOICE_WIDTH } from './voice.js';

export function ChatVideoRow({
  video,
  onPress,
  handoff,
  onLongPress,
  testID,
}: {
  readonly video: ChatVideo;
  /** Plays it; absent for the row staged above the field, which only stands for the clip. */
  readonly onPress?: (() => void) | undefined;
  readonly handoff?: StaffChatHandoff | undefined;
  readonly onLongPress?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const hand = useStaffChatHand(handoff, video);
  const words = (
    <View style={onPress === undefined ? null : styles.words}>
      <Text style={styles.name}>{t('auth.chat.video.name')}</Text>
      {video.durationMs === null ? null : (
        <Text style={styles.length}>{voiceLength(video.durationMs)}</Text>
      )}
    </View>
  );
  if (onPress === undefined) {
    return (
      <View style={styles.staged} testID={testID}>
        <View style={styles.button}>
          <Icon name="video" size={size.iconInline} color={color.primary} />
        </View>
        {words}
      </View>
    );
  }
  const row = (
    <View testID={testID}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('auth.chat.video.play')}
        onPress={onPress}
        onLongPress={onLongPress}
        style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
        testID={`${testID}-play`}
      >
        <View style={styles.button}>
          <Icon name="playSound" size={size.iconInline} color={color.primary} />
        </View>
        {words}
      </Pressable>
    </View>
  );
  return hand.steps.length === 0 ? (
    row
  ) : (
    <View>
      {row}
      <ChatHandRow hand={hand} onLongPress={onLongPress} testID={testID} />
    </View>
  );
}

const styles = StyleSheet.create({
  staged: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  row: { minWidth: CHAT_VOICE_WIDTH, flexDirection: 'row', alignItems: 'center', gap: space.md },
  button: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.full,
    backgroundColor: color.surface,
    borderWidth: border.hairline,
    borderColor: color.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
  words: { flex: 1 },
  name: { ...type.bodyBold, color: color.text },
  length: { ...type.body, color: color.text },
});
