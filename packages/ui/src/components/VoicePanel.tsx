/**
 * The microphone open, then its recording being dealt with: drawn in place of a message field. A
 * red dot whose halo grows with the voice, the time so far, and two buttons: a narrow one that
 * throws the recording away, and a wide one that is done with it. While the recording is dealt with, only a way out.
 */
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Text } from '../text.js';
import { color, radius, space, type } from '../tokens.js';

import { Button } from './Button.js';
import type { IconName } from './Icon.js';
import { TextButton } from './TextButton.js';

export interface VoicePanelProps {
  /** The microphone is open; false while the finished recording is dealt with. */
  readonly recording: boolean;
  /** How loud the microphone hears the room now, 0 to 1. */
  readonly level: number;
  readonly title: string;
  /** Names the state for a test: read as the title's testID suffix. */
  readonly state: string;
  /** A quieter line under the title while recording (how long it may run). */
  readonly hint?: string | undefined;
  /** A quieter way to be done, beside the time (hear it before it goes). */
  readonly aside?: { readonly label: string; readonly onPress: () => void } | undefined;
  readonly cancel: {
    readonly label: string;
    readonly onPress: () => void;
    /** It deletes what was said: red, with a bin. */
    readonly discards?: boolean | undefined;
  };
  readonly done: {
    readonly label: string;
    readonly onPress: () => void;
    /** When it sends what was said. */
    readonly icon?: IconName | undefined;
  };
  readonly testID?: string;
}

export function VoicePanel({
  recording,
  level,
  title,
  state,
  hint,
  aside,
  cancel,
  done,
  testID = 'ui.voicePanel',
}: VoicePanelProps): React.JSX.Element {
  return (
    <View style={styles.box} testID={testID} accessibilityLiveRegion="polite">
      <View style={styles.status}>
        {recording ? (
          <View style={styles.mark}>
            <View style={[styles.halo, { transform: [{ scale: 1 + level * 1.4 }] }]} />
            <View style={styles.dot} />
          </View>
        ) : (
          <ActivityIndicator color={color.primary} />
        )}
        <View style={styles.words}>
          <Text style={styles.title} testID={`${testID}-${state}`}>
            {title}
          </Text>
          {recording && hint !== undefined ? <Text style={styles.hint}>{hint}</Text> : null}
        </View>
        {recording ? (
          aside === undefined ? null : (
            <TextButton
              label={aside.label}
              onPress={aside.onPress}
              edge="end"
              testID={`${testID}-aside`}
            />
          )
        ) : (
          <TextButton
            label={cancel.label}
            onPress={cancel.onPress}
            edge="end"
            testID={`${testID}-cancel`}
          />
        )}
      </View>
      {recording ? (
        <View style={styles.actions}>
          {cancel.discards === true ? (
            <TextButton
              label={cancel.label}
              icon="discard"
              tone="danger"
              onPress={cancel.onPress}
              testID={`${testID}-cancel`}
            />
          ) : (
            <View>
              <Button
                label={cancel.label}
                variant="secondary"
                onPress={cancel.onPress}
                testID={`${testID}-cancel`}
              />
            </View>
          )}
          <View style={styles.action}>
            <Button
              label={done.label}
              icon={done.icon}
              onPress={done.onPress}
              fill
              testID={`${testID}-done`}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
  },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  mark: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  halo: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: radius.full,
    backgroundColor: color.danger,
    opacity: 0.25,
  },
  dot: { width: 14, height: 14, borderRadius: radius.full, backgroundColor: color.danger },
  words: { flex: 1, gap: space.xs },
  title: { ...type.bodySm, fontWeight: '600', color: color.text },
  hint: { ...type.caption, color: color.textMuted },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  action: { flex: 1 },
});
