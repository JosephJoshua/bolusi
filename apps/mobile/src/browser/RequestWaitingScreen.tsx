// A browser asked for and waiting for an owner: it looks by itself every little while, and the
// person may look now or give up. A refused one starts again from the sign-in. (The PC-sized page
// is apps/desktop's RequestWaitingScreen.)
import { classifyFailure, failureKey } from '@bolusi/device/models/enrollment/model';
import { t, type TranslationKey } from '@bolusi/i18n';
import { AppShell, Button, color, Icon, radius, size, space, Text, type } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { BrowserHost } from './host.js';

export function RequestWaitingScreen({
  request,
  onCheck,
  onCancel,
}: {
  readonly request: NonNullable<BrowserHost['request']>;
  readonly onCheck: () => Promise<void>;
  readonly onCancel: () => Promise<void>;
}): React.JSX.Element {
  const [busy, setBusy] = useState<'check' | 'cancel' | null>(null);
  // What "Periksa sekarang" found; an approval or a refusal turns the page itself.
  const [answer, setAnswer] = useState<string | null>(null);
  const check = (): void => {
    setBusy('check');
    setAnswer(null);
    onCheck()
      .then(
        () => setAnswer(t('auth.web.stillWaiting')),
        (error: unknown) => setAnswer(t(failureKey(classifyFailure(error)) as TranslationKey)),
      )
      .finally(() => setBusy(null));
  };
  const cancel = (): void => {
    setBusy('cancel');
    onCancel()
      .catch(() => undefined)
      .finally(() => setBusy(null));
  };
  const refused = request.status === 'refused';
  return (
    <AppShell
      scrollable
      title={t('auth.web.enrollTitle')}
      syncChip={null}
      avatar={null}
      bottomAction={
        refused ? (
          <Button
            label={t('auth.web.startAgain')}
            busy={busy === 'cancel'}
            onPress={cancel}
            testID="request-again"
          />
        ) : (
          <View style={styles.actions}>
            <Button
              label={t('auth.web.checkAgain')}
              busy={busy === 'check'}
              disabled={busy === 'cancel'}
              onPress={check}
              testID="request-check"
            />
            <Button
              label={t('auth.web.cancelRequest')}
              variant="secondary"
              busy={busy === 'cancel'}
              disabled={busy === 'check'}
              onPress={cancel}
              testID="request-cancel"
            />
          </View>
        )
      }
      testID={refused ? 'request-refused' : 'request-waiting'}
    >
      <View style={styles.body}>
        <Icon
          name={refused ? 'rejected' : 'pending'}
          size={size.iconState}
          color={refused ? color.danger : color.textMuted}
        />
        <Text style={styles.title} accessibilityRole="header">
          {t(refused ? 'auth.web.refusedTitle' : 'auth.web.waitingTitle')}
        </Text>
        <View style={styles.store}>
          <Text style={styles.storeLabel}>{t('auth.enroll.storeLabel')}</Text>
          <Text style={styles.storeName}>{request.storeName}</Text>
        </View>
        <Text style={styles.text}>
          {t(refused ? 'auth.web.refusedBody' : 'auth.web.waitingBody')}
        </Text>
        <Text style={styles.answer} accessibilityLiveRegion="polite" testID="request-answer">
          {answer}
        </Text>
      </View>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  body: { alignItems: 'center', paddingTop: space['2xl'], gap: space.lg },
  title: { ...type.title, color: color.text, textAlign: 'center' },
  store: {
    alignSelf: 'stretch',
    backgroundColor: color.surfaceAlt,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  storeLabel: { ...type.caption, color: color.textMuted },
  storeName: { ...type.bodyBold, color: color.text },
  text: { ...type.body, color: color.textMuted, textAlign: 'center' },
  answer: { ...type.bodyBold, color: color.text, textAlign: 'center' },
  actions: { gap: space.sm },
});
