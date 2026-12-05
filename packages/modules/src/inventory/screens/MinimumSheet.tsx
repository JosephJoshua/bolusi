/**
 * MinimumSheet — changing a part's minimum stock in this store: a number, or back to the
 * suggestion from the last 30 days of use. Below it the part shows under Hampir habis.
 */
import { t } from '@bolusi/i18n';
import { Button, color, Sheet, space, Text, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { ActionErrorBanner } from '../../screen-kit/screens/views.js';
import { ti } from '../i18n.js';
import { useMinimumForm } from '../minimum.js';
import type { ItemMinimumRow } from '../queries.js';

export function MinimumSheet({
  itemId,
  name,
  minimum,
  onDone,
  onClose,
  testID,
}: {
  readonly itemId: string;
  readonly name: string;
  readonly minimum: ItemMinimumRow;
  readonly onDone: () => void;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useMinimumForm(itemId, minimum, onDone);
  return (
    <Sheet
      title={ti('inventory.minimum.label')}
      subtitle={name}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        <View style={styles.footer}>
          <Button
            label={ti('inventory.minimum.save')}
            onPress={form.save}
            busy={form.runner.busy}
            fill
            testID={`${testID}.save`}
          />
          {form.offersSuggestion ? (
            <Button
              label={ti('inventory.minimum.useSuggested', { count: form.suggested })}
              variant="secondary"
              onPress={form.useSuggestion}
              disabled={form.runner.busy}
              fill
              testID={`${testID}.suggested`}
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
      <TextInput
        label={ti('inventory.minimum.field')}
        value={form.text}
        onChangeText={form.setText}
        keyboardType="number-pad"
        selectTextOnFocus
        errorMessage={form.error}
        testID={`${testID}.value`}
      />
      <Text style={styles.hint}>{ti('inventory.minimum.hint')}</Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  footer: { gap: space.sm },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.xs },
});
