import { beforeAll, describe, expect, test } from 'vitest';

import { registerApprovalsCatalog } from '@bolusi/modules/approvals';
import enApprovals from '@bolusi/modules/approvals/i18n/en.json' with { type: 'json' };
import idApprovals from '@bolusi/modules/approvals/i18n/id.json' with { type: 'json' };
import { registerMoneyCatalog } from '@bolusi/modules/money';
import enMoney from '@bolusi/modules/money/i18n/en.json' with { type: 'json' };
import idMoney from '@bolusi/modules/money/i18n/id.json' with { type: 'json' };
import { registerSalesCatalog } from '@bolusi/modules/sales';
import enSales from '@bolusi/modules/sales/i18n/en.json' with { type: 'json' };
import idSales from '@bolusi/modules/sales/i18n/id.json' with { type: 'json' };

import { decisionAboutText } from './about.js';

beforeAll(() => {
  registerApprovalsCatalog({ id: idApprovals, en: enApprovals });
  registerMoneyCatalog({ id: idMoney, en: enMoney });
  registerSalesCatalog({ id: idSales, en: enSales });
});

describe('the approval PIN’s line on what is approved', () => {
  test('a decision of the op’s own module goes by the approval’s name', () => {
    expect(
      decisionAboutText({
        opType: 'sales.sale_recorded',
        permissionId: 'sales.discount',
        amount: 20_000,
      }),
    ).toBe('Menyetujui: Diskon penjualan Rp 20.000');
  });

  test('a sale’s return checked against the refund limit goes by the return, not a refund', () => {
    expect(
      decisionAboutText({
        opType: 'sales.sale_returned',
        permissionId: 'money.refund',
        amount: 35_000,
      }),
    ).toBe('Menyetujui: Barang diretur Rp 35.000');
  });

  test('a bill reduced against the refund limit does not say money goes back', () => {
    expect(
      decisionAboutText({
        opType: 'money.charge_reduced',
        permissionId: 'money.refund',
        amount: 35_000,
      }),
    ).toBe('Menyetujui: Tagihan dikurangi Rp 35.000');
  });
});
