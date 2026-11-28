// How stock movements read in a history: what happened, and the signed change.
import { OPNAME_USE_KIND } from './constants.js';
import { ti } from './i18n.js';
import type { MovementRow } from './queries.js';

/** "Diambil untuk K7Q-0042", "Dihitung: 5". */
export function movementTitle(movement: MovementRow): string {
  switch (movement.kind) {
    case 'counted':
      return movement.useKind === OPNAME_USE_KIND
        ? ti('inventory.movement.opname', {
            opname: movement.useLabel ?? '',
            count: movement.counted ?? 0,
          })
        : ti('inventory.movement.counted', { count: movement.counted ?? 0 });
    case 'taken':
      return ti('inventory.movement.taken', { use: movement.useLabel ?? '' });
    case 'put_back':
      return ti('inventory.movement.putBack', { use: movement.useLabel ?? '' });
    case 'received':
      switch (movement.useKind) {
        case 'transfer_arrival':
          return ti('inventory.movement.transferIn', { transfer: movement.useLabel ?? '' });
        case 'transfer_cancel':
        case 'transfer_settlement':
          return ti('inventory.movement.transferBack', { transfer: movement.useLabel ?? '' });
        default:
          return ti('inventory.movement.received', { source: movement.useLabel ?? '' });
      }
    case 'sent':
      return movement.useKind === 'transfer_settlement'
        ? ti('inventory.movement.transferArrivedLate', { transfer: movement.useLabel ?? '' })
        : ti('inventory.movement.transferOut', { transfer: movement.useLabel ?? '' });
  }
}

/** The change as the shelf saw it: "+2", "−1", or "±0" for a count that matched. */
export function signedQty(qty: number): string {
  if (qty === 0) return '±0';
  return qty > 0 ? `+${String(qty)}` : `−${String(-qty)}`;
}

/** Stock as shown beside a part: a true minus sign below zero, so "−1" never reads as "- 1". */
export function stockText(onHand: number): string {
  return onHand < 0 ? `−${String(-onHand)}` : String(onHand);
}
