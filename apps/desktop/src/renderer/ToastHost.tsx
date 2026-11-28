// The PC's toasts: the ones showing now, stacked near the bottom of the window (clear of a list's
// paging) over whatever page is open, newest at the bottom. A Batalkan that fails says why in its
// place, until it is closed or its window ends.
import { errorCodeOrUnexpected, refusalKeyOf } from '@bolusi/core';
import { t, translateFailure } from '@bolusi/i18n';
import { ToastProvider, useShownToasts, type ShownToast } from '@bolusi/modules/screen-kit';
import { Toast } from '@bolusi/ui-web';

function OneToast({ shown }: { readonly shown: ShownToast }): React.JSX.Element {
  const failed = shown.failed !== undefined;
  return (
    <Toast
      key={failed ? 'failed' : 'shown'}
      tone={failed ? 'danger' : 'success'}
      message={
        failed
          ? translateFailure(refusalKeyOf(shown.failed) ?? errorCodeOrUnexpected(shown.failed))
          : shown.message
      }
      actionLabel={failed || shown.undo === undefined ? undefined : t('core.action.undo')}
      onAction={failed ? undefined : shown.undo}
      busy={shown.undoing}
      onDismiss={shown.dismiss}
      dismissLabel={t('core.action.close')}
      testId={failed ? 'toast.failed' : 'toast'}
    />
  );
}

function ShownToasts(): React.JSX.Element | null {
  const shown = useShownToasts();
  if (shown.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-40 flex justify-center px-4">
      <ol className="pointer-events-auto flex w-full max-w-[480px] flex-col gap-2">
        {shown.map((toast) => (
          <li key={toast.key}>
            <OneToast shown={toast} />
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The toasts for the person signed in, drawn over the counter app. */
export function ToastHost({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <ToastProvider>
      {children}
      <ShownToasts />
    </ToastProvider>
  );
}
