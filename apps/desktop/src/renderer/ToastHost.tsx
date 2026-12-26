// The PC's toasts: the ones showing now, stacked at the bottom left of the page, just above a
// list's paging and clear of the pane that opens on the right, newest at the bottom. A Batalkan that fails says why in its
// place, until it is closed or its window ends.
import { errorCodeOrUnexpected, refusalKeyOf } from '@bolusi/core';
import { t, translateFailure } from '@bolusi/i18n';
import { ToastProvider, useShownToasts, type ShownToast } from '@bolusi/modules/screen-kit';
import { Toast } from '@bolusi/ui-web';
import { clsx } from 'clsx';

function OneToast({ shown }: { readonly shown: ShownToast }): React.JSX.Element {
  const failed = shown.failed !== undefined;
  return (
    <Toast
      key={failed ? 'failed' : 'shown'}
      tone={failed ? 'danger' : shown.tone}
      message={
        failed
          ? translateFailure(refusalKeyOf(shown.failed) ?? errorCodeOrUnexpected(shown.failed))
          : shown.message
      }
      detail={failed ? undefined : shown.detail}
      actionLabel={
        failed
          ? undefined
          : shown.undo !== undefined
            ? t('core.action.undo')
            : shown.open !== undefined
              ? t('core.action.view')
              : undefined
      }
      onAction={failed ? undefined : (shown.undo ?? shown.open)}
      busy={shown.undoing}
      onDismiss={shown.dismiss}
      dismissLabel={t('core.action.close')}
      testId={failed ? 'toast.failed' : 'toast'}
    />
  );
}

function ShownToasts({ collapsed }: { readonly collapsed: boolean }): React.JSX.Element | null {
  const shown = useShownToasts();
  if (shown.length === 0) return null;
  return (
    <div
      className={clsx(
        // Above dialogs (z-50): a step done in one says so over the scrim. A dialog reaches down to
        // the window's bottom but stays under the top bar, so the note then takes the bar's room. So
        // it does over a page whose bottom is written in.
        'pointer-events-none fixed bottom-14 right-4 z-[60] flex [body:has([role=dialog],[data-toasts=top])_&]:inset-x-4 [body:has([role=dialog],[data-toasts=top])_&]:bottom-auto [body:has([role=dialog],[data-toasts=top])_&]:top-1 [body:has([role=dialog],[data-toasts=top])_&]:justify-center',
        // The page starts after the sidebar (AppShell's 64 or 232 px), with its 24 px gutter.
        collapsed ? 'left-[88px]' : 'left-[256px]',
      )}
    >
      <ol className="pointer-events-auto flex w-full max-w-[400px] flex-col gap-2">
        {shown.map((toast) => (
          <li key={toast.key}>
            <OneToast shown={toast} />
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * The toasts for the person signed in, drawn over the counter app. A note stays with the `place`
 * that raised it: another page of the sidebar drops it.
 */
export function ToastHost({
  place,
  collapsed = false,
  children,
}: {
  readonly place?: string | undefined;
  /** The sidebar is down to icons, so the page (and its toasts) start further left. */
  readonly collapsed?: boolean | undefined;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <ToastProvider place={place}>
      {children}
      <ShownToasts collapsed={collapsed} />
    </ToastProvider>
  );
}
