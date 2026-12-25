/**
 * Bon on the phone's checkout: for a named customer with a bon limit, "Sisanya jadi bon" leaves
 * part or all of the sale owing. The amount starts at what is still due (within the room left on
 * their limit); the payment under it covers the rest. The rules live in `bonState`.
 */
import { formatMoney, formatNumber } from '@bolusi/i18n';
import { color, numeric, space, SwitchRow, Text, TextButton, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { Section } from '../../screen-kit/screens/views.js';
import { acceptsRupiahText, parseRupiah } from '../../shared/rupiah.js';
import { bonTermsLine } from '../bon-copy.js';
import { MAX_SELL_PRICE } from '../constants.js';
import { tsales } from '../i18n.js';
import type { Sale } from '../sale.js';
import { KtpLine } from './CustomerKtp.js';

export function BonSection({
  sale,
  onPayBon,
  onReadKtp,
  testID,
}: {
  readonly sale: Sale;
  /** "Terima pembayaran" for the customer's old bon; null for someone who does not take payments. */
  readonly onPayBon: (() => void) | null;
  /** "Baca KTP" for the customer who will owe. */
  readonly onReadKtp: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const { bon } = sale;
  if (sale.lines.length === 0 || bon.status === 'unavailable') return null;
  // An old bon past its due date, and the way to settle it before going on.
  const payOld =
    bon.overdue > 0 && onPayBon !== null ? (
      <TextButton
        label={tsales('sales.bon.payOld')}
        onPress={onPayBon}
        testID={`${testID}.payOld`}
      />
    ) : undefined;
  const overdue =
    bon.overdue > 0 ? (
      <Text
        style={styles.overdue}
        testID={`${testID}.${bon.status === 'overdue' ? 'overdue' : 'overdueAllowed'}`}
      >
        {tsales(bon.status === 'overdue' ? 'sales.bon.overdue' : 'sales.bon.overdueAllowed', {
          amount: formatMoney(bon.overdue),
        })}
      </Text>
    ) : null;
  if (bon.status === 'overdue') {
    return (
      <Section title={tsales('sales.bon.title')} action={payOld} testID={testID}>
        {overdue}
      </Section>
    );
  }
  return (
    <Section title={tsales('sales.bon.title')} action={payOld} testID={testID}>
      {overdue === null ? null : <View style={styles.beforeSwitch}>{overdue}</View>}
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
          {/* Once nothing is missing the bar over the save says it. */}
          {bon.status === 'ok' && sale.total !== null && !sale.ready ? (
            <Text style={styles.paidNow} testID={`${testID}.paidNow`}>
              {tsales('sales.bon.paidNow', { amount: formatMoney(sale.total - bon.applied) })}
            </Text>
          ) : null}
          {bon.status === 'overRoom' ? (
            <Text style={styles.warning} testID={`${testID}.raise`}>
              {tsales('sales.bon.raise')}
            </Text>
          ) : null}
          {sale.customer === null ? null : (
            <View style={styles.gap}>
              <KtpLine customerId={sale.customer.id} onRead={onReadKtp} testID={`${testID}.ktp`} />
            </View>
          )}
        </View>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  gap: { marginTop: space.md },
  overdue: { ...type.bodySm, color: color.warning },
  beforeSwitch: { marginBottom: space.md },
  warning: { ...type.bodySm, color: color.warning, fontWeight: '600', marginTop: space.sm },
  paidNow: { ...type.body, color: color.text, fontWeight: '600', marginTop: space.md, ...numeric },
});
