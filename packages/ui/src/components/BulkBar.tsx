/**
 * BulkBar — what can be done to the rows ticked on a list, in the dock where the screen's one
 * primary action usually sits: how many are ticked with a way to clear them, then the action. The
 * list's own primary steps aside while rows are ticked, so the screen still has one.
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '../text.js';
import { color, space, type } from '../tokens.js';
import { TextButton } from './TextButton.js';

export interface BulkBarProps {
  /** Already-localized ("3 dipilih"). */
  readonly countLabel: string;
  /** Already-localized ("Hapus pilihan"). */
  readonly clearLabel: string;
  readonly onClear: () => void;
  /** The step for the ticked rows, usually one primary `Button`. */
  readonly children: ReactNode;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  root: { gap: space.xs },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  count: { ...type.bodyBold, color: color.text, flex: 1 },
});

export function BulkBar({
  countLabel,
  clearLabel,
  onClear,
  children,
  testID,
}: BulkBarProps): React.JSX.Element {
  return (
    <View
      testID={testID}
      accessibilityRole="toolbar"
      accessibilityLabel={countLabel}
      style={styles.root}
    >
      <View style={styles.head}>
        <Text style={styles.count} testID={testID === undefined ? undefined : `${testID}.count`}>
          {countLabel}
        </Text>
        <TextButton
          label={clearLabel}
          onPress={onClear}
          edge="end"
          testID={testID === undefined ? undefined : `${testID}.clear`}
        />
      </View>
      {children}
    </View>
  );
}
