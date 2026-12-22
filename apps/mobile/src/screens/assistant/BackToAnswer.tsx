/**
 * Over a place an answer of Tanya AI opened: the way back to its steps, for whoever has not kept them
 * all in mind (docs/ai.md, "Help with Bolusi").
 */
import { t } from '@bolusi/i18n';
import { color, Icon, size, space, Text, touch, type } from '@bolusi/ui';
import { Pressable, StyleSheet } from 'react-native';

export function BackToAnswer({ onBack }: { readonly onBack: () => void }): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onBack}
      style={styles.strip}
      testID="assistant-back-to"
    >
      <Icon name="back" size={size.iconInline} color={color.info} />
      <Text style={styles.label}>{t('auth.assistant.backTo')}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touch.min,
    paddingHorizontal: space.lg,
    backgroundColor: color.infoBg,
  },
  label: { ...type.bodyBold, flexShrink: 1, color: color.info },
});
