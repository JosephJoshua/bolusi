/**
 * A voice note in a conversation: one round button that plays or pauses it, a line that fills as
 * it plays, and its length. The file is fetched and checked only once the person asks to hear it.
 */
import { voiceLength } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import {
  useStaffChatVoice,
  type StaffChatVoices,
  type VoiceRecorder,
} from '@bolusi/modules/screen-kit';
import type { ChatVoice as ChatVoiceNote } from '@bolusi/schemas';
import { Icon, Text, border, color, radius, size, space, touch, type } from '@bolusi/ui';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

/** What the phone gives the chat for voice notes; the recorder is a hook, alive while a chat is open. */
export interface ChatVoices extends Omit<StaffChatVoices, 'recorder'> {
  readonly useRecorder?: (() => VoiceRecorder | undefined) | undefined;
}

/** A voice note's bubble is this wide whatever its length, so the button never jumps about. */
export const CHAT_VOICE_WIDTH = 220;

/** The dot that travels along the line while a note plays. */
const THUMB = 12;

export function ChatVoice({
  voice,
  voices,
  onLongPress,
  testID,
}: {
  readonly voice: ChatVoiceNote;
  readonly voices: Pick<ChatVoices, 'load' | 'usePlayback'>;
  /** Opens what the message offers, as a long press anywhere else on the bubble does. */
  readonly onLongPress?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const player = useStaffChatVoice(voices.load, voice, voices.usePlayback);
  const playing = player.stage === 'playing';
  const failed = player.stage === 'unavailable' || player.stage === 'mismatch';
  return (
    <View style={styles.row} testID={testID}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t(playing ? 'auth.chat.voice.pause' : 'auth.chat.voice.play')}
        accessibilityState={{ busy: player.stage === 'loading' }}
        onPress={player.press}
        onLongPress={onLongPress}
        style={({ pressed }) => [
          styles.button,
          playing ? styles.buttonPlaying : null,
          pressed ? styles.pressed : null,
        ]}
        testID={`${testID}-${playing ? 'pause' : 'play'}`}
      >
        {player.stage === 'loading' ? (
          <ActivityIndicator color={color.primary} />
        ) : (
          <Icon
            name={playing ? 'pauseSound' : 'playSound'}
            size={size.iconInline}
            color={color.primary}
          />
        )}
      </Pressable>
      <View style={styles.words}>
        <View style={styles.trackBox}>
          <View style={styles.track}>
            <View style={[styles.played, { width: `${Math.round(player.progress * 100)}%` }]} />
          </View>
          {playing || player.progress > 0 ? (
            <View style={[styles.thumb, { left: `${Math.round(player.progress * 100)}%` }]} />
          ) : null}
        </View>
        <Text
          style={[styles.length, failed ? styles.failed : null]}
          testID={`${testID}-${failed ? player.stage : 'length'}`}
        >
          {player.stage === 'unavailable'
            ? t('auth.chat.voice.unavailable')
            : player.stage === 'mismatch'
              ? t('auth.chat.voice.mismatch')
              : voiceLength(playing ? player.progress * voice.durationMs : voice.durationMs)}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { width: CHAT_VOICE_WIDTH, flexDirection: 'row', alignItems: 'center', gap: space.md },
  button: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.full,
    // Quieter than Send: the one filled button on the screen stays the composer's.
    backgroundColor: color.surface,
    borderWidth: border.hairline,
    borderColor: color.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPlaying: { borderColor: color.primary, borderWidth: border.focus },
  pressed: { opacity: 0.7 },
  words: { flex: 1, gap: space.xs },
  trackBox: { height: THUMB, justifyContent: 'center', marginRight: THUMB / 2 },
  track: {
    height: 4,
    borderRadius: radius.full,
    backgroundColor: color.textMuted,
    overflow: 'hidden',
  },
  played: { height: 4, backgroundColor: color.primary },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    marginLeft: -THUMB / 2,
    borderRadius: radius.full,
    backgroundColor: color.primary,
  },
  length: { ...type.body, color: color.text },
  failed: { color: color.danger },
});
