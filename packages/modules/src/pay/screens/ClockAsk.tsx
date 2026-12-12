/**
 * ClockAsk — "Belum absen hari ini", asked once a store day of whoever signs in on this phone and
 * has not clocked in (useClockAsk). "Absen masuk" opens Absen; "Nanti" leaves it to the menu.
 */
import { ConfirmSheet } from '@bolusi/ui';

import { useClockAsk } from '../attendance-view.js';
import { tpay } from '../i18n.js';

export function ClockAsk({
  now,
  onClock,
}: {
  readonly now: () => number;
  readonly onClock: () => void;
}): React.JSX.Element | null {
  const { ask, answered } = useClockAsk(now);
  if (!ask) return null;
  return (
    <ConfirmSheet
      title={tpay('pay.clock.notYet')}
      message={tpay('pay.clock.askMessage')}
      confirmLabel={tpay('pay.clock.in')}
      tone="primary"
      onConfirm={() => {
        answered();
        onClock();
      }}
      cancelLabel={tpay('pay.clock.later')}
      onCancel={answered}
      testID="pay.clockAsk"
    />
  );
}
