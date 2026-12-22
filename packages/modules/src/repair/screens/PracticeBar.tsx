/** The strip that stays over every screen while practising: this is not the store, and the way back. */
import { Button, color, Icon, radius, size, space, Text, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { tn } from '../i18n.js';
import type { Practice } from '../practice.js';

export function PracticeBar({
  practice,
  onLeave,
  topInset,
}: {
  readonly practice: Pick<Practice, 'said'>;
  readonly onLeave: () => void;
  /** Room for the phone's own status bar, which takes the strip's colour. */
  readonly topInset: number;
}): React.JSX.Element {
  return (
    <View style={[styles.bar, { paddingTop: topInset + space.sm }]} testID="repair.practice">
      <View style={styles.picture}>
        <Icon name="practice" size={size.iconInline} color={color.onPrimary} />
      </View>
      <View style={styles.words}>
        <Text style={styles.title}>{tn('repair.practice.title')}</Text>
        <Text style={styles.said} accessibilityLiveRegion="polite" testID="repair.practice.said">
          {tn(practice.said)}
        </Text>
      </View>
      <Button
        label={tn('repair.practice.leave')}
        variant="secondary"
        size="compact"
        onPress={onLeave}
        testID="repair.practice.leave"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
    backgroundColor: color.warningBg,
  },
  picture: {
    width: size.control,
    height: size.control,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.warning,
  },
  words: { flex: 1 },
  title: { ...type.bodyBold, color: color.warning },
  said: { ...type.bodySm, color: color.warning },
});
