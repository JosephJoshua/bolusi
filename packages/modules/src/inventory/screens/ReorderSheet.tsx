/**
 * ReorderSheet — changing a part's "Pesan saat sisa" in this store: a number, never again, or back to
 * what Bolusi works out from its use and how long a supply takes. Below it the part is to order.
 */
import { t } from '@bolusi/i18n';
import { Button, color, Sheet, space, SwitchRow, Text, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { ActionErrorBanner } from '../../screen-kit/screens/views.js';
import { ti } from '../i18n.js';
import type { ReorderRow } from '../queries.js';
import { useReorderForm } from '../reorder-view.js';

export function ReorderSheet({
  itemId,
  name,
  row,
  onDone,
  onClose,
  testID,
}: {
  readonly itemId: string;
  readonly name: string;
  readonly row: ReorderRow;
  readonly onDone: () => void;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useReorderForm(itemId, row, onDone);
  return (
    <Sheet
      title={ti('inventory.reorder.field')}
      subtitle={name}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        <View style={styles.footer}>
          <Button
            label={ti('inventory.reorder.save')}
            onPress={form.save}
            busy={form.runner.busy}
            fill
            testID={`${testID}.save`}
          />
          {form.offersWorked ? (
            <Button
              label={ti('inventory.reorder.useWorked', { count: form.worked })}
              variant="secondary"
              onPress={form.useWorked}
              disabled={form.runner.busy}
              fill
              testID={`${testID}.worked`}
            />
          ) : null}
        </View>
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
      {form.never ? null : (
        <>
          <TextInput
            label={ti('inventory.reorder.field')}
            value={form.text}
            onChangeText={form.setText}
            keyboardType="number-pad"
            selectTextOnFocus
            errorMessage={form.error}
            testID={`${testID}.value`}
          />
          <Text style={styles.hint}>{ti('inventory.reorder.hint')}</Text>
        </>
      )}
      <SwitchRow
        label={ti('inventory.reorder.never')}
        caption={ti('inventory.reorder.neverCaption')}
        value={form.never}
        onValueChange={form.setNever}
        testID={`${testID}.never`}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  footer: { gap: space.sm },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.xs, marginBottom: space.md },
});
