/**
 * PaymentMethodField — how a single payment came in (a DP at intake or later): the store's methods
 * as chips, and the reference the picked one takes (an EDC's approval code). Shows nothing while
 * the store takes cash only.
 */
import { SegmentedControl, Text, TextInput, color, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { referenceRequired } from '../constants.js';
import { tm } from '../i18n.js';
import { lineKind, offeredAccount, type PaymentDeposit, paymentMethods } from '../payment-entry.js';
import type { PaymentAccountRow } from '../queries.js';

export interface PaymentMethodFieldProps {
  readonly accounts: readonly PaymentAccountRow[];
  /** The customer's deposit ("Titipan"), offered while something is left. */
  readonly deposit?: PaymentDeposit | null | undefined;
  readonly account: string;
  readonly reference: string;
  readonly onChange: (method: { readonly account: string; readonly reference: string }) => void;
  /** Said under the methods, such as none being picked yet. */
  readonly error?: string | undefined;
  readonly referenceError?: string | undefined;
  /** The picked method is paid by showing a QR: there is no reference to type. */
  readonly byQr?: boolean | undefined;
  /** Said under it: why a method is missing, or why it is taken by hand. */
  readonly note?: string | null | undefined;
  readonly testID: string;
}

export function PaymentMethodField({
  accounts,
  deposit = null,
  account,
  reference,
  onChange,
  error,
  referenceError,
  byQr = false,
  note = null,
  testID,
}: PaymentMethodFieldProps): React.JSX.Element | null {
  const methods = paymentMethods(accounts, deposit);
  // Cash alone needs no picking.
  if (methods.length === 1 && note === null) return null;
  const chosen = offeredAccount(account, accounts, deposit);
  const kind = lineKind(chosen, accounts);
  return (
    <View style={styles.field} testID={testID}>
      {methods.length === 1 ? null : (
        <View>
          <Text style={styles.label}>{tm('money.pay.method')}</Text>
          <SegmentedControl
            options={methods.map((method) => ({
              value: method.account,
              label: method.label,
            }))}
            value={chosen}
            onChange={(picked) => onChange({ account: picked, reference: '' })}
            testID={`${testID}.method`}
          />
        </View>
      )}
      {error === undefined ? null : (
        <Text style={styles.error} testID={`${testID}.error`}>
          {error}
        </Text>
      )}
      {kind === 'cash' || kind === 'deposit' || byQr ? null : (
        <TextInput
          label={tm(referenceRequired(kind) ? 'money.pay.approvalCode' : 'money.pay.reference')}
          value={reference}
          onChangeText={(text) => onChange({ account: chosen, reference: text })}
          autoCorrect={false}
          autoCapitalize="characters"
          errorMessage={referenceError}
          testID={`${testID}.reference`}
        />
      )}
      {note === null ? null : (
        <Text style={styles.note} testID={`${testID}.note`}>
          {note}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: space.md },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  note: { ...type.bodySm, color: color.textMuted },
  error: { ...type.bodySm, color: color.danger },
});
