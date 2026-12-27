// The phone's toasts: the ones showing now, stacked in the bottom dock of whichever screen is open,
// above its action, newest at the bottom. A Batalkan that fails says why in its place, and goes
// after the same window. It also hands every screen the way to sign in again, which a read the
// server refused the person's PIN for offers, and lets a place's top level be pulled down to sync.
import { errorCodeOrUnexpected, refusalKeyOf } from '@bolusi/core';
import { t, translateFailure } from '@bolusi/i18n';
import { ShellToastProvider, SignInAgainContext, Toast, space, type SignInAgain } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { useShownToasts, type ShownToast } from '@bolusi/modules/screen-kit';

import { PullHost } from './PullHost.js';

function OneToast({ shown }: { readonly shown: ShownToast }): React.JSX.Element {
  return shown.failed === undefined ? (
    <Toast
      message={shown.message}
      detail={shown.detail}
      tone={shown.tone}
      actionLabel={
        shown.undo !== undefined
          ? t('core.action.undo')
          : shown.open !== undefined
            ? t('core.action.view')
            : undefined
      }
      onAction={shown.undo ?? shown.open}
      onHide={shown.dismiss}
      autoHide={false}
      testID="toast"
    />
  ) : (
    <Toast
      key="failed"
      message={translateFailure(refusalKeyOf(shown.failed) ?? errorCodeOrUnexpected(shown.failed))}
      tone="danger"
      onHide={shown.dismiss}
      autoHide={false}
      testID="toast.failed"
    />
  );
}

const styles = StyleSheet.create({ stack: { gap: space.sm } });

export function ToastHost({
  signInAgain = null,
  pullSync,
  children,
}: {
  readonly signInAgain?: SignInAgain | null | undefined;
  readonly pullSync?: (() => Promise<string | null>) | undefined;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const shown = useShownToasts();
  const toast =
    shown.length === 0 ? null : (
      <View style={styles.stack}>
        {shown.map((one) => (
          <OneToast key={one.key} shown={one} />
        ))}
      </View>
    );
  return (
    <SignInAgainContext.Provider value={signInAgain}>
      <ShellToastProvider toast={toast}>
        <PullHost sync={pullSync}>{children}</PullHost>
      </ShellToastProvider>
    </SignInAgainContext.Provider>
  );
}
