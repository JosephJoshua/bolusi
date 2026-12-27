/**
 * The cart's discount on the phone: "Beri diskon" opens an amount and a reason; within the seller's
 * own limit it comes off at once, beyond it "Minta persetujuan" asks an owner or a Manajer. The
 * rules live in `useSaleDiscount`; this only draws them.
 */
import { formatMoney, formatNumber } from '@bolusi/i18n';
import { border, color, numeric, space, Text, TextButton, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { Section } from '../../screen-kit/screens/views.js';
import { acceptsRupiahText, parseRupiah } from '../../shared/rupiah.js';
import { MAX_SELL_PRICE } from '../constants.js';
import { tsales } from '../i18n.js';
import { roundingText } from '../cash-rounding.js';
import { discountStatusLine, pendingDiscount } from '../sale-discount.js';
import { paketLabel } from '../paket-copy.js';
import type { Sale } from '../sale.js';

/** Whether "Beri diskon" stands under the cart's total: while no discount is open. */
export function offersDiscount(sale: Sale, opened: boolean): boolean {
  // A cart whose QR is open is rung up as it was opened: its discount stays as it is.
  return sale.lines.length > 0 && !sale.heldByQr && !opened && sale.discount.status === 'none';
}

/** "Beri diskon" alone under the cart's total. */
export function DiscountOpener({
  onOpen,
  testID,
}: {
  readonly onOpen: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.open}>
      <TextButton
        label={tsales('sales.discount.open')}
        icon="markup"
        onPress={onOpen}
        edge="start"
        testID={`${testID}.open`}
      />
    </View>
  );
}

export function DiscountSection({
  sale,
  opened,
  onClose,
  testID,
}: {
  readonly sale: Sale;
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const { discount } = sale;
  if (sale.lines.length === 0) return null;
  if (discount.status === 'none' && !opened) return null;
  const locked = sale.heldByQr;
  // Asked or approved, the discount stands as it is; "Hapus diskon" starts again.
  const fixed = locked || discount.settled;
  // The phone's bar shows no hint beside an enabled button: why asking is next is said here.
  const line =
    discount.status === 'ask'
      ? {
          text: tsales(discount.holds ? 'sales.discount.askOverLimit' : 'sales.hint.discountAsk'),
          tone: 'muted' as const,
        }
      : discountStatusLine(discount);
  return (
    <Section
      title={tsales('sales.discount.title')}
      action={
        locked ? undefined : (
          <TextButton
            label={tsales('sales.discount.remove')}
            onPress={() => {
              discount.clear();
              onClose();
            }}
            testID={`${testID}.remove`}
          />
        )
      }
      testID={testID}
    >
      <TextInput
        label={tsales('sales.discount.amount')}
        prefix={tsales('sales.amount.currency')}
        placeholder="0"
        value={discount.draft.amount === null ? '' : formatNumber(discount.draft.amount)}
        onChangeText={(text) => {
          if (acceptsRupiahText(text, MAX_SELL_PRICE)) {
            discount.setAmount(parseRupiah(text, MAX_SELL_PRICE));
          }
        }}
        keyboardType="number-pad"
        selectTextOnFocus
        readOnly={fixed}
        autoFocus={opened && discount.draft.amount === null}
        testID={`${testID}.amount`}
      />
      <View style={styles.gap}>
        <TextInput
          label={tsales('sales.discount.reason')}
          placeholder={tsales('sales.discount.reasonPlaceholder')}
          value={discount.draft.reason}
          onChangeText={discount.setReason}
          readOnly={fixed}
          testID={`${testID}.reason`}
        />
      </View>
      {line === null ? null : (
        <Text
          style={[styles.line, line.tone === 'warning' ? styles.warning : null]}
          testID={`${testID}.status`}
        >
          {line.text}
        </Text>
      )}
    </Section>
  );
}

/** "Subtotal", each paket's saving, "Diskon" and "Pembulatan" above the total, once any applies. */
export function DiscountRows({
  sale,
  testID,
}: {
  readonly sale: Pick<Sale, 'gross' | 'discount' | 'rounding' | 'roundingStep' | 'pakets'>;
  readonly testID: string;
}): React.JSX.Element | null {
  const pending = pendingDiscount(sale.discount);
  if (
    (sale.discount.applied === 0 &&
      pending === 0 &&
      sale.rounding === 0 &&
      sale.pakets.length === 0) ||
    sale.gross === null
  ) {
    return null;
  }
  return (
    <View style={styles.rows}>
      <View style={styles.row} testID={`${testID}.subtotal`}>
        <Text style={styles.rowLabel}>{tsales('sales.receipt.subtotal')}</Text>
        <Text style={styles.rowAmount}>{formatMoney(sale.gross)}</Text>
      </View>
      {sale.pakets.map((paket) => (
        <View key={paket.paketId} style={styles.row} testID={`${testID}.paket.${paket.paketId}`}>
          <View style={styles.rowText}>
            <Text style={styles.rowLabel}>{paketLabel(paket)}</Text>
          </View>
          <Text style={styles.rowAmount}>{`−${formatMoney(paket.saving * paket.count)}`}</Text>
        </View>
      ))}
      {sale.discount.applied > 0 ? (
        <View style={styles.row} testID={`${testID}.discount`}>
          <Text style={styles.rowLabel}>{tsales('sales.receipt.discount')}</Text>
          <Text style={styles.rowAmount}>{`−${formatMoney(sale.discount.applied)}`}</Text>
        </View>
      ) : null}
      {pending > 0 ? (
        <View style={styles.row} testID={`${testID}.discountPending`}>
          <View style={styles.rowText}>
            <Text style={styles.rowLabel}>{tsales('sales.discount.pendingRow')}</Text>
          </View>
          <Text style={styles.rowLabel}>{`(−${formatMoney(pending)})`}</Text>
        </View>
      ) : null}
      {sale.rounding !== 0 ? (
        <View style={styles.row} testID={`${testID}.rounding`}>
          <View style={styles.rowText}>
            <Text style={styles.rowLabel}>{tsales('sales.receipt.rounding')}</Text>
            <Text style={styles.rowDetail}>
              {tsales('sales.rounding.detail', { step: formatMoney(sale.roundingStep) })}
            </Text>
          </View>
          <Text style={styles.rowAmount}>{roundingText(sale.rounding)}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  open: { marginTop: space.sm, alignItems: 'flex-start' },
  rows: {
    paddingVertical: space.md,
    gap: space.sm,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  rowText: { flexShrink: 1 },
  rowDetail: { ...type.caption, color: color.textMuted },
  rowLabel: { ...type.body, color: color.textMuted },
  rowAmount: { ...type.body, color: color.text, ...numeric },
  gap: { marginTop: space.md },
  line: { ...type.caption, color: color.textMuted, marginTop: space.sm },
  warning: { color: color.warning, fontWeight: '600' },
});
