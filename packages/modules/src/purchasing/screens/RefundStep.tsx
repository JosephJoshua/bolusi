/**
 * SupplierRefundStep — "Terima uang dari supplier": the store's credit with a supplier paid back in
 * cash or by transfer, into one of the store's drawers or bank accounts. Opened from the supplier.
 */
import { formatMoney } from '@bolusi/i18n';
import { color, space, Text, TextInput, SegmentedControl, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { acceptsRupiahText, groupedRupiah, rupiahFieldText } from '../../shared/rupiah.js';
import { MAX_PAYMENT, MAX_PAYMENT_REFERENCE } from '../constants.js';
import { tp } from '../i18n.js';
import { severalDrawers, sourceLabel } from '../payments/pay-form.js';
import type { SupplierRow } from '../queries.js';
import { useSupplierRefund } from '../refund.js';

export interface SupplierRefundStepProps {
  readonly chrome: ScreenChrome;
  readonly supplier: SupplierRow;
  readonly credit: number;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function SupplierRefundStep({
  chrome,
  supplier,
  credit,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'purchasing.refund',
}: SupplierRefundStepProps): React.JSX.Element {
  const form = useSupplierRefund(supplier.id, credit, onDone);
  const { draft, setDraft, runner } = form;
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: tp('purchasing.discard.title'),
      message: tp('purchasing.discard.message'),
      confirm: tp('purchasing.discard.confirm'),
      keep: tp('purchasing.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.refund.title')}
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={
        form.amount === null
          ? tp('purchasing.refund.action')
          : tp('purchasing.refund.save', { amount: formatMoney(form.amount) })
      }
      onPrimary={form.save}
      primaryDisabled={form.gap !== null}
      primaryHint={form.gap ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.value}>{supplier.name}</Text>
      <Text style={styles.meta} testID={`${testID}.credit`}>
        {tp('purchasing.refund.credit', { amount: formatMoney(credit) })}
      </Text>

      <View style={styles.field}>
        <TextInput
          label={tp('purchasing.refund.amount')}
          value={rupiahFieldText(draft.amount, MAX_PAYMENT)}
          onChangeText={(text) => {
            if (acceptsRupiahText(text, MAX_PAYMENT)) {
              setDraft({ ...draft, amount: groupedRupiah(text) });
            }
          }}
          keyboardType="number-pad"
          selectTextOnFocus
          testID={`${testID}.amount`}
        />
      </View>

      <Text style={styles.label}>{tp('purchasing.refund.into')}</Text>
      <QueryView
        query={form.sources}
        onBack={onCancel}
        onRetry={form.retrySources}
        testID={`${testID}.sources`}
      >
        {(sources) => (
          <SegmentedControl
            options={sources.map((source) => ({
              value: source.source,
              label: sourceLabel(source, severalDrawers(sources)),
            }))}
            value={draft.account}
            onChange={(account) => setDraft({ ...draft, account })}
            testID={`${testID}.account`}
          />
        )}
      </QueryView>

      {form.bank ? (
        <View style={styles.field}>
          <TextInput
            label={tp('purchasing.pay.reference')}
            value={draft.reference}
            onChangeText={(reference) => setDraft({ ...draft, reference })}
            maxLength={MAX_PAYMENT_REFERENCE}
            testID={`${testID}.reference`}
          />
        </View>
      ) : null}

      <Text style={[styles.meta, styles.hint]}>{tp('purchasing.refund.hint')}</Text>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  value: { ...type.bodyBold, color: color.text },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  label: { ...type.caption, color: color.textMuted, marginTop: space.lg, marginBottom: space.xs },
  hint: { marginTop: space.lg },
  field: { marginTop: space.lg },
});
