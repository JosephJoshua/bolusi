// What is said of a customer's bon: the room left at the counter, the whole standing to an approver.
import { initI18n } from '@bolusi/i18n';
import { beforeAll, expect, test } from 'vitest';

import { bonStandingLine, bonTermsLine } from '../src/sales/bon-copy.js';
import { registerSalesCatalog } from '../src/sales/i18n.js';
import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id: idCatalog, en: enCatalog });
});

const said = (line: string): string => line.replace(/\s/g, ' ');

test('the counter reads how much more may go on bon', () => {
  expect(said(bonTermsLine({ limit: 2_000_000, room: 1_500_000 }))).toBe(
    'Masih bisa bon Rp 1.500.000',
  );
  expect(said(bonTermsLine({ limit: 2_000_000, room: 0 }))).toBe('Masih bisa bon Rp 0');
});

test('whoever approves more bon reads what is owed already', () => {
  const line = said(bonStandingLine({ limit: 2_000_000, owed: 500_000 }));
  expect(line).toContain('Batas bon Rp 2.000.000');
  expect(line).toContain('Belum lunas Rp 500.000');
  expect(line).toContain('Masih bisa bon Rp 1.500.000');
  expect(said(bonStandingLine({ limit: 2_000_000, owed: 0 }))).toBe('Batas bon Rp 2.000.000');
});
