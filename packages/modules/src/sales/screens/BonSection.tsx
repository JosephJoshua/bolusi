/**
 * Bon on the phone's checkout: for a named customer with a bon limit, "Sisanya jadi bon" leaves
 * part or all of the sale owing. The amount starts at what is still due (within the room left on
 * their limit); the payment under it covers the rest. The rules live in `bonState`.
 */
import { formatMoney, formatNumber } from '@bolusi/i18n';
import { color, numeric, space, SwitchRow, Text, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { Section } from '../../screen-kit/screens/views.js';
import { acceptsRupiahText, parseRupiah } from '../../shared/rupiah.js';
import { bonTermsLine } from '../bon-copy.js';
import { MAX_SELL_PRICE } from '../constants.js';
import { tsales } from '../i18n.js';
import type { Sale } from '../sale.js';

export function BonSection({
  sale,
  testID,
}: {
  readonly sale: Sale;
  readonly testID: string;
}): React.JSX.Element | null {
  const { bon } = sale;
  if (sale.lines.length === 0 || bon.status === 'unavailable') return null;
  if (bon.status === 'overdue') {
    return (
      <Section title={tsales('sales.bon.title')} testID={testID}>
        <Text style={styles.overdue} testID={`${testID}.overdue`}>
          {tsales('sales.bon.overdue', { amount: formatMoney(bon.overdue) })}
        </Text>
      </Section>
    );
  }
  return (
    <Section title={tsales('sales.bon.title')} testID={testID}>
      {bon.overdue > 0 ? (
        <Text style={styles.overdue} testID={`${testID}.overdueAllowed`}>
          {tsales('sales.bon.overdueAllowed', { amount: formatMoney(bon.overdue) })}
        </Text>
      ) : null}
      <SwitchRow
        label={tsales('sales.bon.toggle')}
        caption={bonTermsLine(bon)}
        value={bon.on}
        onValueChange={bon.setOn}
        testID={`${testID}.toggle`}
      />
      {bon.on ? (
        <View style={styles.gap}>
          <TextInput
            label={tsales('sales.bon.amount')}
            prefix={tsales('sales.amount.currency')}
            placeholder="0"
            value={bon.amount === 0 && bon.status === 'empty' ? '' : formatNumber(bon.amount)}
            onChangeText={(text) => {
              if (acceptsRupiahText(text, MAX_SELL_PRICE)) {
                bon.setAmount(parseRupiah(text, MAX_SELL_PRICE) ?? 0);
              }
            }}
            keyboardType="number-pad"
            selectTextOnFocus
            testID={`${testID}.amount`}
          />
          {bon.status === 'ok' && sale.total !== null ? (
            <Text style={styles.paidNow} testID={`${testID}.paidNow`}>
              {tsales('sales.bon.paidNow', { amount: formatMoney(sale.total - bon.applied) })}
            </Text>
          ) : null}
          {bon.status === 'overRoom' ? (
            <Text style={styles.warning} testID={`${testID}.raise`}>
              {tsales('sales.bon.raise')}
            </Text>
          ) : null}
        </View>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  gap: { marginTop: space.md },
  overdue: { ...type.body, color: color.danger },
  warning: { ...type.bodySm, color: color.warning, fontWeight: '600', marginTop: space.sm },
  paidNow: { ...type.body, color: color.text, fontWeight: '600', marginTop: space.sm, ...numeric },
});
