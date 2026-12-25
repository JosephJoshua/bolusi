/**
 * MessagesScreen: "WhatsApp otomatis", whether this store sends customers WhatsApp messages by
 * itself, what they may cost a month, this month so far, and what is sent when. The switch is
 * offered once the store's number is connected. Leaving with unsaved changes asks first.
 */
import { formatMoney } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  ConfirmSheet,
  Fact,
  FactGrid,
  LoadingState,
  SwitchRow,
  Text,
  TextInput,
  color,
  radius,
  space,
  type,
} from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { type DiscardGuard } from '../../screen-kit/index.js';

import { monthView, offersSwitch, sentRows, type MonthView } from '../automatic-status.js';
import { acceptsRupiahText, parseRupiah } from '../flows.js';
import { tn } from '../i18n.js';
import type { StoreMessages } from '../queries.js';
import type { ReminderSettings } from '../reminders.js';
import { useAutomaticStatus, useReminderSettings, useStoreMessages } from '../runtime.js';
import { useMessagesForm } from '../settings-forms.js';
import { FlowScreen, QueryView, Section, repairStyles, type RepairChrome } from './parts.js';

export interface MessagesScreenProps {
  readonly chrome: RepairChrome;
  readonly onClose: () => void;
  /** Opens "Nomor WhatsApp", for whoever may link one. */
  readonly onLinkNumber?: (() => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function MessagesScreen({
  chrome,
  onClose,
  onLinkNumber,
  onRegisterDiscardGuard,
  testID = 'repair.messages',
}: MessagesScreenProps): React.JSX.Element {
  const [reloadNonce, setReloadNonce] = useState(0);
  const messages = useStoreMessages(reloadNonce);
  const reminders = useReminderSettings(reloadNonce);
  const both =
    messages.status !== 'ready'
      ? messages
      : reminders.status !== 'ready'
        ? reminders
        : {
            status: 'ready' as const,
            data: { messages: messages.data, reminders: reminders.data },
          };
  return (
    <QueryView
      query={both}
      onBack={onClose}
      onRetry={() => setReloadNonce((n) => n + 1)}
      testID={testID}
    >
      {(saved) => (
        <MessagesForm
          saved={saved.messages}
          reminders={saved.reminders}
          chrome={chrome}
          onClose={onClose}
          onLinkNumber={onLinkNumber}
          onRegisterDiscardGuard={onRegisterDiscardGuard}
          testID={testID}
        />
      )}
    </QueryView>
  );
}

function MessagesForm({
  saved,
  reminders,
  chrome,
  onClose,
  onLinkNumber,
  onRegisterDiscardGuard,
  testID,
}: {
  readonly saved: StoreMessages;
  readonly reminders: ReminderSettings;
  readonly chrome: RepairChrome;
  readonly onClose: () => void;
  readonly onLinkNumber: (() => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const form = useMessagesForm(saved);
  const status = useAutomaticStatus();
  const month = monthView(saved, status);
  const { runner, dirty } = form;
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const offered = offersSwitch(saved, status);

  useEffect(() => {
    onRegisterDiscardGuard?.(dirty ? (proceed) => setPendingLeave(() => proceed) : null);
    return () => onRegisterDiscardGuard?.(null);
  }, [dirty, onRegisterDiscardGuard]);

  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.messages.title')}
      dirty="asks"
      onBack={() => (dirty ? setPendingLeave(() => onClose) : onClose())}
      primaryLabel={offered ? tn('repair.messages.save') : undefined}
      onPrimary={offered ? () => form.save(onClose) : undefined}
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
      {offered ? (
        <View>
          <SwitchRow
            label={tn('repair.messages.sends')}
            caption={tn('repair.messages.sendsHint')}
            value={form.sends}
            onValueChange={form.setSends}
            testID={`${testID}.sends`}
          />
          <View style={repairStyles.gap}>
            <TextInput
              label={tn('repair.messages.limit')}
              // Shown as money while typing, as on every amount.
              value={form.limit === null ? '' : formatMoney(form.limit)}
              onChangeText={(next) => {
                if (!acceptsRupiahText(next)) return;
                form.setLimit(parseRupiah(next.replace(/\D/g, '')));
              }}
              keyboardType="number-pad"
              selectTextOnFocus
              errorMessage={form.limitError}
              testID={`${testID}.limit`}
            />
            <Text style={repairStyles.caption}>{tn('repair.messages.limitHint')}</Text>
          </View>
        </View>
      ) : status.kind === 'loading' ? (
        <LoadingState />
      ) : (
        <View style={styles.month}>
          <Banner
            variant="info"
            message={tn(
              status.kind !== 'read'
                ? 'repair.messages.needsInternet'
                : onLinkNumber === undefined
                  ? 'repair.messages.needsNumber'
                  : 'repair.messages.canLink',
            )}
            testID={`${testID}.blocked`}
          />
          {status.kind !== 'read' || onLinkNumber === undefined ? null : (
            <Button
              label={tn('repair.messages.link')}
              variant="secondary"
              onPress={onLinkNumber}
              testID={`${testID}.link`}
            />
          )}
        </View>
      )}

      {offered ? (
        <Section title={tn('repair.messages.month')} testID={`${testID}.month`}>
          {month !== null ? (
            <Month month={month} />
          ) : status.kind === 'loading' ? (
            <LoadingState />
          ) : (
            <Text style={repairStyles.muted}>{tn('repair.messages.offline')}</Text>
          )}
        </Section>
      ) : null}

      <Section
        title={tn(offered ? 'repair.messages.what' : 'repair.messages.whatWould')}
        testID={`${testID}.what`}
      >
        <FactGrid>
          {sentRows(reminders).map((row) => (
            <Fact key={row.key} label={row.label} value={row.when} wide />
          ))}
        </FactGrid>
      </Section>
    </FlowScreen>
  );
}

/** What this month cost of its limit, how many messages went out, and from which number. */
function Month({ month }: { readonly month: MonthView }): React.JSX.Element {
  return (
    <View style={styles.month}>
      {month.problem === null ? null : <Banner variant="danger" message={month.problem} />}
      <View>
        <View style={styles.spentLine}>
          <Text style={styles.spent}>{month.spentText}</Text>
          <Text style={repairStyles.muted}>{month.ofText}</Text>
          {month.levelText === null ? null : (
            <Chip
              label={month.levelText}
              icon={month.level === 'usedUp' ? 'error' : 'warning'}
              tone={month.level === 'usedUp' ? 'danger' : 'warning'}
            />
          )}
        </View>
        <View style={styles.track}>
          <View
            style={[
              styles.fill,
              month.level === 'usedUp'
                ? styles.fillUsedUp
                : month.level === 'near'
                  ? styles.fillNear
                  : null,
              { width: `${Math.round(month.share * 100)}%` as `${number}%` },
            ]}
          />
        </View>
      </View>
      <FactGrid>
        <Fact label={tn('repair.messages.sent')} value={month.countText} />
        <Fact label={tn('repair.messages.number')} value={month.numberText} wide />
      </FactGrid>
    </View>
  );
}

const styles = StyleSheet.create({
  month: { gap: space.md },
  spentLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.sm,
    rowGap: space.xs,
  },
  spent: { ...type.title, color: color.text },
  track: {
    height: 6,
    marginTop: space.sm,
    borderRadius: radius.full,
    backgroundColor: color.border,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: radius.full, backgroundColor: color.primary },
  fillNear: { backgroundColor: color.warning },
  fillUsedUp: { backgroundColor: color.danger },
});
