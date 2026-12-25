/**
 * Changing the account password from Settings, for the main owner, who registers a new phone or PC
 * with it. Online only: the server checks the current password and keeps the new one; a refusal
 * keeps the form with the reason, and back returns to Settings.
 */
import { passwordChangeFailure, type PasswordChangeFailure } from '@bolusi/core';
import {
  EMPTY_PASSWORD_DRAFT,
  PASSWORD_FAILURE_KEY,
  PASSWORD_PROBLEM_KEY,
  passwordProblems,
  type PasswordDraft,
} from '@bolusi/device/models/settings/password';
import { t } from '@bolusi/i18n';
import { useDiscardConfirm } from '@bolusi/modules/screen-kit/screens/discard';
import {
  AppShell,
  Banner,
  Button,
  OutcomeState,
  Text,
  TextInput,
  color,
  space,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

const FIELDS = [
  { field: 'current', label: 'auth.password.current' },
  { field: 'next', label: 'auth.password.new' },
  { field: 'repeat', label: 'auth.password.repeat' },
] as const;

export function ChangePasswordScreen({
  onChange,
  onClose,
}: {
  /** REJECTS with a `PasswordChangeError`. */
  readonly onChange: (currentPassword: string, newPassword: string) => Promise<void>;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState<PasswordDraft>(EMPTY_PASSWORD_DRAFT);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<PasswordChangeFailure | null>(null);
  const problems = passwordProblems(draft);

  const { requestLeave, overlay } = useDiscardConfirm({
    dirty: !done && FIELDS.some(({ field }) => draft[field] !== ''),
    copy: {
      title: t('auth.staff.discardTitle'),
      message: t('auth.staff.discardMessage'),
      confirm: t('auth.staff.discard'),
      keep: t('auth.staff.keepEditing'),
    },
    testID: 'change-password',
  });

  const save = (): void => {
    setAttempted(true);
    if (Object.keys(problems).length > 0 || busy) return;
    setBusy(true);
    setFailure(null);
    onChange(draft.current, draft.next).then(
      () => {
        setBusy(false);
        setDone(true);
      },
      (error: unknown) => {
        setBusy(false);
        setFailure(passwordChangeFailure(error));
      },
    );
  };

  // The server's answer about the current password belongs under that field.
  const wrongPassword = failure === 'wrongPassword';
  return (
    <AppShell
      scrollable
      title={t('auth.password.title')}
      titleVariant="detail"
      onBack={() => (busy ? undefined : requestLeave(onClose))}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="change-password-no-avatar" />}
      banner={
        failure === null || wrongPassword ? undefined : (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={t(PASSWORD_FAILURE_KEY[failure])}
            testID="change-password-failure"
          />
        )
      }
      bottomAction={
        done ? (
          <Button
            label={t('auth.pin.staff.finish')}
            onPress={onClose}
            testID="change-password-done-action"
          />
        ) : (
          <Button
            label={t('auth.password.title')}
            onPress={save}
            busy={busy}
            testID="change-password-save"
          />
        )
      }
      overlay={overlay}
      testID="change-password-screen"
    >
      {done ? (
        <OutcomeState
          tone="success"
          icon="success"
          title={t('auth.password.done')}
          message={t('auth.password.doneBody')}
          testID="change-password-done"
        />
      ) : (
        <View style={styles.form}>
          {FIELDS.map(({ field, label }) => {
            const problem = attempted ? problems[field] : undefined;
            return (
              <View key={field}>
                <TextInput
                  label={t(label)}
                  value={draft[field]}
                  onChangeText={(next) => {
                    setFailure(null);
                    setDraft({ ...draft, [field]: next });
                  }}
                  secureTextEntry
                  revealLabels={{
                    show: t('auth.approval.setup.showPassword'),
                    hide: t('auth.approval.setup.hidePassword'),
                  }}
                  autoCorrect={false}
                  autoCapitalize="none"
                  maxLength={128}
                  errorMessage={
                    problem !== undefined
                      ? t(PASSWORD_PROBLEM_KEY[problem])
                      : field === 'current' && wrongPassword
                        ? t(PASSWORD_FAILURE_KEY.wrongPassword)
                        : undefined
                  }
                  disabled={busy}
                  testID={`change-password-${field}`}
                />
                {field === 'next' && problem === undefined ? (
                  <Text style={styles.hint}>{t('auth.password.hint')}</Text>
                ) : null}
              </View>
            );
          })}
        </View>
      )}
    </AppShell>
  );
}

const styles = StyleSheet.create({
  form: { paddingTop: space.md, gap: space.md },
  hint: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
});
