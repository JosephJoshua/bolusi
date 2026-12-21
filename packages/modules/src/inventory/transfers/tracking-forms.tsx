// Kiriman tracking on the phone and the PC (tracking.ts): how it reads, whether it is late, and the
// form its sender notes it in. The screens only draw them.
import { formatDayInText, formatNumber } from '@bolusi/i18n';
import { storeDayBounds } from '@bolusi/schemas';
import { useState } from 'react';

import { useActionRunner, type ActionRunner } from '../../screen-kit/index.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import { ti } from '../i18n.js';
import { useInventoryRuntime } from '../runtime.js';
import { TRANSFER_STAGE_CHIP } from './form.js';
import type { TransferDetailRow, TransferRow } from './queries.js';
import { MAX_BOXES, MAX_CARRIER, MAX_RESI } from './tracking.js';
import { paperDate } from '../../screen-kit/paper-dates.js';

const DAY_MS = 86_400_000;
/** Midday of a store day: its date reads the same in any time zone a device is set to. */
const HALF_DAY_MS = DAY_MS / 2;

/** Still on its way, all or part of it, after the day it should have arrived by. */
export function transferLate(
  transfer: Pick<TransferRow, 'stage' | 'expectedOn'>,
  now: number,
): boolean {
  return (
    transfer.expectedOn !== null &&
    (transfer.stage === 'sent' || transfer.stage === 'partial') &&
    storeDayBounds(now).start > transfer.expectedOn
  );
}

/** Whole store days past the day it should have arrived by; 0 when it is not late. */
export function daysLate(transfer: Pick<TransferRow, 'stage' | 'expectedOn'>, now: number): number {
  if (!transferLate(transfer, now) || transfer.expectedOn === null) return 0;
  return Math.round((storeDayBounds(now).start - transfer.expectedOn) / DAY_MS);
}

/** A Kiriman's chip on lists and its page: its stage, or "Terlambat" once it is late. */
export function transferChip(
  transfer: Pick<TransferRow, 'stage' | 'expectedOn'>,
  now: number,
  /** Where the late warning already shows as a banner, the chip names the stage instead. */
  lateSaidApart = false,
): {
  readonly label: string;
  readonly tone: (typeof TRANSFER_STAGE_CHIP)[keyof typeof TRANSFER_STAGE_CHIP]['tone'];
  readonly icon: (typeof TRANSFER_STAGE_CHIP)[keyof typeof TRANSFER_STAGE_CHIP]['icon'];
} {
  if (!lateSaidApart && transferLate(transfer, now)) {
    return {
      label: ti('inventory.tracking.lateBy', { count: daysLate(transfer, now) }),
      tone: 'danger',
      icon: 'warning',
    };
  }
  const chip = TRANSFER_STAGE_CHIP[transfer.stage];
  return { label: ti(`inventory.transfer.stage.${transfer.stage}`), ...chip };
}

/** The warning on a late Kiriman: who to call, by which side reads it; null when it is not late. */
export function lateHint(
  transfer: Pick<TransferRow, 'stage' | 'expectedOn' | 'direction'>,
  now: number,
): string | null {
  if (!transferLate(transfer, now)) return null;
  return ti(
    transfer.direction === 'out' ? 'inventory.tracking.lateOut' : 'inventory.tracking.lateIn',
    {
      count: daysLate(transfer, now),
    },
  );
}

/** Each noted part as a fact; the resi last and `wide`; empty when nothing was noted. */
export function trackingFacts(
  transfer: Pick<TransferDetailRow, 'carrier' | 'resi' | 'boxes' | 'expectedOn'>,
): readonly {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly wide?: boolean;
}[] {
  const facts: { key: string; label: string; value: string; wide?: boolean }[] = [];
  if (transfer.expectedOn !== null) {
    facts.push({
      key: 'expected',
      label: ti('inventory.tracking.expected'),
      value: paperDate(transfer.expectedOn + HALF_DAY_MS),
    });
  }
  if (transfer.carrier !== null) {
    facts.push({
      key: 'carrier',
      label: ti('inventory.tracking.carrier'),
      value: transfer.carrier,
    });
  }
  if (transfer.boxes !== null) {
    facts.push({
      key: 'boxes',
      label: ti('inventory.tracking.boxes'),
      value: formatNumber(transfer.boxes),
    });
  }
  // A resi is one long code: it takes the whole row so it never breaks in two.
  if (transfer.resi !== null) {
    facts.push({
      key: 'resi',
      label: ti('inventory.tracking.resi'),
      value: transfer.resi,
      wide: true,
    });
  }
  return facts;
}

/** The sender notes it while it is not cancelled. */
export function canTrack(
  transfer: Pick<TransferDetailRow, 'direction' | 'stage'>,
  reader: { hasPermission(permissionId: string): boolean },
): boolean {
  return (
    transfer.direction === 'out' &&
    transfer.stage !== 'cancelled' &&
    reader.hasPermission(INVENTORY_PERMISSION.transfer)
  );
}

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
