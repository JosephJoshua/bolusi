/**
 * PaymentMethodField — how a single payment came in (a DP at intake or later): cash, QRIS, card or
 * transfer (`MethodPicker`), and the reference the picked one takes (an EDC's approval code). Shows
 * nothing while the store takes cash only.
 */
import { Text, TextInput, color, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { referenceRequired } from '../constants.js';
import { tm } from '../i18n.js';
import {
  lineKind,
  methodChoices,
  NO_METHOD,
  offeredAccount,
  type PaymentDeposit,
} from '../payment-entry.js';
import type { PaymentAccountRow } from '../queries.js';

import { MethodPicker } from './MethodPicker.js';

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
  testID,
}: PaymentMethodFieldProps): React.JSX.Element | null {
  const choices = methodChoices(account, accounts, deposit);
  // Cash alone needs no picking.
  if (choices.methods.length === 1) return null;
  const chosen = offeredAccount(account, accounts, deposit);
  const kind = lineKind(chosen, accounts);
  return (
    <View style={styles.field} testID={testID}>
      <View>
        <Text style={styles.label}>{tm('money.pay.method')}</Text>
        <MethodPicker
          choices={choices}
          onPick={(next) => onChange({ account: next, reference: '' })}
          testID={testID}
        />
      </View>
      {error === undefined ? null : (
        <Text style={styles.error} testID={`${testID}.error`}>
          {choices.which !== null && chosen === NO_METHOD ? tm('money.pay.problem.which') : error}
        </Text>
      )}
      {kind === 'cash' || kind === 'deposit' ? null : (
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
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: space.md },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  error: { ...type.bodySm, color: color.danger },
});
