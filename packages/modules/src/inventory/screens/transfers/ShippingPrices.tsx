/**
 * Harga kirim on a Gudang's Kiriman, for its owner: under each sparepart its price per piece and
 * where it comes from (the average when sent plus the markup, or a price the owner set), and the
 * total under the lines. "Ubah" sets a line's price while none of it has arrived.
 */
import { t } from '@bolusi/i18n';
import {
  Button,
  Sheet,
  Text,
  TextButton,
  TextInput,
  color,
  numeric,
  space,
  type,
} from '@bolusi/ui';
import { formatMoney } from '@bolusi/i18n';
import { StyleSheet, View } from 'react-native';

import { ActionErrorBanner, QueryView } from '../../../screen-kit/screens/views.js';
import { ti } from '../../i18n.js';
import {
  shippingPriceLines,
  useLinePriceForm,
  type LinePrices,
} from '../../transfers/shipping-price-forms.js';
import type { ShippingPriceRow } from '../../transfers/shipping-price-queries.js';

/** A sparepart's harga kirim under its line: the price with "Ubah" at the end, its source under it. */
export function LinePrice({
  row,
  editable,
  onEdit,
  testID,
}: {
  readonly row: ShippingPriceRow;
  readonly editable: boolean;
  readonly onEdit: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const lines = shippingPriceLines(row);
  return (
    <View style={styles.price} testID={testID}>
      <View style={styles.valueRow}>
        <Text style={row.price === null ? styles.none : styles.value} testID={`${testID}.value`}>
          {lines.value}
        </Text>
        {editable ? (
          <TextButton
            label={ti('inventory.shippingPrice.edit')}
            onPress={onEdit}
            edge="end"
            testID={`${testID}.edit`}
          />
        ) : null}
      </View>
      <Text style={styles.source}>{lines.source}</Text>
    </View>
  );
}

/** What the receiving store pays for the whole Kiriman, under its lines; or the prices' read state. */
export function ShippingTotal({
  prices,
  onBack,
  onRetry,
  testID,
}: {
  readonly prices: LinePrices;
  readonly onBack: () => void;
  readonly onRetry: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  if (!prices.shows) return null;
  if (prices.query.status !== 'ready') {
    return (
      <QueryView
        query={prices.query}
        onBack={onBack}
        onRetry={onRetry}
        testID={`${testID}.shippingPrice`}
      >
        {() => null}
      </QueryView>
    );
  }
  if (prices.total === null) return null;
  return (
    <View style={styles.total} testID={`${testID}.shippingTotal`}>
      <Text style={styles.totalLabel}>{ti('inventory.shippingPrice.total')}</Text>
      <Text style={styles.totalValue}>{formatMoney(prices.total)}</Text>
    </View>
  );
}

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
  price: { gap: space.xs, marginTop: space.xs },
  valueRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  value: { ...type.bodyBold, color: color.text, ...numeric },
  none: { ...type.body, color: color.textMuted },
  source: { ...type.bodySm, color: color.textMuted, ...numeric },
  total: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
    paddingTop: space.sm,
  },
  totalLabel: { ...type.bodyBold, color: color.text },
  totalValue: { ...type.bodyBold, color: color.text, ...numeric },
  footer: { gap: space.sm },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.xs },
});
