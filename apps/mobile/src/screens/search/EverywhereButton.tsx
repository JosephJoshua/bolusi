/** The header's search over every place, beside the person's avatar. */
import { t } from '@bolusi/i18n';
import { Icon, color, size, touch } from '@bolusi/ui';
import { Pressable, StyleSheet } from 'react-native';

export function EverywhereButton({ onPress }: { readonly onPress: () => void }): React.JSX.Element {
  return (
    <Pressable
      testID="everywhere.open"
      accessibilityRole="button"
      accessibilityLabel={t('core.everywhere.title')}
      onPress={onPress}
      style={styles.button}
    >
      <Icon name="search" size={size.iconInline} color={color.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: touch.min,
    height: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
