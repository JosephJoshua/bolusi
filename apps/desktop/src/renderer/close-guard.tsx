// Closing the window (the title bar's X, Alt+F4, the taskbar) while a dialog is open asks first, as
// Escape does inside the dialog: a handover or a correction half filled in is not lost to a slip.
// The renderer holds the close back and asks in the app's own words; "Tutup" closes for real. In a
// browser a page cannot close its own tab, so the browser's own question is the only one.
import { t } from '@bolusi/i18n';
import { ConfirmDialog } from '@bolusi/ui-web';
import { useEffect, useRef, useState } from 'react';

import type { WindowBridge } from '../main/bridge.js';

/**
 * Whether something is typed or taken and not saved: a page or dialog that says so, or a dialog the
 * person used. A page waiting behind the idle lock for its person counts too.
 */
export function holdsUnsaved(): boolean {
  return document.querySelector('[data-unsaved="true"], [data-touched="true"]') !== null;
}

/**
 * Whether something being filled in is open: a dialog, which the page has nowhere else to keep, or
 * unsaved work. A dialog behind the idle lock with nothing typed in it holds nothing back.
 */
export function fillingIn(): boolean {
  if (holdsUnsaved()) return true;
  const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
  return [...dialogs].some((dialog) => dialog.closest('[hidden]') === null);
}

/** The desktop app's own window, which the page can close; not a browser's tab. */
const ownWindow = (): boolean =>
  (window as { bolusi?: { window?: WindowBridge } }).bolusi?.window !== undefined;

export function CloseGuard(): React.JSX.Element {
  const [asking, setAsking] = useState(false);
  const leaving = useRef(false);
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (leaving.current || !fillingIn()) return;
      // Electron keeps the window open when the page cancels its unload, and shows nothing; a
      // browser asks the person itself.
      event.preventDefault();
      event.returnValue = '';
      if (ownWindow()) setAsking(true);
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);
  return (
    <ConfirmDialog
      open={asking}
      title={t('core.closeWindow.title')}
      message={t('core.closeWindow.message')}
      confirmLabel={t('core.closeWindow.confirm')}
      cancelLabel={t('core.closeWindow.keep')}
      closeLabel={t('core.action.close')}
      destructive
      onConfirm={() => {
        leaving.current = true;
        window.close();
      }}
      onCancel={() => setAsking(false)}
      testId="desktop.closeGuard"
    />
  );
}
