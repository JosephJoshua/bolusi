/**
 * QrisDialog — the PC's QR for one payment line, the phone's QrisStep over the same
 * `useQrisCharge`: the amount, the QR the customer scans off the counter screen, and what is
 * happening until Xendit confirms the payment. Closing keeps the QR for that line; when it cannot be
 * made or it expired, the counter can take the payment by hand instead. "Batalkan QR" gives up on it
 * to take the bill another way.
 */
import { formatMoney, formatTime } from '@bolusi/i18n';
import type { QrisCharge } from '@bolusi/schemas';
import { Banner, Button, Dialog, QrCode, Spinner, StatePanel } from '@bolusi/ui-web';
import { CircleAlert, CircleCheck, Clock } from 'lucide-react';

import { tm } from '../i18n.js';
import { useQrisCharge, type OpenQr } from '../qris-hooks.js';
import { QRIS_FAILURE_KEY, type QrisPort } from '../qris.js';

export interface QrisDialogProps {
  readonly open: OpenQr;
  readonly port: QrisPort;
  readonly canSimulate: boolean;
  readonly onPaid: (charge: QrisCharge) => void;
  readonly onRenew: () => void;
  readonly onTakeByHand: () => void;
  /** Give up on the QR, to take the bill another way. */
  readonly onCancel: () => void;
  readonly onClose: () => void;
  readonly testId?: string | undefined;
}

/** Big enough to scan from a phone held across the counter, smaller on a short screen. */
const QR_SIZE = 'min(240px, 34vh)';

export function QrisDialog({
  open,
  port,
  canSimulate,
  onPaid,
  onRenew,
  onTakeByHand,
  onCancel,
  onClose,
  testId = 'money.desk.qris',
}: QrisDialogProps): React.JSX.Element {
  const view = useQrisCharge(port, open, onPaid);
  const { state } = view;
  const amount = formatMoney(open.body.amount);
  const byHand = (
    <Button
      label={tm('money.qris.byHand')}
      variant="text"
      onClick={onTakeByHand}
      data-testid={`${testId}.byHand`}
    />
  );

  const footer =
    state.kind === 'paid' ? (
      <Button
        label={tm('money.qris.done')}
        variant="primary"
        onClick={onClose}
        data-testid={`${testId}.done`}
      />
    ) : state.kind === 'expired' && open.key !== null ? (
      <>
        {byHand}
        <Button
          label={tm('money.qris.renew')}
          variant="primary"
          onClick={onRenew}
          data-testid={`${testId}.renew`}
        />
      </>
    ) : state.kind === 'failed' ? (
      <>
        {byHand}
        <Button
          label={tm('money.qris.retry')}
          variant="primary"
          onClick={view.retry}
          data-testid={`${testId}.retry`}
        />
      </>
    ) : (
      <Button label={tm('money.qris.close')} onClick={onClose} data-testid={`${testId}.close`} />
    );

  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tm('money.qris.title')}
      closeLabel={tm('money.qris.close')}
      size="md"
      banner={
        state.kind === 'waiting' && state.charge.environment === 'test' ? (
          <Banner
            tone="info"
            message={tm('money.qris.testMode')}
            action={
              canSimulate ? (
                <Button
                  label={tm('money.qris.simulate')}
                  size="sm"
                  busy={view.simulating}
                  onClick={view.simulate}
                  data-testid={`${testId}.simulate`}
                />
              ) : undefined
            }
          />
        ) : undefined
      }
      aside={
        state.kind === 'waiting' ? (
          // Apart from closing: giving up on the QR is not the next step.
          <Button
            label={tm('money.qris.cancelQr')}
            variant="dangerText"
            edge="start"
            onClick={onCancel}
            data-testid={`${testId}.cancelQr`}
          />
        ) : undefined
      }
      footer={footer}
      testId={testId}
    >
      {/* Read out when the QR turns paid, expired or failed. */}
      <div aria-live="polite">
        {state.kind === 'creating' || state.kind === 'waiting' ? (
          // The QR beside what it is for, so it fits a short screen without scrolling.
          <div className="flex items-center gap-6 py-1">
            {state.kind === 'waiting' ? (
              <QrCode
                value={state.charge.qrString}
                label={tm('money.qris.qrLabel', { amount })}
                size={QR_SIZE}
                testId={`${testId}.code`}
              />
            ) : (
              <div
                className="flex items-center justify-center rounded-sm bg-surface-alt"
                style={{ width: QR_SIZE, height: QR_SIZE }}
                data-testid={`${testId}.creating`}
              >
                <Spinner size={24} />
              </div>
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <p
                className="tabular text-display font-bold text-text"
                data-testid={`${testId}.amount`}
              >
                {amount}
              </p>
              <p className="text-body text-text">
                {tm(state.kind === 'waiting' ? 'money.qris.scan' : 'money.qris.creating')}
              </p>
              {state.kind === 'waiting' ? (
                <div className="flex flex-col gap-1">
                  <p
                    role="status"
                    className={
                      state.reconnecting
                        ? 'flex items-center gap-2 text-body font-semibold text-warning'
                        : 'flex items-center gap-2 text-body font-semibold text-text'
                    }
                    data-testid={`${testId}.status`}
                  >
                    <Spinner />
                    {tm(state.reconnecting ? 'money.qris.reconnecting' : 'money.qris.waiting')}
                  </p>
                  <p className="text-small text-text-muted" data-testid={`${testId}.expires`}>
                    {tm('money.qris.expiresAt', { time: formatTime(state.charge.expiresAt) })}
                  </p>
                </div>
              ) : null}
              {view.simulateFailure === null ? null : (
                <p className="text-small text-danger">
                  {tm(QRIS_FAILURE_KEY[view.simulateFailure])}
                </p>
              )}
            </div>
          </div>
        ) : state.kind === 'paid' ? (
          <StatePanel
            icon={CircleCheck}
            tone="success"
            title={tm('money.qris.paid')}
            hint={tm('money.qris.paidMessage', { amount: formatMoney(state.charge.amount) })}
            testId={`${testId}.paid`}
          />
        ) : state.kind === 'cancelled' ? (
          <StatePanel
            icon={Clock}
            title={tm('money.qris.cancelled')}
            hint={tm('money.qris.cancelledMessage')}
            testId={`${testId}.cancelled`}
          />
        ) : state.kind === 'expired' ? (
          <StatePanel
            icon={Clock}
            title={tm('money.qris.expired')}
            hint={open.key === null ? undefined : tm('money.qris.expiredMessage')}
            testId={`${testId}.expired`}
          />
        ) : (
          <StatePanel
            icon={CircleAlert}
            tone="danger"
            title={tm(QRIS_FAILURE_KEY[state.reason])}
            testId={`${testId}.failed`}
          />
        )}
      </div>
    </Dialog>
  );
}
