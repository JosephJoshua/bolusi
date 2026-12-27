/** On a page few open often: its lesson, one press away, until it is done or put away. */
import { t } from '@bolusi/i18n';
import { color, Icon, radius, size, space, Text, touch, type } from '@bolusi/ui';
import { Pressable, StyleSheet, View } from 'react-native';

import { tn } from '../i18n.js';
import { useLearnHere } from '../learn-here.js';
import type { LearnPage } from '../learn-pages.js';

export function LearnHere({ page }: { readonly page: LearnPage }): React.JSX.Element | null {
  const here = useLearnHere(page);
  if (here === null) return null;
  return (
    <View style={styles.strip} testID="repair.learnHere">
      <Pressable
        accessibilityRole="button"
        onPress={here.open}
        style={({ pressed }) => [styles.open, pressed ? styles.pressed : null]}
        testID="repair.learnHere.open"
      >
        <Icon name="practice" size={size.iconInline} color={color.info} />
        <Text style={styles.label}>
          {tn('repair.practice.learnHere', { title: tn(here.lesson.title) })}
        </Text>
        <Icon name="chevron" size={size.iconInline} color={color.info} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('core.action.close')}
        onPress={here.putAway}
        style={({ pressed }) => [styles.close, pressed ? styles.pressed : null]}
        testID="repair.learnHere.close"
      >
        <Icon name="close" size={size.iconChip} color={color.info} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    alignItems: 'stretch',
    marginTop: space.md,
    borderRadius: radius.md,
    backgroundColor: color.infoBg,
    overflow: 'hidden',
  },
  open: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touch.min,
    paddingLeft: space.md,
    paddingVertical: space.sm,
  },
  label: { ...type.bodyBold, color: color.info, flexShrink: 1 },
  close: { width: touch.min, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7 },
});
