// "Belum absen hari ini" on the counter PC: asked once a store day of whoever signs in here and has
// not clocked in (useClockAsk). "Absen masuk" opens Absen; "Nanti" leaves it to the person menu.
import { t } from '@bolusi/i18n';
import { ConfirmDialog } from '@bolusi/ui-web';

import { useClockAsk } from '../attendance-view.js';
import { tpay } from '../i18n.js';

export function ClockAsk({
  now,
  onClock,
  next = null,
}: {
  readonly now: () => number;
  readonly onClock: () => void;
  /** What else may be asked at sign-in, once this is not. */
  readonly next?: React.ReactNode;
}): React.JSX.Element {
  const { ask, settled, answered } = useClockAsk(now);
  if (settled) return <>{next}</>;
  return (
    <ConfirmDialog
      open={ask}
      title={tpay('pay.clock.notYet')}
      message={tpay('pay.clock.askMessage')}
      confirmLabel={tpay('pay.clock.in')}
      cancelLabel={tpay('pay.clock.later')}
      closeLabel={t('core.action.close')}
      onConfirm={() => {
        answered();
        onClock();
      }}
      onCancel={answered}
      testId="pay.desk.clockAsk"
    />
  );
}
