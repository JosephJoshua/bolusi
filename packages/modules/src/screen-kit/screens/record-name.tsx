// A name, number or row that stands for a record: pressed, it opens the record in the place that
// keeps it.
import { Icon, Text, color, size, space, touch } from '@bolusi/ui';
import type { ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { useRecordPress, type NamedRecordRef } from '../record-links.js';

export interface RecordNameProps {
  readonly record: NamedRecordRef | null;
  readonly name: string;
  readonly style: StyleProp<TextStyle>;
  readonly heading?: boolean | undefined;
  readonly testID: string;
}

/**
 * `name` as a link to `record`; plain text where nothing here opens it. `heading` keeps a page's
 * title in its own colour, with a chevron to say it opens, so it never outshines the main action.
 */
export function RecordName({
  record,
  name,
  style,
  heading = false,
  testID,
}: RecordNameProps): React.JSX.Element {
  const press = useRecordPress()(record);
  if (press === undefined) {
    return (
      <Text style={style} testID={testID}>
        {name}
      </Text>
    );
  }
  return (
    <Pressable accessibilityRole="link" onPress={press} style={styles.press} testID={testID}>
      <Text style={[style, heading ? styles.title : styles.link]}>{name}</Text>
      {heading ? <Icon name="chevron" size={size.iconChip} color={color.textMuted} /> : null}
    </Pressable>
  );
}

/**
 * A row of a list about `record`, pressed anywhere to open it. `children` draws it, told whether it
 * opens, so its title reads as a link.
 */
export function RecordPressRow({
  record,
  label,
  style,
  testID,
  children,
}: {
  readonly record: NamedRecordRef;
  /** What a screen reader says the press opens. */
  readonly label: string;
  readonly style: StyleProp<ViewStyle>;
  readonly testID: string;
  readonly children: (link: StyleProp<TextStyle>) => ReactNode;
}): React.JSX.Element {
  const press = useRecordPress()(record);
  if (press === undefined) {
    return (
      <View style={style} testID={testID}>
        {children(null)}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={press}
      style={[style, styles.row]}
      testID={testID}
    >
      {children(styles.link)}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  press: {
    flexShrink: 1,
    minWidth: 0,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: touch.min,
  },
  title: { flexShrink: 1 },
  row: { minHeight: touch.min },
  link: { color: color.primary },
});
