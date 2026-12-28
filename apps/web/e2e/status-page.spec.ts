// The customer's status page as built, on a customer's phone over a stubbed server: the lines that
// send them to the store or to their warranty claim. The server's side is tested in apps/server.
import { join } from 'node:path';

import { expect, test } from '@playwright/test';
import { preview, type PreviewServer } from 'vite';

import { shot } from './lane.js';

let site: PreviewServer;

test.use({ viewport: { width: 360, height: 780 } });
test.beforeAll(async () => {
  site = await preview({
    configFile: join(import.meta.dirname, '../vite.config.ts'),
    preview: { port: 0, strictPort: false },
  });
});
test.afterAll(async () => {
  await site.close();
});

const STATUS = {
  store: {
    name: 'Bolusi Cell Sorong',
    address: 'Jl. Basuki Rahmat No. 12',
    phone: '0812-4800-1234',
  },
  ticketNumber: 'K7Q-0042',
  device: 'Samsung Galaxy A14',
  status: 'repaired',
  steps: [
    { step: 'received', at: Date.UTC(2026, 9, 27, 2) },
    { step: 'in_repair', at: Date.UTC(2026, 9, 27, 5) },
    { step: 'repaired', at: Date.UTC(2026, 9, 28, 5) },
  ],
  estimatedReadyAt: null,
  money: { total: 650_000, paid: 100_000 },
  pendingPrices: [],
  repairTypes: [{ item: 'screen', label: null, warrantyDays: 30 }],
  returnedAt: null,
  updatedAt: Date.UTC(2026, 9, 28, 5),
};

for (const [name, body, says] of [
  [
    'pick-price',
    {
      ...STATUS,
      status: 'received',
      steps: STATUS.steps.slice(0, 1),
      money: { total: 0, paid: 0 },
      pendingPrices: [
        ['l1', 'Ganti layar (Original)', 850_000],
        ['l2', 'Ganti layar (KW)', 450_000],
      ].map(([lineId, description, amount]) => ({
        lineId,
        description,
        amount,
        customerAnswers: true,
        choice: 'c1',
      })),
    },
    'Pilih satu harga',
  ],
  ['contact-first', { ...STATUS, contactFirst: true }, 'Mohon hubungi toko sebelum datang.'],
  [
    'claim-here',
    {
      ...STATUS,
      status: 'returned',
      steps: [...STATUS.steps, { step: 'returned', at: Date.UTC(2026, 9, 29, 5) }],
      money: { total: 650_000, paid: 650_000 },
      returnedAt: Date.UTC(2026, 9, 29, 5),
      claimCode: 'P3QWX8ZK2MNA',
    },
    'HP ini sedang di toko untuk klaim garansi.',
  ],
] as const) {
  test(`the status page: ${name}`, async ({ page }) => {
    await page.route('**/v1/public/status/*', (route) => route.fulfill({ json: body }));
    await page.goto(`${site.resolvedUrls!.local[0]!}c/K7M2Q9XA4BRS`);
    await expect(page.getByText(says)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      360,
    );
    await shot(page, `status-${name}`);
  });
}
