/**
 * The message field of a chat (Tanya AI): one rounded field that grows with the text, and one round
 * button at its end that does what the moment needs. Empty, it speaks (when the device can listen);
 * with text, it sends; while an answer comes, it stops. No label above the field: the placeholder
 * and the screen say what it is for, and the button's name is read aloud.
 */
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { NativeTextInput as RNTextInput } from '../text.js';
import { border, color, radius, size, space, touch, type } from '../tokens.js';

import { CoachedPressable, useCoachTarget, useTypedAnswer } from '../coach.js';
import { Icon, type IconName } from './Icon.js';
import { fitWithin } from './TextInput.js';

/** The round button: as tall as the one-line field, so the two sit on one baseline. */
const BUTTON = 36;
/** The field's one-line height: the button plus the space around it. */
const INSET = 6;
const FIELD_MIN = BUTTON + INSET * 2;

export interface ChatComposerProps {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly placeholder: string;
  /** Read aloud for the field, since no label is drawn. */
  readonly accessibilityLabel: string;
  readonly maxLength?: number;
  readonly onSend: () => void;
  /** False while the text cannot be sent yet (empty, or only spaces). */
  readonly canSend: boolean;
  readonly send: string;
  /** Set while an answer is coming: the button stops it. */
  readonly stop?: { readonly label: string; readonly onPress: () => void } | undefined;
  /**
   * Set when the device can listen: shown while the field is empty, beside the send button where
   * something can be sent without words (a photo).
   */
  readonly speak?: { readonly label: string; readonly onPress: () => void } | undefined;
  /** Set when something can be sent with the text (a photo): a button at the start of the field. */
  readonly attach?:
    { readonly icon: IconName; readonly label: string; readonly onPress: () => void } | undefined;
  /**
   * Raised by one each time the cursor should go in the field (a message picked to answer). What it
   * stands at as the field is first drawn moves nothing.
   */
  readonly focusCount?: number;
  readonly testID?: string;
}

/** What a round button at the field's end does. */
interface ComposerAction {
  readonly icon: IconName;
  readonly label: string;
  readonly onPress: () => void;
  readonly tone: 'primary' | 'neutral' | 'quiet';
  readonly enabled: boolean;
  readonly id: string;
}

function RoundButton({
  action,
  testID,
}: {
  readonly action: ComposerAction;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <CoachedPressable
      testID={`${testID}.${action.id}`}
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityState={{ disabled: !action.enabled }}
      disabled={!action.enabled}
      onPress={action.onPress}
      hitSlop={(touch.min - BUTTON) / 2}
      style={({ pressed }) => [
        styles.button,
        action.tone === 'primary'
          ? { backgroundColor: action.enabled ? color.primary : color.border }
          : action.tone === 'neutral'
            ? { backgroundColor: color.text }
            : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <Icon
        name={action.icon}
        size={action.tone === 'neutral' ? size.iconChip : size.iconInline}
        color={
          action.tone === 'quiet'
            ? color.text
            : action.enabled
              ? color.onPrimary
              : color.textDisabled
        }
      />
    </CoachedPressable>
  );
}

export function ChatComposer({
  value,
  onChangeText,
  placeholder,
  accessibilityLabel,
  maxLength,
  onSend,
  canSend,
  send,
  stop,
  speak,
  attach,
  focusCount = 0,
  testID = 'ui.chatComposer',
}: ChatComposerProps): React.JSX.Element {
  const [focused, setFocused] = useState(false);
  const target = useCoachTarget(`${testID}.field`, {
    filled: useTypedAnswer(value, focused),
    value,
    field: true,
  });
  const input = useRef<ComponentRef<typeof RNTextInput> | null>(null);
  const focusedAt = useRef(focusCount);
  useEffect(() => {
    if (focusCount === focusedAt.current) return;
    focusedAt.current = focusCount;
    input.current?.focus();
  }, [focusCount]);
  // A web textarea keeps its height; it takes the height its content reports.
  const [webHeight, setWebHeight] = useState<number | null>(null);
  // A textarea never reports shrinking, so a cleared field (just sent) starts again at one line.
  useEffect(() => {
    if (value === '') setWebHeight(null);
  }, [value]);

  const speaking: ComposerAction | null =
    speak !== undefined && stop === undefined && value.trim() === ''
      ? {
          icon: 'speak',
          label: speak.label,
          onPress: speak.onPress,
          tone: 'quiet',
          enabled: true,
          id: 'speak',
        }
      : null;
  const action: ComposerAction | null =
    stop !== undefined
      ? {
          icon: 'stopSending',
          label: stop.label,
          onPress: stop.onPress,
          tone: 'neutral',
          enabled: true,
          id: 'stop',
        }
      : speaking !== null && !canSend
        ? null
        : {
            icon: 'send',
            label: send,
            onPress: onSend,
            tone: 'primary',
            enabled: canSend,
            id: 'send',
          };

  return (
    <View
      testID={testID}
      style={[
        styles.box,
        {
          borderColor: focused ? color.primary : color.border,
          borderWidth: focused ? border.focus : border.hairline,
          // The border grows inward on focus, so nothing around it moves.
          padding: INSET - (focused ? border.focus : border.hairline),
        },
      ]}
    >
      {attach === undefined ? null : (
        <Pressable
          testID={`${testID}.attach`}
          accessibilityRole="button"
          accessibilityLabel={attach.label}
          onPress={attach.onPress}
          hitSlop={(touch.min - BUTTON) / 2}
          style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
        >
          <Icon name={attach.icon} size={size.iconInline} color={color.text} />
        </Pressable>
      )}
      <RNTextInput
        ref={(field) => {
          target.current = field;
          input.current = field;
        }}
        testID={`${testID}.field`}
        accessibilityLabel={accessibilityLabel}
        value={value}
        onChangeText={(text) => onChangeText(fitWithin(text, maxLength))}
        placeholder={placeholder}
        placeholderTextColor={color.textMuted}
        multiline
        // A web textarea starts two rows tall; one row, then it takes the height its text needs.
        {...(Platform.OS === 'web' ? { numberOfLines: 1 } : {})}
        autoCapitalize="sentences"
        onSubmitEditing={canSend && stop === undefined ? onSend : undefined}
        submitBehavior="submit"
        returnKeyType="send"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onContentSizeChange={
          Platform.OS === 'web'
            ? (event) => setWebHeight(event.nativeEvent.contentSize.height)
            : undefined
        }
        style={[styles.field, webHeight === null ? null : { height: webHeight }]}
      />
      {speaking === null ? null : <RoundButton action={speaking} testID={testID} />}
      {action === null ? null : <RoundButton action={action} testID={testID} />}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.xs,
    minHeight: FIELD_MIN,
    borderRadius: FIELD_MIN / 2,
    backgroundColor: color.surfaceAlt,
  },
  field: {
    flex: 1,
    minHeight: BUTTON,
    maxHeight: size.fieldMultilineMax,
    paddingHorizontal: space.md - INSET,
    paddingVertical: (BUTTON - type.body.lineHeight) / 2,
    textAlignVertical: 'top',
    ...type.body,
    color: color.text,
  },
  button: {
    width: BUTTON,
    height: BUTTON,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
});
