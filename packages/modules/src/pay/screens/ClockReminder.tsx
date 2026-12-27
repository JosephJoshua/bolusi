/** "Belum absen hari ini" over Mulai, with the way to Absen, until the person has clocked in. */
import { Banner } from '@bolusi/ui';

import { useClockReminder } from '../attendance-view.js';
import { tpay } from '../i18n.js';

export function ClockReminder({
  now,
  onClock,
}: {
  readonly now: () => number;
  readonly onClock: () => void;
}): React.JSX.Element | null {
  if (!useClockReminder(now)) return null;
  return (
    <Banner
      variant="info"
      icon="clock"
      message={tpay('pay.clock.notYet')}
      // Short, so it stays on the line beside the words.
      actionLabel={tpay('pay.clock.title')}
      onAction={onClock}
      testID="pay.clockReminder"
    />
  );
}
