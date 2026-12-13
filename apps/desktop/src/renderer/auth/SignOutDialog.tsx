// "Keluar" on the web app: the browser's registration ends on the server and everything Bolusi keeps
// in this browser is erased; the next visit signs in again. Asked once, with what would be lost.
import { t } from '@bolusi/i18n';
import { Banner, Button, Dialog } from '@bolusi/ui-web';
import { useState } from 'react';

import type { SignOutOutcome } from '../../core/api.js';

export function SignOutDialog({
  open,
  unsent,
  onSignOut,
  onClose,
}: {
  readonly open: boolean;
  /** Changes and photos not sent yet, which the erase would lose. */
  readonly unsent: number;
  readonly onSignOut: () => Promise<SignOutOutcome>;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'offline' | 'failed' | null>(null);
  const close = (): void => {
    if (busy) return;
    setProblem(null);
    onClose();
  };
  const signOut = async (): Promise<void> => {
    setBusy(true);
    setProblem(null);
    const outcome = await onSignOut().catch((): SignOutOutcome => 'failed');
    // Signed out: the page starts again on an empty browser, so this dialog goes with it.
    if (outcome === 'signedOut') return;
    setBusy(false);
    setProblem(outcome);
  };
  return (
    <Dialog
      open={open}
      onRequestClose={close}
      title={t('auth.web.signOutTitle')}
      description={t('auth.web.signOutMessage')}
      closeLabel={t('core.action.close')}
      size="sm"
      testId="web.signOut"
      banner={
        problem !== null ? (
          <Banner
            tone="danger"
            message={t(
              problem === 'offline' ? 'auth.web.signOutOffline' : 'auth.web.signOutFailed',
            )}
          />
        ) : unsent > 0 ? (
          <Banner tone="warning" message={t('auth.web.signOutUnsent', { count: unsent })} />
        ) : null
      }
      footer={
        <>
          <Button
            label={t('auth.web.stay')}
            onClick={close}
            disabled={busy}
            autoFocus
            data-testid="web.signOut.cancel"
          />
          <Button
            label={t('auth.web.signOut')}
            variant="danger"
            busy={busy}
            onClick={() => void signOut()}
            data-testid="web.signOut.confirm"
          />
        </>
      }
    />
  );
}
