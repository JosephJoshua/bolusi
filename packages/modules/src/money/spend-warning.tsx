// The warning a form shows for what it is about to spend (spend-check.ts), asked once the amount rests.
import type { AheadSpendReq } from '@bolusi/schemas';
import { useEffect, useState } from 'react';

import { spendWarningText, type SpendCheck, type SpendWarning } from './spend-check.js';

/** How long the amount rests before it is asked about, while it is typed. */
const REST_MS = 500;

/** The warning for what the form holds now; null with nothing to say, or nothing to ask. */
export function useSpendWarning(
  check: SpendCheck | undefined,
  asked: AheadSpendReq | null,
): SpendWarning | null {
  const key = asked === null ? null : JSON.stringify(asked);
  const [said, setSaid] = useState<{ key: string; warning: SpendWarning | null } | null>(null);
  useEffect(() => {
    if (check === undefined || key === null) return;
    let live = true;
    const timer = setTimeout(() => {
      const request = JSON.parse(key) as AheadSpendReq;
      void check(request)
        .catch(() => null)
        .then((res) => {
          if (!live) return;
          setSaid({
            key,
            warning: res === null ? null : spendWarningText(request, res, Date.now()),
          });
        });
    }, REST_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [check, key]);
  // The answer was about the amount before it once that changes.
  return said !== null && said.key === key ? said.warning : null;
}
