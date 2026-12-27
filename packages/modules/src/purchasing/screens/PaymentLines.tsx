/**
 * Payments on a supplier's page on the phone: when and from where, the amount, a cancelled one
 * struck through with its reason, and "Batalkan" on one that may still be cancelled.
 */
import { formatDayInText, formatMoney } from '@bolusi/i18n';
import { Rows, Text, TextButton, color, numeric, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { tp } from '../i18n.js';
import { paymentLine } from '../payments/pay-form.js';
import {
  paymentCancellable,
  type PaymentRow,
  type SupplierRefundRow,
} from '../payments/queries.js';

/** A payment, or money received back, which is final and carries no cancelling. */
function isPayment(row: PaymentRow | SupplierRefundRow): row is PaymentRow {
  return 'voidedAt' in row;
}

export function PaymentLines<T extends PaymentRow | SupplierRefundRow>({
  rows,
  onVoid,
  testID,
}: {
  readonly rows: readonly T[];
  /** Null where nothing listed is cancelled from here. */
  readonly onVoid: ((payment: PaymentRow) => void) | null;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Rows>
      {rows.map((row) => {
        const payment = isPayment(row) ? row : null;
        const cancelled = payment !== null && payment.voidedAt !== null;
        return (
          <View key={row.id} style={styles.row} testID={`${testID}.${row.id}`}>
            <View style={styles.text}>
              <Text style={styles.name}>{paymentLine(row)}</Text>
              {cancelled ? (
                <Text style={styles.meta}>
                  {tp('purchasing.pay.voided', { reason: payment.voidReason ?? '' })}
                </Text>
              ) : null}
            </View>
            <View style={styles.end}>
              <Text style={[styles.amount, cancelled ? styles.struck : null]}>
                {formatMoney(row.amount)}
              </Text>
              {payment !== null && !cancelled && onVoid !== null && paymentCancellable(payment) ? (
                <TextButton
                  label={tp('purchasing.pay.void')}
                  accessibilityLabel={tp('purchasing.pay.voidLabel', {
                    amount: formatMoney(payment.amount),
                    date: formatDayInText(payment.createdAt),
                  })}
                  tone="danger"
                  edge="end"
                  onPress={() => onVoid(payment)}
                  testID={`${testID}.${row.id}.void`}
                />
              ) : null}
            </View>
          </View>
        );
      })}
    </Rows>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingVertical: space.sm,
  },
  text: { flex: 1, gap: space.xs },
  name: { ...type.bodySm, color: color.text },
  meta: { ...type.caption, color: color.textMuted },
  amount: { ...type.bodySm, color: color.text, ...numeric },
  struck: { color: color.textMuted, textDecorationLine: 'line-through' },
  end: { alignItems: 'flex-end' },
});
