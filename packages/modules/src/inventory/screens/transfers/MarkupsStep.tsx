/**
 * MarkupsStep — a Gudang's markup on each category, typed in one form: harga kirim is the Gudang's
 * average cost plus it. Empty is no markup (the stores pay the average).
 */
import { color, space, Text, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../../../screen-kit/index.js';
import { useDiscardConfirm } from '../../../screen-kit/screens/discard.js';
import { FlowScreen, QueryView, type ScreenChrome } from '../../../screen-kit/screens/views.js';
import { ti } from '../../i18n.js';
import { useMarkupsForm } from '../../transfers/shipping-price-forms.js';

export function MarkupsStep({
  chrome,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'inventory.markups',
}: {
  readonly chrome: ScreenChrome;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useMarkupsForm(onDone);
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: ti('inventory.discard.title'),
      message: ti('inventory.discard.message'),
      confirm: ti('inventory.discard.confirm'),
      keep: ti('inventory.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.markup.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={ti('inventory.markup.save')}
      onPrimary={form.save}
      primaryDisabled={!form.dirty}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      overlay={discard.overlay}
      testID={testID}
    >
      <Text style={styles.hint}>{ti('inventory.markup.hint')}</Text>
      <QueryView query={form.query} onBack={onCancel} onRetry={form.reload} testID={testID}>
        {(rows) =>
          rows.length === 0 ? (
            <Text style={styles.empty}>{ti('inventory.markup.empty')}</Text>
          ) : (
            <View style={styles.fields}>
              {rows.map((row) => (
                <TextInput
                  key={row.categoryId}
                  label={row.name}
                  value={form.textOf(row.categoryId)}
                  onChangeText={(text) => form.setText(row.categoryId, text)}
                  keyboardType="number-pad"
                  selectTextOnFocus
                  placeholder={ti('inventory.markup.placeholder')}
                  suffix={ti('inventory.markup.suffix')}
                  errorMessage={form.errorOf(row.categoryId)}
                  testID={`${testID}.${row.categoryId}`}
                />
              ))}
            </View>
          )
        }
      </QueryView>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  hint: { ...type.bodySm, color: color.textMuted, marginBottom: space.lg },
  empty: { ...type.body, color: color.textMuted },
  fields: { gap: space.md },
});
