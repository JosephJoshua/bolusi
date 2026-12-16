/**
 * "Penyebab rusak": why parts going into Rusak broke, asked wherever they go in. A supplier's fault
 * can be claimed back; the store's own cannot, and the tile says so before anything is saved.
 */
import { color, IconChoice, space, Text, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { RUSAK_CAUSES, type RusakCause } from '../constants.js';
import { ti } from '../i18n.js';

const ICON = { supplier: 'supplierFault', store: 'storeFault' } as const;

export function RusakCausePicker({
  value,
  onChange,
  missing = false,
  testID,
}: {
  readonly value: RusakCause | null;
  readonly onChange: (cause: RusakCause) => void;
  /** A save was tried with no cause picked: say so under the tiles. */
  readonly missing?: boolean | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.group}>
      <IconChoice
        label={ti('inventory.rusak.causeLabel')}
        options={RUSAK_CAUSES.map((cause) => ({
          value: cause,
          icon: ICON[cause],
          label: ti(
            cause === 'supplier' ? 'inventory.rusak.causeSupplier' : 'inventory.rusak.causeStore',
          ),
          hint: ti(
            cause === 'supplier'
              ? 'inventory.rusak.causeSupplierHint'
              : 'inventory.rusak.causeStoreHint',
          ),
        }))}
        value={value}
        onChange={onChange}
        testID={testID}
      />
      {missing ? (
        <Text style={styles.missing} testID={`${testID}.missing`}>
          {ti('inventory.rusak.causeHint')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.xs },
  missing: { ...type.caption, color: color.danger },
});
