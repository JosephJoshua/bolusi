/**
 * ConsignedMark — "Titip jual" with its icon, on a row of an item that is a supplier's goods: in
 * Barang, at the counter's search, in Cek harga. One mark everywhere, so it reads the same.
 */
import { color, Icon, size, space, Text, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { ti } from '../i18n.js';

export function ConsignedMark({
  testID,
}: {
  readonly testID?: string | undefined;
}): React.JSX.Element {
  return (
    <View style={styles.mark} testID={testID}>
      <Icon name="consigned" size={size.iconChip} color={color.info} />
      <Text style={styles.text}>{ti('inventory.consignment.label')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.xs },
  text: { ...type.bodySm, color: color.info, fontWeight: '600' },
});
