// "Slip gaji" says only what was really paid or held back: nothing about BPJS or PPh 21 for the many
// people the store pays without them, and its lines always add up to what was received.
import { layoutGrid, PAPER_PRESETS, renderHtml } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { writeFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';

import enCatalog from '../src/pay/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/pay/i18n/id.json' with { type: 'json' };
import { registerPayCatalog } from '../src/pay/i18n.js';
import { paySlipDocument } from '../src/pay/pay-slip.js';
import type { PayoutRow } from '../src/pay/queries.js';

const HEADER = { name: 'Bolusi Cell Sorong', lines: ['Jl. Basuki Rahmat 12'], logo: null };

const PAYOUT: PayoutRow = {
  id: 'po-1',
  month: '2026-11',
  salary: 1_500_000,
  commission: 0,
  bpjs: 0,
  bpjsStore: 0,
  pph21: 0,
  bonus: 0,
  deduction: 0,
  paid: 1_500_000,
  account: 'cash',
  note: null,
  createdBy: 'u-yosua',
  createdAt: Date.UTC(2026, 10, 30, 3),
  voidedAt: null,
  voidReason: null,
  drawerSettled: false,
  taxed: true,
};

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerPayCatalog({ id: idCatalog, en: enCatalog });
});

const slipOf = (over: Partial<PayoutRow>) =>
  paySlipDocument(
    {
      payout: { ...PAYOUT, ...over },
      personName: 'Siti Rahayu',
      paidByName: 'Yosua Wenda',
      accountName: 'Laci kas',
    },
    HEADER,
  );

it('someone paid a salary alone gets a slip with that line and what they received', () => {
  const document = slipOf({});
  const text = JSON.stringify(document);
  expect(text).not.toMatch(/BPJS|PPh|kasbon|Komisi/i);
  expect(text).toContain('Siti Rahayu');
  expect(text).toContain('30/11/2026');
  const money = document.blocks.find((block) => block.kind === 'amounts');
  expect(money?.rows).toHaveLength(1);
  expect(money?.totals[0]?.amount).toBe('Rp\u00a01.500.000');
});

it('every part paid or held back is a line, and they add up', () => {
  const parts = { salary: 6_000_000, commission: 350_000, bonus: 200_000 };
  const held = { bpjs: 240_000, pph21: 90_000, deduction: 500_000 };
  const paid = 6_550_000 - 830_000;
  const document = slipOf({ ...parts, ...held, paid, note: 'Dibayar 20 dari 26 hari kerja' });
  const money = document.blocks.find((block) => block.kind === 'amounts');
  const amounts = (money?.rows ?? []).map(
    ({ amount }) => Number(amount.replace(/[^\d]/g, '')) * (/^[-\u2212]/.test(amount) ? -1 : 1),
  );
  expect(amounts).toHaveLength(6);
  expect(amounts.reduce((sum, amount) => sum + amount, 0)).toBe(paid);
  expect(JSON.stringify(document)).toContain('20 dari 26 hari kerja');
  expect(JSON.stringify(layoutGrid(document, PAPER_PRESETS.continuous_half))).toContain(
    'SLIP GAJI',
  );
  if (process.env['SLIP_OUT'] !== undefined) {
    writeFileSync(process.env['SLIP_OUT'], renderHtml(document, PAPER_PRESETS.a4));
  }
});
