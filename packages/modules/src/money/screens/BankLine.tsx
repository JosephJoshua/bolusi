/** "Catat" on a line of the bank's file, on a phone: what it was for (bank-line-form.ts). */
import { SegmentedControl, Text, TextInput, color, numeric, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';

import { useBankLineForm } from '../bank-line-form.js';
import { MAX_REASON, OTHER_CATEGORY } from '../constants.js';
import { tm } from '../i18n.js';
import type { PaymentAccountRow } from '../queries.js';
import type { StatementLine } from '../statement.js';

import { CostMonthsField } from './CostMonthsField.js';

export function BankLineStep({
  chrome,
  line,
  account,
  now,
  onBack,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly line: StatementLine;
  readonly account: PaymentAccountRow;
  readonly now: () => number;
  readonly onBack: () => void;
  readonly onDone: (words: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = useBankLineForm(line, account, now, onDone);
  const { runner, categories, category } = form;
  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.statement.line.title')}
      dirty={form.dirty}
      onBack={onBack}
      primaryLabel={tm('money.move.save')}
      onPrimary={form.submit}
      primaryDisabled={form.missing !== null}
      primaryHint={form.missing ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.amount} testID={`${testID}.amount`}>
        {form.amount}
      </Text>
      {form.facts.map((fact) => (
        <Text key={fact} style={styles.fact}>
          {fact}
        </Text>
      ))}
      <Text style={styles.label}>{tm('money.statement.line.kind')}</Text>
      <SegmentedControl
        options={form.kinds}
        value={form.kind}
        onChange={form.setKind}
        testID={`${testID}.kind`}
      />
      {categories.length === 0 ? null : (
        <>
          <Text style={styles.label}>{tm('money.move.category')}</Text>
          <SegmentedControl
            options={categories.map(({ id, name }) => ({
              value: id ?? OTHER_CATEGORY,
              label: name,
            }))}
            value={category === undefined ? '' : (category ?? OTHER_CATEGORY)}
            onChange={(value) => form.setCategory(value === OTHER_CATEGORY ? null : value)}
            layout="scroll"
            size="compact"
            testID={`${testID}.category`}
          />
        </>
      )}
      <CostMonthsField months={form.months} testID={testID} />
      <View style={styles.reason}>
        <TextInput
          label={form.reasonLabel}
          value={form.reason}
          onChangeText={form.setReason}
          multiline="fit"
          maxLength={MAX_REASON}
          testID={`${testID}.reason`}
        />
      </View>
      <Text style={styles.label}>{tm('money.statement.line.elsewhere')}</Text>
      {form.elsewhere.map((where) => (
        <View key={where} style={styles.where}>
          <Text style={styles.note}>{'\u2022'}</Text>
          <Text style={[styles.note, styles.whereText]}>{where}</Text>
        </View>
      ))}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  amount: { ...type.title, ...numeric, color: color.text },
  fact: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  label: { ...type.caption, color: color.textMuted, marginTop: space.lg, marginBottom: space.sm },
  note: { ...type.bodySm, color: color.textMuted, marginBottom: space.xs },
  where: { flexDirection: 'row', gap: space.sm },
  whereText: { flex: 1 },
  reason: { marginTop: space.lg },
});
