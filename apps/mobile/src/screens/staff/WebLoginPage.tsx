/**
 * "Akses web" on the phone (owner decision 2026-12-13), as on the counter PC: an owner gives a
 * Manajer or bookkeeper an account name and a first password for the web app, gives a new password,
 * or takes the sign-in away, which blocks the browsers it opened. Read and changed on the server.
 */
import {
  ACCOUNT_PASSWORD_MAX,
  ACCOUNT_PASSWORD_MIN,
  webLoginFailure,
  type StaffMember,
  type WebLoginFailure,
} from '@bolusi/core';
import type { WebLoginControls } from '@bolusi/device/bootstrap/staff';
import {
  suggestedWebLogin,
  webLoginFailureText,
  webLoginProblems,
  webLoginStatus,
  type WebLoginRead,
} from '@bolusi/device/models/staff/model';
import { t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  ConfirmSheet,
  TextButton,
  TextInput,
  color,
  space,
  type,
  Text,
} from '@bolusi/ui';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { StaffShell } from './StaffPages.js';

/** The person's web account name, read from the server once their page opens. */
export function useWebLoginRead(
  controls: WebLoginControls | undefined,
  userId: string,
): WebLoginRead {
  const [read, setRead] = useState<WebLoginRead>({ kind: 'loading' });
  const latest = useRef(controls);
  latest.current = controls;
  useEffect(() => {
    setRead({ kind: 'loading' });
    if (latest.current === undefined || userId === '') return undefined;
    let live = true;
    latest.current.read(userId).then(
      (login) => {
        if (live) setRead({ kind: 'ready', login });
      },
      () => {
        if (live) setRead({ kind: 'failed' });
      },
    );
    return () => {
      live = false;
    };
  }, [userId]);
  return read;
}

export function WebLoginPage({
  member,
  read,
  controls,
  onBack,
  onDone,
}: {
  readonly member: StaffMember;
  readonly read: WebLoginRead;
  readonly controls: WebLoginControls;
  readonly onBack: () => void;
  /** The change went through: the list says so. */
  readonly onDone: (message: string) => void;
}): React.JSX.Element {
  const current = read.kind === 'ready' ? read.login : null;
  const [login, setLogin] = useState(() => current ?? suggestedWebLogin(member.name));
  const [password, setPassword] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<WebLoginFailure | null>(null);
  const [clearing, setClearing] = useState(false);

  const run = (work: () => Promise<void>, message: string): void => {
    setBusy(true);
    setFailure(null);
    void work().then(
      () => {
        setBusy(false);
        onDone(message);
      },
      (error: unknown) => {
        setBusy(false);
        setFailure(webLoginFailure(error));
      },
    );
  };
  const problems = webLoginProblems(login, password);
  const save = (): void => {
    setAttempted(true);
    if (busy || problems.login !== undefined || problems.password !== undefined) return;
    const name = login.trim();
    run(
      () => controls.set(member.id, name, password),
      t('auth.staff.webLoginSaved', { name: member.name, login: name }),
    );
  };

  return (
    <StaffShell
      scrollable
      title={t('auth.staff.webTitle')}
      onBack={() => {
        if (!busy) onBack();
      }}
      banner={
        failure === null ? undefined : (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={webLoginFailureText(failure)}
            testID="staff-web-failure"
          />
        )
      }
      bottomAction={
        read.kind === 'ready' ? (
          <Button
            label={t(current === null ? 'auth.staff.webGive' : 'auth.staff.webSave')}
            onPress={save}
            busy={busy}
            testID="staff-web-save"
          />
        ) : undefined
      }
      overlay={
        clearing ? (
          <ConfirmSheet
            title={t('auth.staff.webClearTitle', { name: member.name })}
            message={t('auth.staff.webClearBody', { name: member.name })}
            confirmLabel={t('auth.staff.webClear')}
            onConfirm={() => {
              setClearing(false);
              run(
                () => controls.clear(member.id),
                t('auth.staff.webCleared', { name: member.name }),
              );
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setClearing(false)}
            tone="destructive"
            testID="staff-web-clear-confirm"
          />
        ) : null
      }
    >
      <View style={styles.form} testID="staff-web">
        <View style={styles.head}>
          <Text style={styles.name}>{member.name}</Text>
          <Text style={styles.lead}>
            {read.kind === 'ready' && current === null
              ? t('auth.staff.webSetLead', { name: member.name })
              : webLoginStatus(read)}
          </Text>
        </View>
        {read.kind !== 'ready' ? null : (
          <>
            {current !== null ? null : (
              <TextInput
                label={t('auth.enroll.identifierField')}
                value={login}
                onChangeText={(next) => {
                  setFailure(null);
                  setLogin(next);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={64}
                disabled={busy}
                errorMessage={attempted ? problems.login : undefined}
                testID="staff-web-login"
              />
            )}
            <View>
              <TextInput
                label={t(
                  current === null ? 'auth.staff.webPassword' : 'auth.staff.webNewPasswordField',
                )}
                value={password}
                onChangeText={(next) => {
                  setFailure(null);
                  setPassword(next);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={ACCOUNT_PASSWORD_MAX}
                disabled={busy}
                errorMessage={attempted ? problems.password : undefined}
                testID="staff-web-password"
              />
              {attempted && problems.password !== undefined ? null : (
                <Text style={styles.hint}>
                  {t('auth.staff.webPasswordHint', { count: ACCOUNT_PASSWORD_MIN })}
                </Text>
              )}
            </View>
            {current === null ? null : (
              // Destructive, so set apart at the end and confirmed (design guide §2).
              <View style={styles.edge}>
                <TextButton
                  label={t('auth.staff.webClear')}
                  tone="danger"
                  onPress={() => setClearing(true)}
                  disabled={busy}
                  testID="staff-web-clear"
                />
              </View>
            )}
          </>
        )}
      </View>
    </StaffShell>
  );
}

const styles = StyleSheet.create({
  form: { paddingTop: space.md, gap: space.xl },
  head: { gap: space.xs },
  name: { ...type.bodyBold, color: color.text },
  lead: { ...type.body, color: color.textMuted },
  hint: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  edge: { alignItems: 'center', marginTop: space.lg },
});
