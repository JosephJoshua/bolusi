// "Biaya toko" in Batas wewenang on the phone: its row in the list, and the one-field form it opens.
import { Amount, ListRow, Text, color, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen } from '../../screen-kit/screens/views.js';

import { MAX_AMOUNT } from '../constants.js';
import { costLimitMeaning, useCostLimit, useCostLimitForm } from '../cost-limit.js';
import { tm } from '../i18n.js';

import { AmountField } from './KasSteps.js';

/** A limit's amounts in its row of the list: what each is on the left, how much on the right. */
export function LimitLines({
  lines,
}: {
  readonly lines: readonly { readonly label: string; readonly amount: number }[];
}): React.JSX.Element {
  return (
    <View style={styles.lines}>
      {lines.map(({ label, amount }) => (
        <View key={label} style={styles.line}>
          <Text style={styles.lineLabel}>{label}</Text>
          <Amount value={amount} size="strong" />
        </View>
      ))}
    </View>
  );
}

export function CostLimitRow({
  onPress,
  testID,
}: {
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const saved = useCostLimit();
  return (
    <ListRow
      primaryText={tm('money.costLimit.title')}
      emphasis
      secondaryText={tm('money.costLimit.counted')}
      below={
        saved === null ? undefined : (
          <LimitLines lines={[{ label: tm('money.costLimit.perDay'), amount: saved }]} />
        )
      }
      onPress={onPress}
      testID={testID}
    />
  );
}

export function CostLimitSurface({
  onClose,
  onSaved,
  onRegisterDiscardGuard,
}: {
  readonly onClose: () => void;
  /** Gets the notice to show. */
  readonly onSaved: (notice: string) => void;
  readonly onRegisterDiscardGuard: (guard: DiscardGuard | null) => void;
}): React.JSX.Element {
  const testID = 'money.costLimit';
  const form = useCostLimitForm(useCostLimit());
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: tm('money.discard.title'),
      message: tm('money.discard.message'),
      confirm: tm('money.discard.confirm'),
      keep: tm('money.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  const save = async (): Promise<void> => {
    const changed = form.dirty;
    if (!(await form.save())) return;
    if (changed) onSaved(tm('money.costLimit.saved'));
    else onClose();
  };
  const meaning = costLimitMeaning(form.amount);
  return (
    <FlowScreen
      chrome={{ syncChip: null, avatar: null }}
      title={tm('money.costLimit.formTitle')}
      dirty="asks"
      onBack={() => discard.requestLeave(onClose)}
      overlay={discard.overlay}
      primaryLabel={tm('money.methods.save')}
      onPrimary={() => void save()}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Text style={styles.lead}>{tm('money.costLimit.counted')}</Text>
      <AmountField
        label={tm('money.costLimit.label')}
        digits={form.amount === null ? '' : String(form.amount)}
        onChange={(digits) =>
          form.setAmount(digits === '' ? null : Math.min(Number(digits), MAX_AMOUNT))
        }
        errorMessage={form.error}
        testID={`${testID}.amount`}
      />
      {meaning === undefined || form.error !== undefined ? null : (
        <Text style={styles.hint}>{meaning}</Text>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  lines: { flex: 1, gap: space.xs },
  line: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: space.md,
  },
  lineLabel: { ...type.bodySm, color: color.text, flexShrink: 1 },
  lead: { ...type.body, color: color.textMuted, marginBottom: space.lg },
  hint: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
});
