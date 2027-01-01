// How stock movements read in a history: what happened, and the signed change.
import { keepNumbersWhole } from '@bolusi/i18n';

import { OPNAME_USE_KIND, placeQty, SHOP_WORK_USE_KIND, type RusakCause } from './constants.js';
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
        : placeQty(movement, 'stock') === 0
          ? ti('inventory.movement.countedSame', { count: movement.counted ?? 0 })
          : ti('inventory.movement.counted', { count: movement.counted ?? 0 });
    case 'taken':
      if (movement.useKind === SHOP_WORK_USE_KIND) return ti('inventory.movement.workTaken');
      return ti('inventory.movement.taken', { use: movement.useLabel ?? '' });
    case 'put_back':
      if (movement.useKind === SHOP_WORK_USE_KIND) return ti('inventory.movement.workPutBack');
      return movement.place === 'rusak'
        ? ti('inventory.movement.putBackRusak', { use: movement.useLabel ?? '' })
        : ti('inventory.movement.putBack', { use: movement.useLabel ?? '' });
    case 'moved':
      return movement.place === 'rusak'
        ? ti('inventory.movement.toRusak')
        : ti('inventory.movement.fromRusak');
    case 'received':
      switch (movement.useKind) {
        case 'transfer_arrival':
          return ti(
            movement.place === 'rusak'
              ? 'inventory.movement.transferInRusak'
              : 'inventory.movement.transferIn',
            { transfer: movement.useLabel ?? '' },
          );
        case 'transfer_cancel':
        case 'transfer_settlement':
          return ti('inventory.movement.transferBack', { transfer: movement.useLabel ?? '' });
        case 'return_replacement':
          return ti('inventory.movement.returnReplaced', { return: movement.useLabel ?? '' });
        case 'return_refused':
          return ti('inventory.movement.returnRefused', { return: movement.useLabel ?? '' });
        case 'return_cancelled':
          return ti('inventory.movement.returnCancelled', { return: movement.useLabel ?? '' });
        case 'consignment_receipt':
          return ti('inventory.movement.consignmentIn', { source: movement.useLabel ?? '' });
        case 'donor_phone':
          return ti('inventory.movement.fromPhone', { phone: movement.useLabel ?? '' });
        default:
          return movement.useLabel === null
            ? ti('inventory.movement.receivedPlain')
            : ti('inventory.movement.received', { source: movement.useLabel });
      }
    case 'sent':
      if (movement.useKind === 'supplier_return') {
        return ti('inventory.movement.supplierReturn', { return: movement.useLabel ?? '' });
      }
      if (movement.useKind === 'consignment_return') {
        return ti('inventory.movement.consignmentOut', { source: movement.useLabel ?? '' });
      }
      return movement.useKind === 'transfer_settlement'
        ? ti('inventory.movement.transferArrivedLate', { transfer: movement.useLabel ?? '' })
        : ti(
            movement.place === 'rusak'
              ? 'inventory.movement.transferOutRusak'
              : 'inventory.movement.transferOut',
            { transfer: movement.useLabel ?? '' },
          );
    case 'reversed':
      if (movement.useKind === 'return_replacement' || movement.useKind === 'return_refused') {
        return ti('inventory.movement.returnUndone', { return: movement.useLabel ?? '' });
      }
      return ti('inventory.movement.receiptVoided', { source: movement.useLabel ?? '' });
    case 'sold':
      // Pieces back from a cancelled or returned sale are a sale's movement with the sign turned.
      if (movement.useKind === 'warranty') {
        return ti('inventory.movement.warrantySwap', { sale: movement.useLabel ?? '' });
      }
      return movement.qty > 0
        ? ti('inventory.movement.unsold', { sale: movement.useLabel ?? '' })
        : ti('inventory.movement.sold', { sale: movement.useLabel ?? '' });
  }
}

/**
 * What a movement changed, as the history shows it: the change to usable stock ("−1"), or for one
 * that only touched Rusak, that change ("+1 Rusak").
 */
export function movementChange(movement: MovementRow): string {
  const stock = placeQty(movement, 'stock');
  const rusak = placeQty(movement, 'rusak');
  return stock === 0 && rusak !== 0
    ? ti('inventory.movement.rusakChange', { change: signedQty(rusak) })
    : signedQty(stock);
}

/**
 * One history line: what happened, then the change kept on its line ("Diterima dari PO-1 · +3").
 * A count that matched names no change: "Dicek, cocok: 4" already says it.
 */
export function movementLine(movement: MovementRow): string {
  const title = keepNumbersWhole(movementTitle(movement));
  const change = movementChange(movement);
  return change === signedQty(0) ? title : `${title}\u00A0· ${change}`;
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

/** Why parts in Rusak broke, as a chip or a line says it; "not filled in" for a move before causes were asked. */
export function rusakCauseLabel(cause: RusakCause | null): string {
  if (cause === 'supplier') return ti('inventory.rusak.causeSupplier');
  if (cause === 'store') return ti('inventory.rusak.causeStore');
  return ti('inventory.rusak.causeUnknown');
}
