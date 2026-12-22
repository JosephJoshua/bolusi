// The form a Kiriman's sender notes its tracking in (tracking.ts), on the phone and the PC. The
// screens only draw it.
import { formatDayInText, formatNumber } from '@bolusi/i18n';
import { storeDayBounds } from '@bolusi/schemas';
import { useState } from 'react';

import { useActionRunner, type ActionRunner } from '../../screen-kit/index.js';
import { ti } from '../i18n.js';
import { useInventoryRuntime } from '../runtime.js';
import type { TransferDetailRow } from './queries.js';
import { DAY_MS, HALF_DAY_MS } from './tracking-view.js';
import { MAX_BOXES, MAX_CARRIER, MAX_RESI } from './tracking.js';

/** How many days from today it should arrive in: quick picks, or a typed number. */
export const ARRIVAL_PICKS = [3, 7, 14] as const;
export type ArrivalPick = (typeof ARRIVAL_PICKS)[number] | 'other' | 'none';

const MAX_DAYS = 120;

export interface TrackingForm {
  readonly runner: ActionRunner;
  readonly carrier: string;
  readonly setCarrier: (text: string) => void;
  readonly resi: string;
  readonly setResi: (text: string) => void;
  readonly boxes: string;
  readonly setBoxes: (text: string) => void;
  readonly pick: ArrivalPick;
  readonly setPick: (pick: ArrivalPick) => void;
  /** The typed number of days, for "Lainnya". */
  readonly days: string;
  readonly setDays: (text: string) => void;
  /** "Tiba paling lambat 12/12/2026", under the choice; null with none. */
  readonly arrivalText: string | null;
  readonly daysError: string | undefined;
  readonly dirty: boolean;
  readonly save: () => void;
}

/** The day `days` after today's store day, as its first ms. */
function dayAfter(now: number, days: number): number {
  return storeDayBounds(now).start + days * DAY_MS;
}

/** Noting how a Kiriman sent from here travels; `onDone` runs after a save. */
export function useTrackingForm(
  transfer: Pick<TransferDetailRow, 'id' | 'carrier' | 'resi' | 'boxes' | 'expectedOn' | 'sentAt'>,
  onDone: () => void,
): TrackingForm {
  const runtime = useInventoryRuntime();
  const now = (): number => runtime.now?.() ?? Date.now();
  const runner = useActionRunner();
  const start = storeDayBounds(now()).start;
  const savedDays =
    transfer.expectedOn === null ? null : Math.round((transfer.expectedOn - start) / DAY_MS);
  const [carrier, setCarrier] = useState(transfer.carrier ?? '');
  const [resi, setResi] = useState(transfer.resi ?? '');
  const [boxes, setBoxes] = useState(transfer.boxes === null ? '' : String(transfer.boxes));
  const [pick, setPick] = useState<ArrivalPick>(
    savedDays === null
      ? 'none'
      : (ARRIVAL_PICKS as readonly number[]).includes(savedDays)
        ? (savedDays as ArrivalPick)
        : 'other',
  );
  const [days, setDays] = useState(
    savedDays === null || (ARRIVAL_PICKS as readonly number[]).includes(savedDays)
      ? ''
      : String(Math.max(0, savedDays)),
  );
  const [attempted, setAttempted] = useState(false);
  const typedDays = days === '' ? null : Number(days);
  const pickedDays = pick === 'none' ? null : pick === 'other' ? typedDays : pick;
  // A Kiriman kept as it was keeps its day, even one already past.
  const keepsDay = pick === 'other' && savedDays !== null && typedDays === Math.max(0, savedDays);
  const expectedOn =
    keepsDay && transfer.expectedOn !== null
      ? transfer.expectedOn
      : pickedDays === null
        ? null
        : dayAfter(now(), pickedDays);
  const daysBad = pick === 'other' && (typedDays === null || typedDays > MAX_DAYS);
  const dirty =
    carrier.trim() !== (transfer.carrier ?? '') ||
    resi.trim() !== (transfer.resi ?? '') ||
    boxes !== (transfer.boxes === null ? '' : String(transfer.boxes)) ||
    expectedOn !== transfer.expectedOn;
  return {
    runner,
    carrier,
    setCarrier: (text) => setCarrier(text.slice(0, MAX_CARRIER)),
    resi,
    setResi: (text) => setResi(text.slice(0, MAX_RESI)),
    boxes,
    setBoxes: (text) => {
      const digits = text.replace(/\D/g, '');
      if (digits === '' || Number(digits) <= MAX_BOXES) setBoxes(digits.replace(/^0+/, ''));
    },
    pick,
    setPick,
    days,
    setDays: (text) => setDays(text.replace(/\D/g, '').slice(0, 3)),
    arrivalText:
      expectedOn === null
        ? null
        : ti('inventory.tracking.by', { date: formatDayInText(expectedOn + HALF_DAY_MS) }),
    daysError:
      attempted && daysBad
        ? ti('inventory.tracking.daysBad', { max: formatNumber(MAX_DAYS) })
        : undefined,
    dirty,
    save: () => {
      setAttempted(true);
      if (daysBad) return;
      void runner
        .run(() =>
          runtime.run('trackTransfer', {
            transferId: transfer.id,
            carrier: carrier.trim() === '' ? null : carrier.trim(),
            resi: resi.trim() === '' ? null : resi.trim(),
            boxes: boxes === '' ? null : Number(boxes),
            expectedOn,
          }),
        )
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}
