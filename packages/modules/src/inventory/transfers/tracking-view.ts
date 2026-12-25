// How a Kiriman's tracking reads on the phone and the PC (tracking.ts): whether it is late, and what
// was noted of how it travels.
import { formatDay, formatNumber } from '@bolusi/i18n';
import { storeDayBounds } from '@bolusi/schemas';

import type { RecordDetail } from '../../screen-kit/record-page.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import { ti } from '../i18n.js';
import { TRANSFER_STAGE_CHIP } from './form.js';
import type { TransferDetailRow, TransferRow } from './queries.js';

export const DAY_MS = 86_400_000;
/** Midday of a store day: its date reads the same in any time zone a device is set to. */
export const HALF_DAY_MS = DAY_MS / 2;

/** Still on its way, all or part of it, after the day it should have arrived by. */
export function transferLate(
  transfer: Pick<TransferRow, 'stage' | 'expectedOn' | 'missingQty' | 'brokenQty'>,
  now: number,
): boolean {
  return (
    transfer.expectedOn !== null &&
    // What is left only waits for the owner's word on broken pieces: nothing is on its way.
    transfer.missingQty > transfer.brokenQty &&
    (transfer.stage === 'sent' || transfer.stage === 'partial') &&
    storeDayBounds(now).start > transfer.expectedOn
  );
}

/** Whole store days past the day it should have arrived by; 0 when it is not late. */
export function daysLate(
  transfer: Pick<TransferRow, 'stage' | 'expectedOn' | 'missingQty' | 'brokenQty'>,
  now: number,
): number {
  if (!transferLate(transfer, now) || transfer.expectedOn === null) return 0;
  return Math.round((storeDayBounds(now).start - transfer.expectedOn) / DAY_MS);
}

/**
 * A Kiriman's chip on lists and its page: its stage, "Ada yang rusak" while broken pieces wait for the
 * sending owner, or "Terlambat" once it is late.
 */
export function transferChip(
  transfer: Pick<TransferRow, 'stage' | 'expectedOn' | 'missingQty' | 'brokenQty'>,
  now: number,
  /** Where the late warning already shows as a banner, the chip names the stage instead. */
  lateSaidApart = false,
): {
  readonly label: string;
  readonly tone: (typeof TRANSFER_STAGE_CHIP)[keyof typeof TRANSFER_STAGE_CHIP]['tone'];
  readonly icon: (typeof TRANSFER_STAGE_CHIP)[keyof typeof TRANSFER_STAGE_CHIP]['icon'];
} {
  if (transfer.brokenQty > 0 && transfer.stage !== 'over') {
    return { label: ti('inventory.transfer.broken.chip'), tone: 'warning', icon: 'warning' };
  }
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
  transfer: Pick<TransferRow, 'stage' | 'expectedOn' | 'missingQty' | 'brokenQty' | 'direction'>,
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
  now: number,
): readonly RecordDetail[] {
  const facts: RecordDetail[] = [];
  if (transfer.expectedOn !== null) {
    facts.push({
      key: 'expected',
      label: ti('inventory.tracking.expected'),
      value: formatDay(transfer.expectedOn + HALF_DAY_MS, now),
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
  transfer: Pick<TransferDetailRow, 'direction' | 'cancelledAt'>,
  reader: { hasPermission(permissionId: string): boolean },
): boolean {
  return (
    transfer.direction === 'out' &&
    transfer.cancelledAt === null &&
    reader.hasPermission(INVENTORY_PERMISSION.transfer)
  );
}
