/**
 * A voice note in a conversation: one round button that plays or pauses it, a line that fills as
 * it plays and is dragged to skip, and its length. Once begun it also offers the speed and the ear at
 * the end of the row. The file is fetched and checked only once the person asks to hear it.
 */
import { voiceLength, voiceRate } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import {
  useHeldPlayback,
  useStaffChatVoice,
  type HeldVoice,
  type StaffChatVoices,
  type UseVoicePlayback,
  type VoiceRecorder,
} from '@bolusi/modules/screen-kit';
import type { ChatVoice as ChatVoiceNote } from '@bolusi/schemas';
import {
  Button,
  Icon,
  Text,
  TextButton,
  border,
  color,
  radius,
  size,
  space,
  touch,
  type,
} from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { VoiceTrack } from './voice-track.js';

/** What the phone gives the chat for voice notes; the recorder is a hook, alive while a chat is open. */
export interface ChatVoices extends Omit<StaffChatVoices, 'recorder'> {
  readonly useRecorder?: (() => VoiceRecorder | undefined) | undefined;
}

/** A voice note's bubble is this wide whatever its length, so the button never jumps about. */
export const CHAT_VOICE_WIDTH = 236;

/** The speed and the ear at the end of the row: their room is kept, so the line never changes length. */
const SIDE = 56;

export function ChatVoice({
  voice,
  voices,
  onLongPress,
  wide = false,
  saysHeard = false,
  testID,
}: {
  readonly voice: ChatVoiceNote;
  readonly voices: Pick<ChatVoices, 'load' | 'usePlayback'>;
  /** Opens what the message offers, as a long press anywhere else on the bubble does. */
  readonly onLongPress?: (() => void) | undefined;
  /** As wide as what holds it, instead of a bubble's one width. */
  readonly wide?: boolean | undefined;
  /** Says "Sudah didengar" once it has been played to its end. */
  readonly saysHeard?: boolean | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const player = useStaffChatVoice(voices.load, voice, voices.usePlayback);
  const playing = player.stage === 'playing';
  const failed = player.stage === 'unavailable' || player.stage === 'mismatch';
  const active = playing || player.progress > 0;
  const length = voiceLength(active ? player.progress * voice.durationMs : voice.durationMs);
  const { speed, ear } = player;
  const [played, setPlayed] = useState(false);
  useEffect(() => {
    if (playing) setPlayed(true);
  }, [playing]);
  // Before it goes out, it says that the person has listened to the end.
  const heard = saysHeard && played && !active;
  return (
    <View style={[styles.note, wide ? null : styles.narrow]} testID={testID}>
      {/* Above the button: the list grows upwards, so the button stays under the finger. */}
      {playing && ear?.on === true ? (
        <View style={styles.atEar} testID={`${testID}-at-ear`}>
          <Icon name="ear" size={size.iconChip} color={color.info} />
          <Text style={styles.atEarText}>{t('auth.chat.voice.atEar')}</Text>
        </View>
      ) : null}
      <View style={styles.row}>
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
        <View style={[styles.words, active || speed === undefined ? null : styles.wordsAlone]}>
          <VoiceTrack
            progress={player.progress}
            shown={active}
            value={length}
            onSeek={player.seek}
            testID={`${testID}-track`}
          />
          <Text
            style={[styles.length, failed ? styles.failed : null]}
            testID={`${testID}-${failed ? player.stage : 'length'}`}
          >
            {player.stage === 'unavailable'
              ? t('auth.chat.voice.unavailable')
              : player.stage === 'mismatch'
                ? t('auth.chat.voice.mismatch')
                : heard
                  ? `${length} · ${t('auth.chat.voice.heard')}`
                  : length}
          </Text>
        </View>
        {active && speed !== undefined ? (
          <View style={styles.how}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('auth.chat.voice.speed', { rate: voiceRate(speed.rate) })}
              onPress={speed.next}
              hitSlop={{ top: space.sm, left: space.xs, right: space.sm }}
              style={({ pressed }) => [styles.speed, pressed ? styles.pressed : null]}
              testID={`${testID}-speed`}
            >
              <Text style={styles.speedText}>{voiceRate(speed.rate)}</Text>
            </Pressable>
            {ear === undefined ? null : (
              <Pressable
                accessibilityRole="switch"
                aria-checked={ear.on}
                accessibilityLabel={t('auth.chat.voice.ear')}
                onPress={() => ear.set(!ear.on)}
                hitSlop={{ bottom: space.sm, left: space.xs, right: space.sm }}
                style={({ pressed }) => [
                  styles.speed,
                  ear.on ? styles.earOn : null,
                  pressed ? styles.pressed : null,
                ]}
                testID={`${testID}-ear`}
              >
                <Icon
                  name="ear"
                  size={size.iconInline}
                  color={ear.on ? color.onPrimary : color.primary}
                />
              </Pressable>
            )}
          </View>
        ) : null}
      </View>
    </View>
  );
}

/**
 * A finished recording heard before it goes out, in place of the message field: the note as the
 * others will see it, and to send it or throw it away.
 */
export function HeldVoicePanel({
  held,
  usePlayback,
}: {
  readonly held: HeldVoice;
  readonly usePlayback: UseVoicePlayback;
}): React.JSX.Element {
  const playback = useHeldPlayback(usePlayback);
  return (
    <View style={styles.held} testID="chat-voice-held">
      <ChatVoice
        voice={held.voice}
        voices={{ load: held.load, usePlayback: playback }}
        wide
        saysHeard
        testID="chat-voice-held-note"
      />
      {held.notKept ? (
        <Text style={styles.failed} testID="chat-voice-held-failed">
          {t('auth.chat.voice.notKept')}
        </Text>
      ) : null}
      <View style={styles.heldActions}>
        <TextButton
          label={t('auth.chat.voice.cancel')}
          icon="discard"
          tone="danger"
          onPress={held.discard}
          testID="chat-voice-held-discard"
        />
        <View style={styles.words}>
          <Button
            label={t('auth.chat.composer.send')}
            onPress={held.send}
            busy={held.sending}
            fill
            testID="chat-voice-held-send"
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  note: { gap: space.xs },
  narrow: { width: CHAT_VOICE_WIDTH },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  how: { width: SIDE, gap: space.xs },
  wordsAlone: { marginRight: SIDE + space.md },
  speed: {
    minHeight: size.control,
    borderRadius: radius.full,
    borderWidth: border.hairline,
    borderColor: color.textMuted,
    backgroundColor: color.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  earOn: { borderColor: color.primary, backgroundColor: color.primary },
  atEar: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  atEarText: { ...type.caption, fontWeight: '600', color: color.info },
  speedText: { ...type.bodySm, fontWeight: '600', color: color.primary },
  held: {
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
  },
  heldActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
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
  words: { flex: 1 },
  length: { ...type.body, color: color.text },
  failed: { color: color.danger },
});
