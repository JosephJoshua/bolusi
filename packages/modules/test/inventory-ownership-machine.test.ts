// Whose goods an item is decides which steps it takes, for the rules and the screens alike.
import { describe, expect, test } from 'vitest';

import {
  itemOwnership,
  ownershipAllows,
  ownershipRefusal,
  ownershipStepRefusal,
  type ItemOwnership,
  type OwnershipStep,
} from '../src/inventory/ownership-machine.js';
import { STOCK_OWNERSHIP } from '../src/inventory/constants.js';

const STAGES: readonly ItemOwnership[] = ['own', 'consigned'];
const STEPS: readonly OwnershipStep[] = [
  'buy',
  'returnToSupplier',
  'consignIn',
  'takeBack',
  'setPayout',
  'switch',
];

describe('the item ownership machine', () => {
  test('reads ownership from the Titip jual supplier', () => {
    expect(itemOwnership({ consignedBy: null })).toBe('own');
    expect(itemOwnership({ consignedBy: 'sup-1' })).toBe('consigned');
  });

  test('own goods are bought and returned; Titip jual is left, taken back and priced', () => {
    const allowed = STAGES.flatMap((stage) =>
      STEPS.filter((step) => ownershipAllows(stage, step)).map((step) => `${stage}:${step}`),
    );
    expect(allowed).toEqual([
      'own:buy',
      'own:returnToSupplier',
      'own:switch',
      'consigned:consignIn',
      'consigned:takeBack',
      'consigned:setPayout',
      'consigned:switch',
    ]);
  });

  test('a refusal names the kind the item is', () => {
    expect(ownershipStepRefusal('consigned', 'buy')).toBe('consignedItem');
    expect(ownershipStepRefusal('own', 'takeBack')).toBe('notConsigned');
  });

  test('a visit moves only its own supplier’s goods', () => {
    expect(ownershipRefusal('sup-1', { step: 'consignIn', supplierId: 'sup-1' })).toBeNull();
    expect(ownershipRefusal('sup-1', { step: 'takeBack', supplierId: 'sup-2' })).toBe(
      'notConsignedHere',
    );
    expect(ownershipRefusal(null, { step: 'consignIn', supplierId: 'sup-1' })).toBe(
      'notConsignedHere',
    );
    // A stock movement that does not know the visit still knows the kind.
    expect(ownershipRefusal(null, { step: 'takeBack' })).toBe('notConsigned');
    expect(ownershipRefusal('sup-1', { step: 'buy' })).toBe('consignedItem');
  });

  test('a payout names the supplier the item is filed under', () => {
    expect(ownershipRefusal('sup-1', { step: 'setPayout', supplierId: 'sup-1' })).toBeNull();
    expect(ownershipRefusal('sup-1', { step: 'setPayout', supplierId: 'sup-2' })).toBe(
      'consignmentMismatch',
    );
    expect(ownershipRefusal(null, { step: 'setPayout', supplierId: 'sup-1' })).toBe(
      'consignmentMismatch',
    );
  });

  test('an item changes hands only while the business holds none', () => {
    const held = { holdsNone: false } as const;
    const empty = { holdsNone: true } as const;
    expect(ownershipRefusal(null, { step: 'switch', to: 'sup-1', ...held })).toBe(
      'consignmentHeld',
    );
    expect(ownershipRefusal('sup-1', { step: 'switch', to: null, ...held })).toBe(
      'consignmentHeld',
    );
    expect(ownershipRefusal('sup-1', { step: 'switch', to: 'sup-2', ...held })).toBe(
      'consignmentHeld',
    );
    expect(ownershipRefusal('sup-1', { step: 'switch', to: 'sup-2', ...empty })).toBeNull();
    // Named again with new terms: nothing changes hands, so pieces may be here.
    expect(ownershipRefusal('sup-1', { step: 'switch', to: 'sup-1', ...held })).toBeNull();
  });

  test('every source and sink that moves goods across the business names a step', () => {
    expect(STOCK_OWNERSHIP.purchase_receipt).toBe('buy');
    expect(STOCK_OWNERSHIP.consignment_receipt).toBe('consignIn');
    expect(STOCK_OWNERSHIP.consignment_return).toBe('takeBack');
    expect(STOCK_OWNERSHIP.supplier_return).toBe('returnToSupplier');
    expect(STOCK_OWNERSHIP.sale).toBeNull();
  });
});
