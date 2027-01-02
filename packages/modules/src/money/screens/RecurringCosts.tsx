/**
 * Biaya rutin: the store's monthly costs (rent, electricity, internet) an owner lists with what they
 * usually cost and the day they fall due. Each month from that day the cost waits in Perlu dicek
 * until it is recorded. The list and form state are shared with the PC (recurring-forms.tsx).
 */
import { formatMoney } from '@bolusi/i18n';
import {
  color,
  ConfirmSheet,
  ListRow,
  numeric,
  Rows,
  SegmentedControl,
  space,
  Text,
  TextButton,
  TextInput,
  type,
} from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useDoneNote, type DiscardGuard, type StepBack } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';

import { tm } from '../i18n.js';
import {
  MAX_RECURRING_NAME,
  RECURRING_DUE_DAY_MAX,
  recurringLine,
  useRecurringCosts,
  useRecurringForm,
  type RecurringCost,
} from '../recurring-forms.js';
import { AmountField } from './KasSteps.js';

/** "Lainnya" on the category choices: a cost with no category. Never a category's id. */
const OTHER_CATEGORY = '__other';

type RecurringView =
  { readonly kind: 'list' } | { readonly kind: 'form'; readonly cost: RecurringCost | null };

export interface RecurringCostsSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly onClose: () => void;
  /** Back inside the surface: closes the form first. */
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

export function RecurringCostsSurface({
  chrome,
  onClose,
  onRegisterStepBack,
  onRegisterDiscardGuard,
}: RecurringCostsSurfaceProps): React.JSX.Element {
  const costs = useRecurringCosts();
  const [view, setView] = useState<RecurringView>({ kind: 'list' });
  const { note: notice, say: setNotice } = useDoneNote();
  const guardRef = useRef<DiscardGuard | null>(null);
  const registerGuard = useCallback(
    (guard: DiscardGuard | null): void => {
      guardRef.current = guard;
      onRegisterDiscardGuard?.(guard);
    },
    [onRegisterDiscardGuard],
  );

  const back = useCallback((): boolean => {
    if (view.kind === 'list') return false;
    const guard = guardRef.current;
    if (guard === null) setView({ kind: 'list' });
    else guard(() => setView({ kind: 'list' }));
    return true;
  }, [view]);

  useEffect(() => {
    onRegisterStepBack?.(back);
    return () => onRegisterStepBack?.(null);
  }, [back, onRegisterStepBack]);

  if (view.kind === 'form') {
    return (
      <RecurringForm
        key={view.cost?.id ?? 'new'}
        chrome={chrome}
        cost={view.cost}
        onDone={(saved) => {
          setNotice(saved);
          setView({ kind: 'list' });
        }}
        onCancel={() => setView({ kind: 'list' })}
        onRegisterDiscardGuard={registerGuard}
      />
    );
  }
  const open = (cost: RecurringCost | null): void => {
    setNotice(null);
    setView({ kind: 'form', cost });
  };
  const rows = costs ?? [];
  const testID = 'money.recurring';
  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.recurring.title')}
      help={tm('money.recurring.intro')}
      dirty={false}
      onBack={onClose}
      notice={notice}
      onClearNotice={() => setNotice(null)}
      // Adding one is what this screen is for: the main action, at the bottom.
      primaryLabel={tm('money.recurring.add')}
      onPrimary={() => open(null)}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      {costs === null ? null : rows.length === 0 ? (
        <Text style={styles.emptyText} testID={`${testID}.empty`}>
          {tm('money.recurring.empty')}
        </Text>
      ) : (
        <View style={styles.list} testID={`${testID}.list`}>
          <Rows>
            {rows.map((cost) => (
              <ListRow
                key={cost.id}
                primaryText={cost.name}
                item
                secondaryText={
                  cost.active
                    ? recurringLine(cost)
                    : `${recurringLine(cost)} · ${tm('money.recurring.stoppedTag')}`
                }
                onPress={() => open(cost)}
                trailing={
                  <Text style={cost.active ? styles.figure : styles.figureStopped}>
                    {formatMoney(cost.amount)}
                  </Text>
                }
                amountTrails
                freshId={cost.id}
                testID={`${testID}.row.${cost.id}`}
              />
            ))}
          </Rows>
        </View>
      )}
    </FlowScreen>
  );
}

interface RecurringFormProps {
  readonly chrome: ScreenChrome;
  /** The cost being changed; null to add one. */
  readonly cost: RecurringCost | null;
  readonly onDone: (notice: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

function RecurringForm({
  chrome,
  cost,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
}: RecurringFormProps): React.JSX.Element {
  const form = useRecurringForm(cost, onDone);
  const [confirming, setConfirming] = useState(false);
  const [tried, setTried] = useState(false);
  const testID = 'money.recurringForm';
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
  const shown = tried ? form.problem : null;
  const stop = form.stop;
  return (
    <FlowScreen
      chrome={chrome}
      title={form.title}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={
        confirming && stop !== null ? (
          <ConfirmSheet
            title={tm('money.recurring.stopTitle', { name: cost?.name ?? '' })}
            message={tm('money.recurring.stopMessage')}
            confirmLabel={tm('money.recurring.stop')}
            onConfirm={() => {
              setConfirming(false);
              stop();
            }}
            cancelLabel={tm('money.recurring.stopKeep')}
            onCancel={() => setConfirming(false)}
            testID={`${testID}.stopConfirm`}
          />
        ) : (
          discard.overlay
        )
      }
      primaryLabel={tm(form.stopped ? 'money.recurring.restart' : 'money.recurring.save')}
      onPrimary={() => {
        setTried(true);
        if (form.problem === null) form.submit();
      }}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View style={styles.groups}>
        <TextInput
          label={tm('money.recurring.name')}
          placeholder={tm('money.recurring.namePlaceholder')}
          value={form.name}
          onChangeText={form.setName}
          maxLength={MAX_RECURRING_NAME}
          errorMessage={shown === 'money.recurring.missingName' ? tm(shown) : undefined}
          testID={`${testID}.name`}
        />
        <View>
          <AmountField
            label={tm('money.recurring.amount')}
            digits={form.digits}
            onChange={form.setDigits}
            errorMessage={shown === 'money.recurring.missingAmount' ? tm(shown) : undefined}
            testID={`${testID}.amount`}
          />
          <Text style={styles.hint}>{tm('money.recurring.amountHint')}</Text>
        </View>
        <QuantityStepper
          label={tm('money.recurring.dueDay')}
          value={form.dueDay}
          onChange={form.setDueDay}
          min={1}
          max={RECURRING_DUE_DAY_MAX}
          decreaseLabel={tm('money.recurring.fewer')}
          increaseLabel={tm('money.recurring.more')}
          caption={tm('money.recurring.dueDayHint')}
          testID={`${testID}.dueDay`}
        />
        <View>
          <Text style={styles.fieldLabel}>{tm('money.recurring.every')}</Text>
          <SegmentedControl
            options={form.everyChoices}
            value={form.every}
            onChange={form.setEvery}
            testID={`${testID}.every`}
          />
        </View>
        {form.monthChoices.length === 0 ? null : (
          <View>
            <Text style={styles.fieldLabel}>{tm('money.recurring.nextMonth')}</Text>
            <SegmentedControl
              options={form.monthChoices}
              value={form.month ?? ''}
              onChange={form.pickMonth}
              layout="scroll"
              size="compact"
              testID={`${testID}.nextMonth`}
            />
            {shown === 'money.recurring.missingMonth' ? (
              <Text style={styles.problem} testID={`${testID}.monthMissing`}>
                {tm(shown)}
              </Text>
            ) : null}
          </View>
        )}
        {form.categories.length === 0 ? null : (
          <View>
            <Text style={styles.fieldLabel}>{tm('money.recurring.category')}</Text>
            <SegmentedControl
              options={form.categories.map((choice) => ({
                value: choice.id ?? OTHER_CATEGORY,
                label: choice.name,
              }))}
              value={form.category === undefined ? '' : (form.category ?? OTHER_CATEGORY)}
              onChange={(value) => form.setCategory(value === OTHER_CATEGORY ? null : value)}
              layout="scroll"
              size="compact"
              testID={`${testID}.category`}
            />
            {shown === 'money.move.hintCategory' ? (
              <Text style={styles.problem} testID={`${testID}.categoryMissing`}>
                {tm(shown)}
              </Text>
            ) : null}
          </View>
        )}
        {stop === null ? null : (
          <View style={styles.stop}>
            <TextButton
              label={tm('money.recurring.stop')}
              tone="danger"
              onPress={() => setConfirming(true)}
              testID={`${testID}.stop`}
            />
          </View>
        )}
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  figure: { ...type.bodySm, ...numeric, fontWeight: '600', color: color.text },
  figureStopped: { ...type.bodySm, ...numeric, color: color.textMuted },
  emptyText: { ...type.body, color: color.textMuted },
  list: { marginHorizontal: -space.lg },
  groups: { gap: space.lg },
  fieldLabel: { ...type.caption, color: color.textMuted, marginBottom: space.sm },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.sm },
  problem: { ...type.caption, color: color.danger, marginTop: space.sm },
  stop: { alignItems: 'flex-start' },
});
