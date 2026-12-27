/**
 * A main owner who forgot their PIN makes a new one here, on their own phone (owner decision
 * 2026-12-27): their account password, the new PIN twice, and they are signed in with it. Only the
 * server can say yes, so it needs the internet (server `POST /v1/users/:userId/forgotten-pin`).
 */
import { approvalPinFailure } from '@bolusi/core';
import {
  forgottenPinFailureKey,
  forgottenPinReducer,
  forgottenPinStart,
} from '@bolusi/device/models/pin/forgotten-pin';
import {
  newPinFeedbackKey,
  newPinPadKey,
  newPinPadState,
  newPinPromptKey,
} from '@bolusi/device/models/pin/new-pin';
import { t } from '@bolusi/i18n';
import { AppShell, Button, color, space, Text, TextInput, type } from '@bolusi/ui';
import { useEffect, useReducer, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useLatestCallback } from '../../hooks/useLatestCallback.js';
import { PinEntry, type PinEntryPerson } from './PinEntry.js';

export interface ForgottenPinScreenProps {
  readonly person: PinEntryPerson;
  /** Prove it and store the new PIN; REJECTS with an `ApprovalPinError`. */
  readonly onReplace: (password: string, newPin: string) => Promise<void>;
  /** Stored: sign in with it. */
  readonly onDone: (pin: string) => void;
  readonly onBack: () => void;
}

export function ForgottenPinScreen({
  person,
  onReplace,
  onDone,
  onBack,
}: ForgottenPinScreenProps): React.JSX.Element {
  const [phase, dispatch] = useReducer(forgottenPinReducer, undefined, forgottenPinStart);
  const [password, setPassword] = useState('');
  const replace = useLatestCallback(onReplace);
  const done = useLatestCallback(onDone);

  useEffect(() => {
    if (phase.kind === 'done') done(phase.pin);
    if (phase.kind !== 'saving' || phase.proof?.kind !== 'password') return undefined;
    let cancelled = false;
    void replace(phase.proof.password, phase.pin).then(
      () => !cancelled && dispatch({ kind: 'saved', approved: true }),
      (error: unknown) => {
        if (cancelled) return;
        // The refusal is about an empty field, ready to be typed again.
        setPassword('');
        dispatch({ kind: 'failed', failure: approvalPinFailure(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [phase, replace, done]);

  const next = (): void => {
    if (password !== '') dispatch({ kind: 'proved', proof: { kind: 'password', password } });
  };
  const asking = phase.kind === 'proof';
  const entry = phase.kind === 'new' ? phase.entry : null;
  const feedback = entry === null ? null : newPinFeedbackKey(entry);
  const failure = asking && phase.failure !== null ? forgottenPinFailureKey(phase.failure) : null;
  return (
    <AppShell
      scrollable
      title={t('auth.pin.forgotten.title')}
      titleVariant="detail"
      onBack={() => (asking || phase.kind === 'new' ? onBack() : undefined)}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="forgotten-pin-no-avatar" />}
      bottomAction={
        asking ? (
          <Button
            label={t('auth.approval.setup.next')}
            disabled={password === ''}
            onPress={next}
            testID="forgotten-pin-next"
          />
        ) : undefined
      }
      testID="forgotten-pin-screen"
    >
      {asking ? (
        <View style={styles.password}>
          <Text style={styles.body}>{t('auth.pin.forgotten.body')}</Text>
          <TextInput
            label={t('auth.approval.setup.passwordLabel')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            revealLabels={{
              show: t('auth.approval.setup.showPassword'),
              hide: t('auth.approval.setup.hidePassword'),
            }}
            autoCorrect={false}
            autoCapitalize="none"
            // Typing again answers it.
            errorMessage={password === '' && failure !== null ? t(failure) : undefined}
            onSubmitEditing={next}
            testID="forgotten-pin-password"
          />
        </View>
      ) : (
        <PinEntry
          person={person}
          busyLabel={entry === null ? t('auth.pin.saving') : undefined}
          prompt={t(entry === null ? 'auth.pin.setup.repeat' : newPinPromptKey(entry))}
          message={feedback === null ? undefined : t(feedback)}
          state={entry === null ? 'locked' : newPinPadState(entry)}
          onComplete={(pin) => dispatch({ kind: 'enteredNew', pin })}
          padKey={entry === null ? 'saving' : newPinPadKey(entry)}
          backspaceLabel={t('core.action.delete')}
          testID="forgotten-pin"
        />
      )}
    </AppShell>
  );
}

const styles = StyleSheet.create({
  password: { gap: space.lg },
  body: { ...type.body, color: color.text },
});
