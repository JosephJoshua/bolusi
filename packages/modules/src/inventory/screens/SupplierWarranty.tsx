/**
 * "Garansi supplier" on a part's page: the part's own warranty days, which win over its supplier's,
 * for whoever buys. The row shows them with its change at the edge; the sheet changes them.
 */
import { t } from '@bolusi/i18n';
import { Button, color, InlineAction, Sheet, Text, TextButton, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import {
  ITEM_WARRANTY_MAX,
  useItemWarranty,
  useItemWarrantyForm,
} from '../../purchasing/claims/item-warranty.js';
import { ActionErrorBanner } from '../../screen-kit/screens/views.js';
import { ti } from '../i18n.js';

/** Drawn only for whoever buys (`useSetsItemWarranty`): the read is theirs alone. */
export function SupplierWarrantyRow({
  itemId,
  editable,
  onEdit,
  testID,
}: {
  readonly itemId: string;
  readonly editable: boolean;
  /** Opens the sheet with the days as they are now. */
  readonly onEdit: (days: number | null) => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const query = useItemWarranty(itemId);
  if (query.status !== 'ready') return null;
  const days = query.data;
  return (
    <InlineAction
      action={
        editable ? (
          <TextButton
            label={ti('inventory.supplierWarranty.edit')}
            onPress={() => onEdit(days)}
            testID={`${testID}.edit`}
          />
        ) : null
      }
    >
      <View testID={testID}>
        <Text style={styles.value}>
          {days === null
            ? ti('inventory.supplierWarranty.follows')
            : ti('inventory.supplierWarranty.days', { count: days })}
        </Text>
        <Text style={styles.label}>{ti('inventory.supplierWarranty.label')}</Text>
      </View>
    </InlineAction>
  );
}

export function SupplierWarrantySheet({
  itemId,
  name,
  days,
  onDone,
  onClose,
  testID,
}: {
  readonly itemId: string;
  readonly name: string;
  readonly days: number | null;
  readonly onDone: () => void;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useItemWarrantyForm(itemId, days, onDone);
  return (
    <Sheet
      title={ti('inventory.supplierWarranty.label')}
      subtitle={name}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        <Button
          label={ti('inventory.supplierWarranty.save')}
          onPress={form.save}
          busy={form.runner.busy}
          disabled={form.invalid}
          fill
          testID={`${testID}.save`}
        />
      }
      testID={testID}
    >
      {form.runner.errorCode !== null ? (
        <ActionErrorBanner
          errorCode={form.runner.errorCode}
          onDismiss={form.runner.clearError}
          testID={`${testID}.error`}
        />
      ) : null}
      <TextInput
        label={ti('inventory.supplierWarranty.label')}
        value={form.text}
        onChangeText={form.setText}
        keyboardType="number-pad"
        placeholder={ti('inventory.supplierWarranty.follows')}
        suffix={ti('inventory.supplierWarranty.unit')}
        selectTextOnFocus
        errorMessage={
          form.invalid
            ? ti('inventory.supplierWarranty.tooLong', { max: ITEM_WARRANTY_MAX })
            : undefined
        }
        testID={`${testID}.value`}
      />
      <Text style={styles.hint}>{ti('inventory.supplierWarranty.hint')}</Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  value: { ...type.body, color: color.text },
  label: { ...type.caption, color: color.textMuted },
  hint: { ...type.caption, color: color.textMuted },
});
