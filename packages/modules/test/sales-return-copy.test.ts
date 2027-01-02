import { initI18n } from '@bolusi/i18n';
import { beforeAll, expect, test } from 'vitest';

import { SYSTEM_ACCOUNT } from '../src/money/constants.js';
import { registerSalesCatalog } from '../src/sales/i18n.js';
import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };
import { returnActionLabel, returnConfirm, type ReturnBackLine } from '../src/sales/sale-return.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id: idCatalog, en: enCatalog });
});

const back = (key: string, amount: number): ReturnBackLine => ({
  key,
  label: key,
  amount,
  now: true,
});

test('a return that goes to their Titipan alone never says money is handed back', () => {
  const deposit = [back(SYSTEM_ACCOUNT.customerDeposits, 50_000)];
  expect(returnActionLabel({ status: 'own', backBy: deposit })).toBe('Retur ke titipan');
  expect(returnConfirm(1, deposit, 0)).toMatchObject({
    title: 'Retur 1 barang ke titipan?',
    confirmLabel: 'Retur ke titipan',
  });
});

test('a return with any cash in it says the money goes back', () => {
  const both = [back(SYSTEM_ACCOUNT.customerDeposits, 50_000), back('cash', 20_000)];
  expect(returnActionLabel({ status: 'own', backBy: both })).toBe('Retur dan kembalikan uang');
  expect(returnConfirm(1, both, 0).confirmLabel).toBe('Retur dan kembalikan uang');
});
