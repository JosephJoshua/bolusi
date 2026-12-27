// Pages of Barang that hold unsaved work (the sheet for many items, the Olsera preview) ask before
// they are left, by their own way back or by another place in the sidebar.
import { t } from '@bolusi/i18n';
import { ConfirmDialog } from '@bolusi/ui-web';
import { useEffect, useRef, useState } from 'react';

import { ti } from '../i18n.js';

/** Asked with what leaves the page: it proceeds at once, or after the person says so. */
export type LeaveGuard = (proceed: () => void) => void;

export type RegisterLeaveGuard = (guard: LeaveGuard | null) => void;

/** `guard` for the page's own way back, and the question to render, asked while `unsaved`. */
export function useLeaveQuestion(
  register: RegisterLeaveGuard | undefined,
  unsaved: boolean,
  message: string,
  testId: string,
): { readonly guard: LeaveGuard; readonly question: React.JSX.Element } {
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const current = useRef<LeaveGuard>((proceed) => proceed());
  current.current = (proceed) => (unsaved ? setLeaving(() => proceed) : proceed());
  useEffect(() => {
    register?.((proceed) => current.current(proceed));
    return () => register?.(null);
  }, [register]);
  return {
    guard: (proceed) => current.current(proceed),
    question: (
      <ConfirmDialog
        open={leaving !== null}
        title={ti('inventory.discard.title')}
        message={message}
        confirmLabel={ti('inventory.discard.confirm')}
        cancelLabel={ti('inventory.discard.keep')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          const proceed = leaving;
          setLeaving(null);
          proceed?.();
        }}
        onCancel={() => setLeaving(null)}
        testId={`${testId}.leave`}
      />
    ),
  };
}
