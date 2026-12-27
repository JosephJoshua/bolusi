// "Belum absen hari ini" over Mulai, with the way to Absen, until the person has clocked in.
import { Banner, Button } from '@bolusi/ui-web';
import { Clock } from 'lucide-react';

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
      tone="info"
      icon={Clock}
      message={tpay('pay.clock.notYet')}
      action={
        <Button
          label={tpay('pay.clock.in')}
          variant="secondary"
          size="sm"
          onClick={onClock}
          data-testid="pay.desk.clockReminder"
        />
      }
    />
  );
}
