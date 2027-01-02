// What a warranty claim still asks for, in the order its parts stand on the screen.
import { initI18n } from '@bolusi/i18n';
import { beforeAll, expect, test } from 'vitest';

import inventoryEn from '../src/inventory/i18n/en.json' with { type: 'json' };
import inventoryId from '../src/inventory/i18n/id.json' with { type: 'json' };
import { registerInventoryCatalog } from '../src/inventory/i18n.js';
import en from '../src/sales/i18n/en.json' with { type: 'json' };
import id from '../src/sales/i18n/id.json' with { type: 'json' };
import { registerSalesCatalog } from '../src/sales/i18n.js';
import { claimAsks, claimHint } from '../src/sales/warranty-claim.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id, en });
  registerInventoryCatalog({ id: inventoryId, en: inventoryEn });
});

test('a claim names only the next part missing: the item, whose fault, what is wrong', () => {
  const empty = { itemId: null, cause: null, reason: '' };
  expect(claimHint(empty)).toBe('Pilih barang yang rusak.');
  expect(claimHint({ ...empty, itemId: 'a' })).toBe('Pilih penyebab rusak dulu.');
  expect(claimHint({ itemId: 'a', cause: 'supplier', reason: ' ' })).toBe('Tulis kerusakannya.');
  expect(claimAsks({ itemId: 'a', cause: 'store', reason: 'Retak' })).toBeNull();
});
