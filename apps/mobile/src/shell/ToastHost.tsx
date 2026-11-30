// The phone's toasts: the ones showing now, stacked in the bottom dock of whichever screen is open,
// above its action, newest at the bottom. A Batalkan that fails says why in its place, and goes
// after the same window.
import { errorCodeOrUnexpected, refusalKeyOf } from '@bolusi/core';
import { t, translateFailure } from '@bolusi/i18n';
import { ShellToastProvider, Toast, space } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { useShownToasts, type ShownToast } from '@bolusi/modules/screen-kit';

function OneToast({ shown }: { readonly shown: ShownToast }): React.JSX.Element {
  return shown.failed === undefined ? (
    <Toast
      message={shown.message}
      tone={shown.tone}
      actionLabel={shown.undo === undefined ? undefined : t('core.action.undo')}
      onAction={shown.undo}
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

export function ToastHost({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  const shown = useShownToasts();
  const toast =
    shown.length === 0 ? null : (
      <View style={styles.stack}>
        {shown.map((one) => (
          <OneToast key={one.key} shown={one} />
        ))}
      </View>
    );
  return <ShellToastProvider toast={toast}>{children}</ShellToastProvider>;
}
