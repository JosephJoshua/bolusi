// "Keluar": the browser's registration ends on the server and everything Bolusi keeps in this
// browser is erased; the next visit signs in again. Asked once, with what would be lost.
import { t } from '@bolusi/i18n';
import { Banner, Button, color, Sheet, space, Text, type } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { BrowserSignOut } from './host.js';

export function SignOutSheet({
  unsent,
  onSignOut,
  onClose,
}: {
  /** Changes and photos not sent yet, which the erase would lose. */
  readonly unsent: number;
  readonly onSignOut: () => Promise<BrowserSignOut>;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'offline' | 'failed' | null>(null);
  const signOut = async (): Promise<void> => {
    setBusy(true);
    setProblem(null);
    const outcome = await onSignOut().catch((): BrowserSignOut => 'failed');
    // Signed out: the page starts again on an empty browser, so this sheet goes with it.
    if (outcome === 'signedOut') return;
    setBusy(false);
    setProblem(outcome);
  };
  return (
    <Sheet
      title={t('auth.web.signOutTitle')}
      closeLabel={t('core.action.close')}
      onClose={() => (busy ? undefined : onClose())}
      testID="web-sign-out"
      footer={
        <View style={styles.actions}>
          <Button
            label={t('auth.web.signOut')}
            variant="destructive"
            busy={busy}
            onPress={() => void signOut()}
            testID="web-sign-out-confirm"
          />
          <Button
            label={t('auth.web.stay')}
            variant="secondary"
            disabled={busy}
            onPress={onClose}
            testID="web-sign-out-cancel"
          />
        </View>
      }
    >
      <View style={styles.body}>
        {/* What is lost leads, so the buttons never cover it on a short screen. */}
        {problem !== null ? (
          <Banner
            variant="danger"
            message={t(
              problem === 'offline' ? 'auth.web.signOutOffline' : 'auth.web.signOutFailed',
            )}
            testID="web-sign-out-problem"
          />
        ) : unsent > 0 ? (
          <Banner
            variant="warning"
            message={t('auth.web.signOutUnsent', { count: unsent })}
            testID="web-sign-out-unsent"
          />
        ) : null}
        <Text style={styles.text}>{t('auth.web.signOutMessage')}</Text>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg },
  text: { ...type.body, color: color.text },
  actions: { gap: space.sm },
});
