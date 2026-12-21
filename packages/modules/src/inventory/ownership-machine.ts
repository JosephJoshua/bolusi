// Whose goods an item is, as a state machine: the business's own, or one supplier's Titip jual.
// One table says which steps each allows, read by the stock rules (rules.ts `requireOwnership`),
// purchasing's rules (orders and bills take own goods only) and the screens, so bought goods and
// Titip jual never mix. Every rule that decides by whose goods an item is asks `ownershipRefusal`
// with what it knows: the supplier a visit or new terms name, and for a switch whether the business
// holds none of the item, a fact only the server can judge (consignment.ts `businessHolds`).

/** Whose goods an item is. */
export type ItemOwnership = 'own' | 'consigned';

/** The steps an item's ownership decides. */
export type OwnershipStep =
  /** Ordered, billed, priced on receipt, or given an opening cost: bought goods. */
  | 'buy'
  /** Sent back to a supplier on a return, and its replacement or refused parts in. */
  | 'returnToSupplier'
  /** "Terima barang titip jual": the supplier leaves pieces at the store. */
  | 'consignIn'
  /** "Ambil kembali": the supplier collects unsold pieces. */
  | 'takeBack'
  /** A new harga setor. */
  | 'setPayout'
  /** Becomes the other kind, or another supplier's, while the business holds none. */
  | 'switch';

const STEP_FROM: Readonly<Record<OwnershipStep, readonly ItemOwnership[]>> = {
  buy: ['own'],
  returnToSupplier: ['own'],
  consignIn: ['consigned'],
  takeBack: ['consigned'],
  setPayout: ['consigned'],
  switch: ['own', 'consigned'],
};

/** An item's ownership from its record: the supplier it is Titip jual of, or none. */
export function itemOwnership(item: { readonly consignedBy: string | null }): ItemOwnership {
  return item.consignedBy === null ? 'own' : 'consigned';
}

/** Why an item of `ownership` cannot take `step`, in the person's words; null when it can. */
export function ownershipStepRefusal(
  ownership: ItemOwnership,
  step: OwnershipStep,
): 'consignedItem' | 'notConsigned' | null {
  if (STEP_FROM[step].includes(ownership)) return null;
  return ownership === 'consigned' ? 'consignedItem' : 'notConsigned';
}

/** A step with what its judge knows beyond the item. */
export type OwnershipMove =
  | { readonly step: 'buy' | 'returnToSupplier' }
  /** The supplier whose visit it is, when the judge knows the visit (purchasing does). */
  | { readonly step: 'consignIn' | 'takeBack'; readonly supplierId?: string }
  /** The supplier the new terms name; null for the terms of the business's own item (none). */
  | { readonly step: 'setPayout'; readonly supplierId: string | null }
  /** Whose the item becomes (null: the business's own), and whether the business holds none. */
  | { readonly step: 'switch'; readonly to: string | null; readonly holdsNone: boolean };

export type OwnershipRefusal =
  'consignedItem' | 'notConsigned' | 'notConsignedHere' | 'consignmentMismatch' | 'consignmentHeld';

/** Whether naming `to` as the item's supplier (null: none) changes whose goods it is. */
export function changesHands(consignedBy: string | null, to: string | null): boolean {
  return consignedBy !== to;
}

/**
 * Why the item, Titip jual of `consignedBy` or the business's own (null), cannot take `move`; null
 * when it can. The one place that compares suppliers.
 */
export function ownershipRefusal(
  consignedBy: string | null,
  move: OwnershipMove,
): OwnershipRefusal | null {
  switch (move.step) {
    case 'buy':
    case 'returnToSupplier':
      return ownershipStepRefusal(itemOwnership({ consignedBy }), move.step);
    case 'consignIn':
    case 'takeBack':
      // A visit moves only its own supplier's goods.
      if (move.supplierId !== undefined) {
        return consignedBy === move.supplierId ? null : 'notConsignedHere';
      }
      return ownershipStepRefusal(itemOwnership({ consignedBy }), move.step);
    case 'setPayout':
      // Terms name the supplier the item is filed under; the business's own item has none.
      return consignedBy === move.supplierId ? null : 'consignmentMismatch';
    case 'switch':
      // Named again (new terms only): nothing changes hands.
      if (!changesHands(consignedBy, move.to)) return null;
      return move.holdsNone ? null : 'consignmentHeld';
    default: {
      const unhandled: never = move;
      throw new Error(`no ownership rule for ${JSON.stringify(unhandled)}`);
    }
  }
}

/** Whether an item of `ownership` can take `step`. */
export function ownershipAllows(ownership: ItemOwnership, step: OwnershipStep): boolean {
  return ownershipStepRefusal(ownership, step) === null;
}
