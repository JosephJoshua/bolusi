/**
 * ConsignmentStep — an item's Titip jual: the "harga setor" a piece pays and the supplier whose
 * goods it is. An owner's decision; the form's rules live in consignment-form.tsx.
 */
import { color, space, Text, TextButton, TextInput, type } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { PickField, PickStep } from '../../screen-kit/screens/pick.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { useConsignmentForm, type ItemConsignment } from '../consignment-form.js';
import { ti } from '../i18n.js';
import type { ItemRow } from '../queries.js';

export function ConsignmentStep({
  chrome,
  item,
  consignment,
  onDone,
  onClose,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly item: Pick<ItemRow, 'id' | 'name' | 'consignedBy' | 'onHand' | 'rusak' | 'service'>;
  readonly consignment: ItemConsignment;
  /** After a save (`removed` false) or once the item is the store's own again (`removed` true). */
  readonly onDone: (removed: boolean) => void;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useConsignmentForm(item, consignment.payout, onDone);
  const [picking, setPicking] = useState(false);
  const options = consignment.suppliers.map((row) => ({ id: row.id, title: row.name }));

  if (picking) {
    return (
      <PickStep
        chrome={chrome}
        title={ti('inventory.consignment.pickSupplier')}
        options={options}
        value={form.supplierId}
        onPick={(id) => {
          form.setSupplierId(id);
          setPicking(false);
        }}
        onCancel={() => setPicking(false)}
        searchHint={ti('inventory.consignment.searchSupplier')}
        testID={`${testID}.pick`}
      />
    );
  }

  const payout = (
    <TextInput
      label={ti('inventory.consignment.payout')}
      value={form.payout}
      onChangeText={form.setPayout}
      keyboardType="number-pad"
      selectTextOnFocus
      prefix={ti('inventory.cost.currency')}
      errorMessage={form.payoutError}
      testID={`${testID}.payout`}
    />
  );

  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.consignment.label')}
      dirty={form.dirty}
      onBack={onClose}
      primaryLabel={form.canSave ? ti('inventory.consignment.save') : undefined}
      onPrimary={form.canSave ? form.save : undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Text style={styles.name}>{item.name}</Text>
      {!form.canSave ? (
        <Text style={styles.held} testID={`${testID}.held`}>
          {form.held}
        </Text>
      ) : form.supplierFixed ? (
        <View style={styles.fields}>
          {payout}
          <View testID={`${testID}.supplierFact`}>
            <Text style={styles.label}>{ti('inventory.consignment.supplier')}</Text>
            <Text style={styles.fact}>
              {consignment.supplierName ?? ti('inventory.consignment.label')}
            </Text>
            <Text style={styles.hint} testID={`${testID}.held`}>
              {form.held}
            </Text>
          </View>
        </View>
      ) : (
        <View style={styles.fields}>
          <Text style={styles.intro}>{ti('inventory.consignment.intro')}</Text>
          <View>
            <Text style={styles.label}>{ti('inventory.consignment.supplier')}</Text>
            {options.length === 0 ? (
              <Text style={styles.hint} testID={`${testID}.noSuppliers`}>
                {ti('inventory.consignment.noSuppliers')}
              </Text>
            ) : (
              <PickField
                options={options}
                value={form.supplierId}
                onChange={form.setSupplierId}
                onOpen={() => setPicking(true)}
                placeholder={ti('inventory.consignment.pickSupplier')}
                oneRow
                testID={`${testID}.supplier`}
              />
            )}
            {form.supplierError === undefined ? null : (
              <Text style={styles.error} testID={`${testID}.supplierError`}>
                {form.supplierError}
              </Text>
            )}
          </View>
          {payout}
          {form.canRemove ? (
            <View style={styles.remove}>
              <TextButton
                label={ti('inventory.consignment.remove')}
                edge="start"
                onPress={form.remove}
                disabled={form.runner.busy}
                testID={`${testID}.remove`}
              />
            </View>
          ) : null}
        </View>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  name: { ...type.bodySm, fontWeight: '600', color: color.text },
  intro: { ...type.bodySm, color: color.textMuted },
  held: { ...type.bodySm, color: color.text, marginTop: space.md },
  fields: { gap: space.lg, marginTop: space.md },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.sm },
  fact: { ...type.body, color: color.text },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.xs },
  error: { ...type.caption, color: color.danger, marginTop: space.xs },
  remove: { alignItems: 'flex-start' },
});
