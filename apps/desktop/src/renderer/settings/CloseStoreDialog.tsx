// "Tutup toko" on the PC, the phone's CloseStorePage as a dialog: what is still at the store and what
// to do about each, and closing it once nothing is. A store never used is taken away instead, and one
// that has closed opens again.
import { staffAdminFailure, type StaffAdminFailure, type StoreName } from '@bolusi/core';
import type { StoreClosingControls } from '@bolusi/device/bootstrap/staff';
import {
  closingFailureText,
  closingMeans,
  closingSteps,
} from '@bolusi/device/models/staff/store-closing';
import { t } from '@bolusi/i18n';
import { useOnChange } from '@bolusi/modules/screen-kit';
import type { StoreClosingRes } from '@bolusi/schemas';
import { Banner, Button, Dialog, Skeleton } from '@bolusi/ui-web';
import { useCallback, useRef, useState } from 'react';

interface StoreClosingProps {
  readonly store: StoreName;
  readonly controls: StoreClosingControls;
  readonly onClose: () => void;
  /** It closed, was taken away, or opened again: the list says so. */
  readonly onDone: (message: string) => Promise<void>;
}

export function CloseStoreDialog({
  store,
  controls,
  onClose,
  onDone,
}: StoreClosingProps): React.JSX.Element {
  const [left, setLeft] = useState<StoreClosingRes | null>(null);
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  // Something came in between the check and the press.
  const [late, setLate] = useState(false);
  const latest = useRef(controls);
  latest.current = controls;

  const check = useCallback((): void => {
    setBusy(true);
    setFailure(null);
    setLate(false);
    void latest.current
      .read(store.id)
      .then(setLeft, (error: unknown) => setFailure(staffAdminFailure(error)))
      .finally(() => setBusy(false));
  }, [store.id]);
  useOnChange(check, [check]);

  const steps = left === null ? [] : closingSteps(left);
  const remove = left?.neverUsed === true && steps.length === 0;
  const close = (): void => {
    setBusy(true);
    setFailure(null);
    controls
      .close(store.id, remove)
      .then(async (answer) => {
        if (answer.done) {
          await onDone(
            t(remove ? 'auth.stores.closing.removed' : 'auth.stores.closing.done', {
              store: store.name,
            }),
          );
          return;
        }
        setLeft(answer.left);
        setLate(true);
        setBusy(false);
      })
      .catch((error: unknown) => {
        setBusy(false);
        setFailure(staffAdminFailure(error));
      });
  };

  return (
    <Dialog
      open
      onRequestClose={() => {
        if (!busy || left === null) onClose();
      }}
      title={t(remove ? 'auth.stores.closing.removeTitle' : 'auth.stores.closing.title', {
        store: store.name,
      })}
      closeLabel={t('core.action.close')}
      size="md"
      testId="desktop.stores.close"
      banner={
        failure !== null ? (
          <Banner
            tone={failure === 'offline' ? 'warning' : 'danger'}
            message={closingFailureText(failure)}
          />
        ) : late ? (
          <Banner tone="warning" message={t('auth.stores.closing.left')} />
        ) : undefined
      }
      footer={
        <>
          <Button
            label={t('core.action.back')}
            onClick={onClose}
            disabled={busy && left !== null}
          />
          {left === null || steps.length > 0 ? (
            <Button
              label={t('auth.stores.closing.again')}
              variant="secondary"
              onClick={check}
              busy={busy}
              data-testid="desktop.stores.close.again"
            />
          ) : (
            <Button
              label={t(
                remove ? 'auth.stores.closing.removeConfirm' : 'auth.stores.closing.confirm',
              )}
              variant="danger"
              onClick={close}
              busy={busy}
              data-testid="desktop.stores.close.confirm"
            />
          )}
        </>
      }
    >
      {left === null ? (
        busy ? (
          <div className="flex flex-col gap-2" aria-busy>
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : null
      ) : steps.length > 0 ? (
        <div className="flex flex-col gap-3">
          <p className="text-body text-text">{t('auth.stores.closing.first')}</p>
          <ol
            className="flex flex-col divide-y divide-border rounded-sm border border-border"
            data-testid="desktop.stores.close.steps"
          >
            {steps.map((step, at) => (
              <li key={step.key} className="flex items-start gap-3 px-3 py-2">
                {steps.length === 1 ? null : (
                  <span className="tabular flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-alt text-small font-semibold text-text-muted">
                    {at + 1}
                  </span>
                )}
                <span className="flex min-w-0 flex-col">
                  <span className="text-body font-semibold text-text">{step.title}</span>
                  <span className="text-small text-text-muted">{step.hint}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : remove ? (
        <p className="text-body text-text">{t('auth.stores.closing.removeBody')}</p>
      ) : (
        <div className="flex flex-col gap-2 text-body text-text">
          <p className="font-semibold">{t('auth.stores.closing.ready')}</p>
          {closingMeans().map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
    </Dialog>
  );
}

/** A store that has closed: how its bon and bills are still paid, and opening it again. */
export function ClosedStoreDialog({
  store,
  controls,
  onClose,
  onDone,
}: StoreClosingProps): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  const reopen = (): void => {
    setBusy(true);
    setFailure(null);
    controls
      .reopen(store.id)
      .then(() => onDone(t('auth.stores.closing.reopened', { store: store.name })))
      .catch((error: unknown) => {
        setBusy(false);
        setFailure(staffAdminFailure(error));
      });
  };
  return (
    <Dialog
      open
      onRequestClose={() => {
        if (!busy) onClose();
      }}
      title={store.name}
      closeLabel={t('core.action.close')}
      size="md"
      testId="desktop.stores.closed"
      banner={
        failure === null ? undefined : (
          <Banner
            tone={failure === 'offline' ? 'warning' : 'danger'}
            message={closingFailureText(failure)}
          />
        )
      }
      footer={
        <>
          <Button label={t('core.action.back')} onClick={onClose} disabled={busy} />
          <Button
            label={t('auth.stores.closing.reopen')}
            variant="secondary"
            onClick={reopen}
            busy={busy}
            data-testid="desktop.stores.reopen"
          />
        </>
      }
    >
      <div className="flex flex-col gap-2 text-body text-text">
        <p className="font-semibold">{t('auth.stores.closing.closedTitle')}</p>
        <p>{t('auth.stores.closing.closedBody')}</p>
      </div>
    </Dialog>
  );
}
