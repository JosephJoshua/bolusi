/**
 * OpeningCostSheet — Harga modal awal: what a part's counted stock cost a piece, for an owner to
 * type once while the part has no buy price in this store. It becomes the average cost.
 */
import { t } from '@bolusi/i18n';
import { Button, color, Sheet, space, Text, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { ActionErrorBanner } from '../../screen-kit/screens/views.js';
import { ti } from '../i18n.js';
import { useOpeningCost } from '../item-actions.js';

export function OpeningCostSheet({
  itemId,
  name,
  onDone,
  onClose,
  testID,
}: {
  readonly itemId: string;
  readonly name: string;
  readonly onDone: () => void;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useOpeningCost(itemId, onDone);
  return (
    <Sheet
      title={ti('inventory.opening.title')}
      subtitle={name}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        <View style={styles.footer}>
          <Button
            label={ti('inventory.opening.save')}
            onPress={form.save}
            busy={form.runner.busy}
            fill
            testID={`${testID}.save`}
          />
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
      <TextInput
        label={ti('inventory.opening.field')}
        value={form.text}
        onChangeText={form.setText}
        keyboardType="number-pad"
        selectTextOnFocus
        errorMessage={form.missing ? ti('inventory.opening.empty') : undefined}
        testID={`${testID}.amount`}
      />
      <Text style={styles.hint}>{ti('inventory.opening.note')}</Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  footer: { gap: space.sm },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.xs },
});
