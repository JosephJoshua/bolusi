/** The messages pinned in the open conversation, one at a time in a bar over its lines. */
import type { ChatPinEntry } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import type { StaffChatPins } from '@bolusi/modules/screen-kit';
import { ActionChip, Icon, ValueText, border, color, size, space, touch, type } from '@bolusi/ui';
import { Pressable, StyleSheet, View } from 'react-native';

/** Pressing it goes to the message; the next press goes to the one pinned before it. */
export function PinsBar({
  pins,
  onUnpin,
  onTall,
}: {
  readonly pins: StaffChatPins<ChatPinEntry>;
  /** Absent while messages are being ticked. */
  readonly onUnpin: ((messageId: string) => void) | undefined;
  /** How much of the screen it takes. */
  readonly onTall: (height: number) => void;
}): React.JSX.Element | null {
  const { shown, position, total } = pins;
  if (shown === null) return null;
  const place = total > 1 ? t('auth.chat.pins.position', { index: position, total }) : null;
  return (
    <View onLayout={(event) => onTall(event.nativeEvent.layout.height)} testID="chat-pins">
      <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[t('auth.chat.pins.open'), place, `${shown.author}: ${shown.text}`]
            .filter((part) => part !== null)
            .join(', ')}
          onPress={pins.press}
          style={({ pressed }) => [styles.open, pressed ? styles.pressed : null]}
          testID="chat-pin-open"
        >
          <Icon name="pinned" size={size.iconInline} color={color.primary} />
          <View style={styles.words}>
            <ValueText lines={1} style={styles.label}>
              {place === null ? shown.author : `${shown.author} · ${place}`}
            </ValueText>
            <ValueText lines={1} style={styles.said} testID="chat-pin-text">
              {shown.text}
            </ValueText>
          </View>
        </Pressable>
        {onUnpin === undefined ? null : (
          <View>
            <ActionChip
              icon="unpin"
              label={t('auth.chat.action.unpin')}
              labelShown={false}
              onPress={() => onUnpin(shown.messageId)}
              testID="chat-pin-remove"
            />
          </View>
        )}
      </View>
      <View style={styles.edge} />
    </View>
  );
}

const styles = StyleSheet.create({
  // Between the bar and the lines that scroll beneath it.
  edge: { height: border.hairline, backgroundColor: color.border },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingRight: space.lg,
  },
  open: {
    flex: 1,
    minHeight: touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingLeft: space.lg,
    paddingVertical: space.xs,
  },
  pressed: { backgroundColor: color.surfaceAlt },
  words: { flex: 1 },
  label: { ...type.caption, fontWeight: '600', color: color.primary },
  said: { ...type.bodySm, color: color.text },
});
