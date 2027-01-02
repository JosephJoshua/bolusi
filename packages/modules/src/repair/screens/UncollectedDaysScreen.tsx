/**
 * UncollectedDaysScreen — "Batas waktu": after how many days unfinished work is
 * late, the days a customer whose phone waits in the store is due a reminder, after how many days
 * such a phone is flagged as not collected, and the review ask after pickup (off without a link).
 * The store owner sets them here. Leaving with an unsaved change asks first.
 */
import { ConfirmSheet, Text, TextInput } from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { type DiscardGuard } from '../../screen-kit/index.js';

import { tn } from '../i18n.js';
import { FlowScreen, QueryView, Section, repairStyles, type RepairChrome } from './parts.js';
import { useLateLimit, useReminderSettings, useUncollectedLimit } from '../runtime.js';
import type { ReminderSettings } from '../reminders.js';
import { useRemindersForm } from '../settings-forms.js';

export interface UncollectedDaysScreenProps {
  readonly chrome: RepairChrome;
  readonly onClose: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function UncollectedDaysScreen({
  chrome,
  onClose,
  onRegisterDiscardGuard,
  testID = 'repair.uncollected',
}: UncollectedDaysScreenProps): React.JSX.Element {
  const [reloadNonce, setReloadNonce] = useState(0);
  const limit = useUncollectedLimit(reloadNonce);
  const reminders = useReminderSettings(reloadNonce);
  const late = useLateLimit(reloadNonce);
  const both =
    limit.status !== 'ready'
      ? limit
      : reminders.status !== 'ready'
        ? reminders
        : late.status !== 'ready'
          ? late
          : {
              status: 'ready' as const,
              data: { days: limit.data.days, reminders: reminders.data, late: late.data.days },
            };
  return (
    <QueryView
      query={both}
      onBack={onClose}
      onRetry={() => setReloadNonce((n) => n + 1)}
      testID={testID}
    >
      {(saved) => (
        <RemindersForm
          savedDays={saved.days}
          savedReminders={saved.reminders}
          savedLate={saved.late}
          chrome={chrome}
          onClose={onClose}
          onRegisterDiscardGuard={onRegisterDiscardGuard}
          testID={testID}
        />
      )}
    </QueryView>
  );
}

function RemindersForm({
  savedDays,
  savedReminders,
  savedLate,
  chrome,
  onClose,
  onRegisterDiscardGuard,
  testID,
}: {
  readonly savedDays: number;
  readonly savedReminders: ReminderSettings;
  readonly savedLate: number;
  readonly chrome: RepairChrome;
  readonly onClose: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const form = useRemindersForm(savedDays, savedReminders, savedLate);
  const { runner, dirty } = form;
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);

  useEffect(() => {
    onRegisterDiscardGuard?.(dirty ? (proceed) => setPendingLeave(() => proceed) : null);
    return () => onRegisterDiscardGuard?.(null);
  }, [dirty, onRegisterDiscardGuard]);

  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.uncollected.title')}
      dirty="asks"
      onBack={() => (dirty ? setPendingLeave(() => onClose) : onClose())}
      help={tn('repair.reminders.help')}
      primaryLabel={tn('repair.reminders.save')}
      onPrimary={() => form.save(onClose)}
      primaryDisabled={!dirty}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      notice={form.notice}
      onClearNotice={form.clearNotice}
      overlay={
        pendingLeave === null ? null : (
          <ConfirmSheet
            title={tn('repair.options.discardTitle')}
            message={tn('repair.options.discardMessage')}
            confirmLabel={tn('repair.options.discard')}
            onConfirm={() => {
              const proceed = pendingLeave;
              setPendingLeave(null);
              proceed();
            }}
            cancelLabel={tn('repair.options.keepEditing')}
            onCancel={() => setPendingLeave(null)}
            testID={`${testID}.discard`}
          />
        )
      }
      testID={testID}
    >
      <Section title={tn('repair.late.title')} first testID={`${testID}.late`}>
        <View>
          <TextInput
            label={tn('repair.late.days')}
            suffix={tn('repair.options.daysUnit')}
            value={form.lateText}
            onChangeText={form.setLateText}
            keyboardType="number-pad"
            errorMessage={form.lateError}
            testID={`${testID}.lateDays`}
          />
          <Text style={repairStyles.caption}>{tn('repair.late.intro')}</Text>
        </View>
      </Section>

      <Section
        title={tn('repair.reminders.pickupTitle')}
        note={tn('repair.reminders.pickupNote')}
        testID={`${testID}.pickup`}
      >
        {form.draft.pickupDays.map((text, index) => (
          <View key={index} style={index === 0 ? undefined : repairStyles.gap}>
            <TextInput
              label={tn('repair.reminders.pickupDay', { number: index + 1 })}
              suffix={tn('repair.options.daysUnit')}
              value={text}
              onChangeText={(next) => form.setPickupDay(index, next)}
              keyboardType="number-pad"
              errorMessage={form.errorAt('pickupDays', index)}
              testID={`${testID}.pickup.${index}`}
            />
          </View>
        ))}
        <View style={repairStyles.gap}>
          <TextInput
            label={tn('repair.uncollected.days')}
            suffix={tn('repair.options.daysUnit')}
            value={form.daysText}
            onChangeText={form.setDaysText}
            keyboardType="number-pad"
            errorMessage={form.daysError}
            testID={`${testID}.days`}
          />
        </View>
      </Section>

      <Section title={tn('repair.reminders.reviewTitle')} testID={`${testID}.review`}>
        <View>
          <TextInput
            label={tn('repair.reminders.reviewLink')}
            placeholder={tn('repair.reminders.reviewLinkPlaceholder')}
            value={form.draft.reviewLink}
            onChangeText={form.setReviewLink}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            errorMessage={form.errorAt('reviewLink')}
            testID={`${testID}.reviewLink`}
          />
        </View>
        <View style={repairStyles.gap}>
          <TextInput
            label={tn('repair.reminders.reviewDays')}
            suffix={tn('repair.options.daysUnit')}
            value={form.draft.reviewDays}
            onChangeText={form.setReviewDays}
            keyboardType="number-pad"
            errorMessage={form.errorAt('reviewDays')}
            testID={`${testID}.reviewDays`}
          />
        </View>
      </Section>
    </FlowScreen>
  );
}
