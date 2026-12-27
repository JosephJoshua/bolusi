// A customer's number that rings them when tapped, the same on their servisan, page and booking.
import { formatPhone, keepNumbersWhole } from '@bolusi/i18n';
import { Icon, Text, color, size, space, touch, type } from '@bolusi/ui';
import { Pressable, StyleSheet } from 'react-native';

import { openLink } from '../../screen-kit/screens/open-link.js';

export function CallPhone({
  phone,
  label,
  onCalled,
  testID,
}: {
  readonly phone: string;
  /** What the number is, when it is not the customer's own. */
  readonly label?: string | undefined;
  /** Runs once the dialler opened. */
  readonly onCalled?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() =>
        void openLink(`tel:${phone}`).then(
          () => onCalled?.(),
          () => undefined,
        )
      }
      style={styles.phone}
      testID={testID}
    >
      <Icon name="phone" size={size.iconChip} color={color.primary} />
      <Text style={styles.link}>{keepNumbersWhole(formatPhone(phone))}</Text>
      {label === undefined ? null : <Text style={styles.label}>{label}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  phone: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: touch.min,
  },
  label: { ...type.caption, color: color.textMuted },
  link: { ...type.bodySm, fontWeight: '600', color: color.primary },
});
