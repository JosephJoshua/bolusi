/**
 * One AI limit of "Batas biaya AI", changed on a screen of its own: what was spent this month, and
 * the monthly amount. Empty removes the row's own limit (the business returns to its default).
 */
import { staffAdminFailure, type StaffAdminFailure } from '@bolusi/core';
import {
  acceptsAiLimitText,
  aiLimitFieldHint,
  aiLimitsFailure,
  parseAiLimit,
  type AiLimitRow,
} from '@bolusi/device/models/ai-limits/model';
import { amountDigits, formatMoney, t } from '@bolusi/i18n';
import { AppShell, Banner, Button, TextInput, color, space, type, Text } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

export function AiLimitForm({
  target,
  onBack,
  onSave,
}: {
  readonly target: AiLimitRow;
  readonly onBack: () => void;
  /** REJECTS with a `StaffAdminError`. */
  readonly onSave: (monthlyRp: number | null) => Promise<void>;
}): React.JSX.Element {
  const [text, setText] = useState(target.limitRp === null ? '' : String(target.limitRp));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  const value = parseAiLimit(text);
  const save = (): void => {
    if (busy) return;
    if (value === target.limitRp) {
      onBack();
      return;
    }
    setBusy(true);
    setFailure(null);
    onSave(value).catch((error: unknown) => {
      setBusy(false);
      setFailure(staffAdminFailure(error));
    });
  };
  return (
    <AppShell
      scrollable
      title={target.title}
      titleVariant="detail"
      onBack={() => {
        if (!busy) onBack();
      }}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="ai-limits-no-avatar" />}
      banner={
        failure === null ? undefined : (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={aiLimitsFailure(failure)}
            testID="ai-limits-failure"
          />
        )
      }
      bottomAction={
        <Button
          label={t('auth.aiLimits.save')}
          onPress={save}
          busy={busy}
          testID="ai-limits-save"
        />
      }
      testID="ai-limits-form"
    >
      <View style={styles.form}>
        <Text style={styles.spent}>
          {t('auth.aiLimits.usedThisMonth', { spent: formatMoney(target.spentRp) })}
        </Text>
        <View>
          <TextInput
            label={t('auth.aiLimits.field')}
            // Shown as money while typing ("Rp 50.000"), so there is nothing to read back.
            value={value === null ? '' : formatMoney(value)}
            onChangeText={(next) => {
              if (busy || !acceptsAiLimitText(next)) return;
              setFailure(null);
              setText(amountDigits(next));
            }}
            keyboardType="number-pad"
            selectTextOnFocus
            disabled={busy}
            testID="ai-limits-amount"
          />
          <Text style={styles.hint}>{aiLimitFieldHint(target)}</Text>
        </View>
      </View>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  form: { paddingTop: space.md, gap: space.lg },
  spent: { ...type.body, color: color.textMuted },
  hint: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
});
