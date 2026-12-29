/**
 * GudangAccount — what this store owes a Gudang: the parts that came in from it at harga kirim,
 * less what was paid. Paid from here (Bayar ke Gudang), and a payment made by mistake is cancelled
 * here.
 */
import { formatDayInText, formatMoney, keepCodeWhole, t } from '@bolusi/i18n';
import {
  AmountRow,
  AppShell,
  Banner,
  Button,
  Card,
  color,
  EmptyState,
  numeric,
  space,
  Text,
  TextButton,
  type,
  Rows,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { QueryView, Section, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { PURCHASING_PERMISSION } from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import {
  gudangKirimanWhen,
  gudangPaymentWhen,
  gudangStandingLead,
  useGudangAccount,
} from '../gudang/account.js';
import type {
  GudangAccountDetailRow,
  GudangAccountRow,
  GudangPaymentRow,
} from '../gudang/queries.js';
import { usePurchasingRuntime, type GudangChoice } from '../runtime.js';
import { paymentCancellable } from '../payments/queries.js';

export interface GudangAccountProps {
  readonly gudang: GudangChoice;
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly onPay: (account: GudangAccountRow) => void;
  readonly onVoidPayment: (payment: GudangPaymentRow) => void;
  readonly notice: PurchasingKey | null;
  readonly onClearNotice: () => void;
  readonly hideBack?: boolean | undefined;
  readonly testID?: string | undefined;
}

export function GudangAccount({
  gudang,
  chrome,
  onBack,
  onPay,
  onVoidPayment,
  notice,
  onClearNotice,
  hideBack = false,
  testID = 'purchasing.gudang',
}: GudangAccountProps): React.JSX.Element {
  const runtime = usePurchasingRuntime();
  const pays = runtime.hasPermission(PURCHASING_PERMISSION.paySuppliers);
  const [nonce, setNonce] = useState(0);
  const query = useGudangAccount(gudang.id, nonce);
  const account = query.status === 'ready' ? query.data : undefined;
  return (
    <AppShell
      scrollable
      title={gudang.name}
      titleVariant="detail"
      onBack={hideBack ? undefined : onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        account !== undefined && pays ? (
          <Button
            label={tp('purchasing.gudang.pay')}
            variant={account.owed > 0 ? 'primary' : 'secondary'}
            onPress={() => onPay(account)}
            testID={`${testID}.pay`}
          />
        ) : undefined
      }
      pageBanner={
        account === undefined || account.unpriced === 0 ? undefined : (
          <Banner
            variant="info"
            message={tp('purchasing.gudang.unpriced', { count: account.unpriced })}
            testID={`${testID}.unpriced`}
          />
        )
      }
      banner={
        notice === null ? undefined : (
          <Banner
            variant="info"
            message={tp(notice)}
            onPress={onClearNotice}
            testID={`${testID}.notice`}
          />
        )
      }
      testID={testID}
    >
      <QueryView
        query={query}
        onBack={onBack}
        onRetry={() => setNonce((n) => n + 1)}
        testID={testID}
      >
        {(row) =>
          row === undefined ? (
            <EmptyState title={t('core.errors.ENTITY_NOT_FOUND')} testID={`${testID}.missing`} />
          ) : (
            renderAccount(row)
          )
        }
      </QueryView>
    </AppShell>
  );

  function renderAccount(row: GudangAccountDetailRow): React.JSX.Element {
    const lead = gudangStandingLead(row);
    return (
      <View testID={`${testID}.content`}>
        <Card testID={`${testID}.summary`}>
          {/* What is still owed leads: the number the person opened the account for. */}
          {lead.label === null ? null : <Text style={styles.balanceLabel}>{lead.label}</Text>}
          <Text style={styles.balance} testID={`${testID}.standing`}>
            {lead.figure}
          </Text>
          <View style={styles.totals}>
            <AmountRow
              label={tp('purchasing.gudang.received')}
              value={row.received}
              tone="muted"
              testID={`${testID}.received`}
            />
            {row.returned === 0 ? null : (
              <AmountRow
                label={tp('purchasing.gudang.returned')}
                value={-row.returned}
                tone="muted"
                testID={`${testID}.returned`}
              />
            )}
            <AmountRow
              label={tp('purchasing.gudang.paid')}
              value={-row.paid}
              tone="muted"
              testID={`${testID}.paid`}
            />
          </View>
        </Card>

        {row.payments.length === 0 ? null : (
          <Section title={tp('purchasing.gudang.payments')} testID={`${testID}.payments`}>
            <Rows>
              {row.payments.map((payment) => {
                const cancelled = payment.voidedAt !== null;
                return (
                  <View
                    key={payment.id}
                    style={styles.row}
                    testID={`${testID}.payment.${payment.id}`}
                  >
                    <View style={styles.rowText}>
                      <Text style={styles.rowName}>{gudangPaymentWhen(payment)}</Text>
                      {payment.reference === null ? null : (
                        <Text style={styles.rowMeta}>{payment.reference}</Text>
                      )}
                      {cancelled ? (
                        <Text style={styles.rowMeta}>
                          {tp('purchasing.pay.voided', { reason: payment.voidReason ?? '' })}
                        </Text>
                      ) : null}
                    </View>
                    <View style={styles.rowEnd}>
                      <Text style={[styles.rowAmount, cancelled ? styles.struck : null]}>
                        {formatMoney(payment.amount)}
                      </Text>
                      {!cancelled && pays && paymentCancellable(payment) ? (
                        <TextButton
                          label={tp('purchasing.pay.void')}
                          accessibilityLabel={tp('purchasing.pay.voidLabel', {
                            amount: formatMoney(payment.amount),
                            date: formatDayInText(payment.createdAt),
                          })}
                          tone="danger"
                          edge="end"
                          onPress={() => onVoidPayment(payment)}
                          testID={`${testID}.payment.${payment.id}.void`}
                        />
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </Rows>
          </Section>
        )}

        <Section title={tp('purchasing.gudang.arrivals')} testID={`${testID}.arrivals`}>
          {row.arrivals.length === 0 ? (
            <Text style={styles.meta}>{tp('purchasing.gudang.noArrivals')}</Text>
          ) : (
            <Rows>
              {row.arrivals.map((arrival) => (
                <View
                  key={arrival.arrivalId}
                  style={styles.row}
                  testID={`${testID}.arrival.${arrival.arrivalId}`}
                >
                  <View style={styles.rowText}>
                    <Text style={styles.rowName}>{keepCodeWhole(arrival.transferNumber)}</Text>
                    <Text style={styles.rowMeta}>{gudangKirimanWhen(arrival)}</Text>
                    {arrival.unpriced === 0 ? null : (
                      <Text style={styles.rowWarn}>
                        {tp('purchasing.gudang.unpricedLine', { count: arrival.unpriced })}
                      </Text>
                    )}
                  </View>
                  <Text style={styles.rowAmount}>{formatMoney(arrival.amount)}</Text>
                </View>
              ))}
            </Rows>
          )}
        </Section>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  balanceLabel: { ...type.caption, color: color.textMuted },
  balance: { ...type.title, color: color.text, ...numeric },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  // The card's own padding is room enough under the last row.
  totals: { marginTop: space.sm, marginBottom: -space.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingVertical: space.sm,
  },
  rowText: { flex: 1, gap: space.xs },
  rowName: { ...type.name, color: color.text },
  rowMeta: { ...type.bodySm, color: color.textMuted },
  rowWarn: { ...type.bodySm, color: color.warning },
  rowAmount: { ...type.name, color: color.text, ...numeric },
  struck: { color: color.textMuted, textDecorationLine: 'line-through' },
  rowEnd: { alignItems: 'flex-end' },
});
