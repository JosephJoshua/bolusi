/**
 * "Rekening bank" on a transfer method's form: the account a customer pays into, which bills,
 * invoices and quotes then name. Left empty, they name none.
 */
import { Text, TextInput, color, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { BankForm } from '../bank-account-form.js';
import { MAX_ACCOUNT_NAME, MAX_BANK_HOLDER } from '../constants.js';
import { tm } from '../i18n.js';

export function BankSection({
  form,
  testID,
}: {
  readonly form: BankForm;
  readonly testID: string;
}): React.JSX.Element | null {
  if (!form.shown) return null;
  return (
    <View style={styles.section} testID={testID}>
      <View style={styles.heading}>
        <Text style={styles.title}>{tm('money.bank.title')}</Text>
        <Text style={styles.muted}>{tm('money.bank.hint')}</Text>
      </View>
      <TextInput
        label={tm('money.bank.bank')}
        placeholder={tm('money.bank.bankPlaceholder')}
        value={form.bank}
        onChangeText={form.setBank}
        maxLength={MAX_ACCOUNT_NAME}
        errorMessage={form.bankError}
        testID={`${testID}.bank`}
      />
      <TextInput
        label={tm('money.bank.number')}
        value={form.number}
        onChangeText={form.setNumber}
        keyboardType="number-pad"
        maxLength={30}
        errorMessage={form.numberError}
        testID={`${testID}.number`}
      />
      <TextInput
        label={tm('money.bank.holder')}
        value={form.holder}
        onChangeText={form.setHolder}
        maxLength={MAX_BANK_HOLDER}
        errorMessage={form.holderError}
        testID={`${testID}.holder`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  heading: { gap: space.xs },
  title: { ...type.bodyBold, color: color.text },
  muted: { ...type.bodySm, color: color.textMuted },
});
