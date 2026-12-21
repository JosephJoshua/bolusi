// The counter's warning before a phone leaves (docs/ai.md, "Handover photo check"): the handover
// photo just taken is held against the servisan's intake photo by the server, and a phone that
// looks like another one, or shows damage intake did not, is said on the handover form. It never
// stops the handover: the counter looks at the phone and decides. With no connection nothing is
// said here; the server looks at the saved handover later and tells the owner in Perlu dicek.
import type { MediaRef } from '@bolusi/schemas';
import { useEffect, useState } from 'react';

import type { RepairKey } from './i18n.js';
import { useRepairRuntime } from './runtime.js';

/** How often a photo still uploading is asked about again, and how many times. */
const RETRY_MS = 3000;
const RETRIES = 10;

export type HandoverPhotoWarning = 'otherPhone' | 'newDamage';

export const HANDOVER_PHOTO_WARNING_KEY: Readonly<Record<HandoverPhotoWarning, RepairKey>> = {
  otherPhone: 'repair.handover.photoWarning.otherPhone',
  newDamage: 'repair.handover.photoWarning.newDamage',
};

/** What to warn of for the photo the form holds now; null while there is nothing to say. */
export function useHandoverPhotoWarning(
  ticketId: string,
  photo: MediaRef | null,
): HandoverPhotoWarning | null {
  const check = useRepairRuntime().checkHandoverPhoto;
  const mediaId = photo?.mediaId ?? null;
  const [said, setSaid] = useState<{ mediaId: string; warning: HandoverPhotoWarning } | null>(null);
  useEffect(() => {
    if (check === undefined || mediaId === null) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = (left: number): void => {
      void check(ticketId, mediaId)
        .catch(() => null)
        .then((answer) => {
          if (!live) return;
          if (answer === 'notYet') {
            if (left > 0) timer = setTimeout(() => ask(left - 1), RETRY_MS);
          } else if (answer === 'otherPhone' || answer === 'newDamage') {
            setSaid({ mediaId, warning: answer });
          }
        });
    };
    ask(RETRIES);
    return () => {
      live = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [check, ticketId, mediaId]);
  // A retaken photo starts clean: the warning was about the photo before it.
  return said !== null && said.mediaId === mediaId ? said.warning : null;
}
