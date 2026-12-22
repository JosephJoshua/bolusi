/** Setting the harga kirim of one part on a Gudang's Kiriman, while none of it has arrived. */
import { t } from '@bolusi/i18n';
import { Button, Sheet, Text, TextInput, color, space, type } from '@bolusi/ui';
import { formatMoney } from '@bolusi/i18n';
import { StyleSheet, View } from 'react-native';

import { ActionErrorBanner } from '../../../screen-kit/screens/views.js';
import { ti } from '../../i18n.js';
import { useLinePriceForm } from '../../transfers/shipping-price-forms.js';
import type { ShippingPriceRow } from '../../transfers/shipping-price-queries.js';

/** Setting one line's harga kirim, or going back to the markup's price. */
export function LinePriceSheet({
  transferId,
  row,
  onDone,
  onClose,
  testID,
}: {
  readonly transferId: string;
  readonly row: ShippingPriceRow;
  readonly onDone: () => void;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useLinePriceForm(transferId, row, onDone);
  return (
    <Sheet
      title={ti('inventory.shippingPrice.section')}
      subtitle={row.name}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        <View style={styles.footer}>
          <Button
            label={ti('inventory.shippingPrice.save')}
            onPress={form.save}
            busy={form.runner.busy}
            fill
            testID={`${testID}.save`}
          />
          {form.markupPrice === null ? null : (
            <Button
              label={ti('inventory.shippingPrice.useMarkup', {
                price: formatMoney(form.markupPrice),
              })}
              variant="secondary"
              onPress={form.useMarkup}
              disabled={form.runner.busy}
              fill
              testID={`${testID}.useMarkup`}
            />
          )}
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
        label={ti('inventory.shippingPrice.field')}
        value={form.text}
        onChangeText={form.setText}
        keyboardType="number-pad"
        selectTextOnFocus
        prefix={ti('inventory.cost.currency')}
        errorMessage={form.missing ? ti('inventory.shippingPrice.empty') : undefined}
        testID={`${testID}.amount`}
      />
      <Text style={styles.hint}>{form.hint}</Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  footer: { gap: space.sm },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.xs },
});
