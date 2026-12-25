/**
 * The Xendit part of a QRIS method's dialog on the PC, the phone's QrisConnectSection over the same
 * `useQrisConnection`: connect it with the Xendit secret key, or disconnect it after asking.
 */
import { t } from '@bolusi/i18n';
import { Button, Chip, ConfirmDialog, SecretField } from '@bolusi/ui-web';
import { CircleCheck } from 'lucide-react';
import { useState } from 'react';

import { tm } from '../i18n.js';
import type { QrisConnectionControl } from '../qris-hooks.js';
import { QRIS_FAILURE_KEY } from '../qris.js';

export function QrisConnectSection({
  control,
  name,
  incomplete,
  testId = 'money.desk.methodForm.qris',
}: {
  readonly control: QrisConnectionControl;
  /** The method, as the counter sees it. */
  readonly name: string;
  /** Saving was tried with part of a key typed. */
  readonly incomplete: boolean;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const { state, connection, failure } = control;
  const keyError =
    failure !== null
      ? tm(QRIS_FAILURE_KEY[failure])
      : incomplete
        ? tm('money.qris.keyIncomplete')
        : undefined;
  const [asking, setAsking] = useState(false);
  return (
    <section className="flex flex-col gap-2 border-t border-border pt-4" data-testid={testId}>
      <h3 className="text-body font-semibold text-text">{tm('money.qris.section')}</h3>
      {state.status === 'loading' && connection === null ? (
        <p className="text-body text-text-muted" data-testid={`${testId}.checking`}>
          {tm('money.qris.checking')}
        </p>
      ) : state.status === 'failed' && connection === null ? (
        <div
          className="flex items-center justify-between gap-3"
          data-testid={`${testId}.checkFailed`}
        >
          <p className="text-body text-text-muted">
            {`${tm('money.qris.checkFailed')} ${tm(QRIS_FAILURE_KEY[state.reason])}`}
          </p>
          <Button
            label={tm('money.qris.retry')}
            variant="text"
            size="sm"
            onClick={control.reload}
            data-testid={`${testId}.reload`}
          />
        </div>
      ) : connection !== null ? (
        <div
          className="flex items-center justify-between gap-3"
          data-testid={`${testId}.connected`}
        >
          <Chip
            icon={CircleCheck}
            tone="success"
            label={tm(
              connection.environment === 'test'
                ? 'money.qris.testConnected'
                : 'money.qris.connected',
            )}
          />
          <Button
            label={tm('money.qris.disconnect')}
            variant="dangerText"
            size="sm"
            className="-mr-2"
            disabled={control.busy}
            onClick={() => setAsking(true)}
            data-testid={`${testId}.disconnect`}
          />
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-4">
            <p className="text-body text-text-muted">{tm('money.qris.connectHint')}</p>
            {control.connecting ? null : (
              <Button
                label={tm('money.qris.offer')}
                variant="secondary"
                className="shrink-0"
                onClick={control.startConnecting}
                data-testid={`${testId}.offer`}
              />
            )}
          </div>
          {control.connecting ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-body text-text">{tm('money.qris.connectTurns', { name })}</p>
              <SecretField
                className="w-full"
                label={tm('money.qris.secretKey')}
                showLabel={tm('money.qris.showKey')}
                hideLabel={tm('money.qris.hideKey')}
                value={control.secretKey}
                onChange={(event) => control.setSecretKey(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                error={keyError}
                autoFocus
                data-testid={`${testId}.key`}
              />
              <Button
                label={tm('money.qris.connect')}
                disabled={!control.keyTyped}
                busy={control.busy}
                onClick={() => void control.connect()}
                data-testid={`${testId}.connect`}
              />
            </div>
          ) : null}
        </>
      )}
      {connection !== null && failure !== null ? (
        <p role="alert" className="text-small text-danger">
          {tm(QRIS_FAILURE_KEY[failure])}
        </p>
      ) : null}
      <ConfirmDialog
        open={asking}
        title={tm('money.qris.disconnectTitle')}
        message={tm('money.qris.disconnectMessage')}
        confirmLabel={tm('money.qris.disconnect')}
        cancelLabel={t('core.action.back')}
        closeLabel={tm('money.qris.close')}
        destructive
        onConfirm={() => {
          setAsking(false);
          void control.disconnect();
        }}
        onCancel={() => setAsking(false)}
        testId={`${testId}.confirm`}
      />
    </section>
  );
}
