/**
 * Settlement EDC on a phone: the counter settles a card machine at closing, photographs its slip and
 * types the total it prints. Saved, it says only whether Bolusi has the same; by how much they
 * differ is the owner's to see, so the slip is read as it is.
 */
import {
  Banner,
  Icon,
  InlineAction,
  PhotoSlot,
  SegmentedControl,
  Text,
  TextButton,
  TileGrid,
  color,
  size,
  space,
  type,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';
import { formatMoney } from '@bolusi/i18n';

import { FlowScreen } from '../../screen-kit/screens/views.js';

import { useCardSettlement } from '../card-settlement-form.js';
import { tm } from '../i18n.js';

import { AmountField, Line, ReceiptThumb, useStepLeave, type StepProps } from './KasSteps.js';

export function CardSettlementStep({
  chrome,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'money.card',
}: StepProps & { readonly testID?: string | undefined }): React.JSX.Element {
  const form = useCardSettlement(onDone);
  const { runner, receipt, last } = form;
  const leave = useStepLeave(
    form.dirty,
    { chrome, onDone, onCancel, onRegisterDiscardGuard },
    testID,
  );

  if (form.differs !== null) {
    return (
      <FlowScreen
        chrome={chrome}
        title={tm('money.card.title')}
        dirty={false}
        onBack={form.finish}
        question={tm('money.card.checkSlip')}
        secondary={{
          label: tm('money.card.fix'),
          onPress: form.fix,
          testID: `${testID}.fix`,
        }}
        primaryLabel={tm('money.card.right')}
        onPrimary={form.finish}
        busy={runner.busy}
        errorCode={runner.errorCode}
        onClearError={runner.clearError}
        testID={testID}
      >
        <Banner variant="warning" message={tm('money.card.differs')} testID={`${testID}.differs`} />
        {receipt === null ? null : (
          <View style={styles.slip}>
            <ReceiptThumb receipt={receipt} full testID={`${testID}.slipPhoto`} />
          </View>
        )}
        <View style={styles.gap}>
          <Line
            label={tm('money.card.total')}
            value={formatMoney(form.differs.amount)}
            strong
            testID={`${testID}.saved`}
          />
        </View>
        <Text style={styles.hint}>{tm('money.card.differsHint')}</Text>
      </FlowScreen>
    );
  }

  const lastSlip =
    last === null ? null : (
      <View style={styles.last} testID={`${testID}.last`}>
        <InlineAction
          action={
            <TextButton
              label={tm('money.card.fix')}
              edge="end"
              onPress={form.fixLast}
              testID={`${testID}.fixLast`}
            />
          }
        >
          <Text style={styles.label}>{last.line}</Text>
          <View style={styles.outcome}>
            <Icon
              name={last.agrees ? 'success' : 'warning'}
              size={size.iconChip}
              color={last.agrees ? color.success : color.danger}
            />
            <Text style={last.agrees ? styles.agrees : styles.differs}>
              {tm(last.agrees ? 'money.card.agrees' : 'money.card.differs')}
            </Text>
          </View>
        </InlineAction>
      </View>
    );
  const machine = form.choosesMachine ? (
    <View style={styles.machines}>
      <Text style={styles.label}>{tm('money.card.machine')}</Text>
      <SegmentedControl
        options={form.machines.map((row) => ({ value: row.account, label: row.name }))}
        value={form.machine?.account ?? ''}
        onChange={form.chooseMachine}
        testID={`${testID}.machine`}
      />
    </View>
  ) : (
    <Text style={styles.name}>{form.machine?.name ?? ''}</Text>
  );

  if (form.settled) {
    return (
      <FlowScreen
        chrome={chrome}
        title={tm('money.card.title')}
        dirty="asks"
        onBack={leave.onBack}
        busy={runner.busy}
        errorCode={runner.errorCode}
        onClearError={runner.clearError}
        testID={testID}
      >
        {machine}
        <View style={styles.settled} testID={`${testID}.settled`}>
          <Icon name="success" size={size.iconChip} color={color.success} />
          <Text style={styles.agrees}>{form.waiting}</Text>
        </View>
        {lastSlip}
        <View style={styles.gap}>
          <TextButton
            label={tm('money.card.another')}
            onPress={form.startAnyway}
            testID={`${testID}.another`}
          />
        </View>
      </FlowScreen>
    );
  }

  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.card.title')}
      dirty="asks"
      onBack={leave.onBack}
      overlay={leave.overlay}
      primaryLabel={tm('money.card.save')}
      onPrimary={form.submit}
      primaryDisabled={form.gap !== null || form.machine === null}
      primaryHint={form.gap ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {machine}
      {form.waiting === null ? null : (
        <Text style={styles.waiting} testID={`${testID}.waiting`}>
          {form.waiting}
        </Text>
      )}
      <View style={styles.gap}>
        <TileGrid min={2} testID={`${testID}.slipTiles`}>
          <PhotoSlot
            label={tm('money.card.slip')}
            actionLabel={tm(receipt === null ? 'money.card.slipTake' : 'money.card.slipRetake')}
            image={
              receipt === null ? null : (
                <ReceiptThumb receipt={receipt} testID={`${testID}.slipThumb`} />
              )
            }
            onPress={form.takeSlip}
            testID={`${testID}.slip`}
          />
          {receipt === null ? (
            <View style={styles.side}>
              <Text style={styles.label}>{tm('money.card.slipHint')}</Text>
            </View>
          ) : null}
        </TileGrid>
      </View>
      <View style={styles.gap}>
        <AmountField
          label={tm('money.card.total')}
          digits={form.digits}
          onChange={form.setDigits}
          testID={`${testID}.total`}
        />
      </View>
      {lastSlip}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  machines: { gap: space.sm },
  name: { ...type.heading, color: color.text },
  waiting: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  gap: { marginTop: space.lg },
  side: { flexShrink: 1 },
  slip: { height: 200, marginTop: space.lg },
  settled: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.sm },
  label: { ...type.caption, color: color.textMuted },
  hint: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
  last: { marginTop: space['2xl'] },
  outcome: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.xs },
  agrees: { ...type.bodySm, color: color.success, flexShrink: 1 },
  differs: { ...type.bodySm, color: color.danger, flexShrink: 1 },
});
