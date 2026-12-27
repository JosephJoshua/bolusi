// "Tutup kas" and the store's other devices: a sale made on one without internet is missing from what
// the drawer should hold, so the count reads as too much money. Said on the count, never stopping it.
import { useEffect, useState } from 'react';

import { tm } from './i18n.js';
import type { LateDevices } from './late-devices.js';
import { useMoneyRuntime } from './runtime.js';

export function lateDevicesText(late: LateDevices): string | null {
  if (late.kind === 'offline') return tm('money.count.devicesOffline');
  if (late.kind !== 'listed' || late.names.length === 0) return null;
  const named = late.names.filter((name) => name !== null);
  return named.length === 0
    ? tm('money.count.deviceUnnamed')
    : tm('money.count.devicesLate', { devices: named.join(', ') });
}

/** Bolusi opened on the other device clears the line while the counter still counts. */
const ASK_EVERY_MS = 30_000;

/** What the count says about them, asked while it is open; null until known and when none is late. */
export function useLateDevices(): string | null {
  const { lateDevices } = useMoneyRuntime();
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (lateDevices === undefined) return undefined;
    let open = true;
    const ask = () =>
      void lateDevices().then(
        (late) => {
          if (open) setText(lateDevicesText(late));
        },
        // It only warns: a count goes on without it.
        () => undefined,
      );
    ask();
    const timer = setInterval(ask, ASK_EVERY_MS);
    return () => {
      open = false;
      clearInterval(timer);
    };
  }, [lateDevices]);
  return text;
}
