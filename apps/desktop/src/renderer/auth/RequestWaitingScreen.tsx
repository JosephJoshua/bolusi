// A browser asked for and waiting for an owner (the web app, someone who may not register one): it
// looks by itself every little while, and the person may look now or give up. A refused one starts
// again from the sign-in.
import { classifyFailure, failureKey } from '@bolusi/device/models/enrollment/model';
import { t } from '@bolusi/i18n';
import { Button } from '@bolusi/ui-web';
import { Clock, CircleX } from 'lucide-react';
import { useState } from 'react';

import type { DeviceRequestView } from '../../core/api.js';
import { AuthHeading, AuthLayout } from './AuthLayout.js';

export function RequestWaitingScreen({
  request,
  onCheck,
  onCancel,
}: {
  readonly request: DeviceRequestView;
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
        (error: unknown) => setAnswer(t(failureKey(classifyFailure(error)) as never)),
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
  const Icon = refused ? CircleX : Clock;
  return (
    <AuthLayout testId={refused ? 'request.refused' : 'request.waiting'}>
      <div className="flex flex-col items-center text-center">
        <Icon
          size={48}
          strokeWidth={1.5}
          aria-hidden
          className={`mb-4 ${refused ? 'text-danger' : 'text-text-muted'}`}
        />
        <AuthHeading
          title={t(refused ? 'auth.web.refusedTitle' : 'auth.web.waitingTitle')}
          align="center"
        />
        <div className="mb-6 w-full rounded-sm bg-surface-alt px-4 py-3">
          <p className="text-small text-text-muted">{t('auth.enroll.storeLabel')}</p>
          <p className="break-words text-heading font-semibold text-text">{request.storeName}</p>
        </div>
        <p className="mb-6 text-body text-text-muted">
          {t(refused ? 'auth.web.refusedBody' : 'auth.web.waitingBody')}
        </p>
        <div className="flex w-full flex-col gap-2">
          {refused ? (
            <Button
              label={t('auth.web.startAgain')}
              variant="primary"
              size="lg"
              className="w-full"
              busy={busy === 'cancel'}
              onClick={cancel}
              data-testid="request.again"
            />
          ) : (
            <>
              <Button
                label={t('auth.web.checkAgain')}
                size="lg"
                className="w-full"
                busy={busy === 'check'}
                disabled={busy !== null}
                onClick={check}
                data-testid="request.check"
              />
              <p
                role="status"
                className="text-center text-body text-text empty:hidden"
                data-testid="request.answer"
              >
                {answer}
              </p>
              <Button
                label={t('auth.web.cancelRequest')}
                variant="text"
                className="self-center"
                disabled={busy !== null}
                onClick={cancel}
                data-testid="request.cancel"
              />
            </>
          )}
        </div>
      </div>
    </AuthLayout>
  );
}
