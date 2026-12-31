// The page behind a store's counter sign as built, on a customer's phone over a stubbed server: a
// customer who got no slip tells the owner in three short steps. The server's side is tested in
// apps/server.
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

test('a customer without a slip reports the servisan', async ({ page }) => {
  await page.route('**/v1/public/report/*', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: { store: { name: 'Bolusi Cell Sorong', address: 'Jl. Basuki Rahmat No. 12' } },
        })
      : route.fulfill({ json: { ok: true } }),
  );
  await page.goto(`${site.resolvedUrls!.local[0]!}lapor/K7M2Q9XA4BRS`);
  const next = page.locator('[data-testid$="-next"]');
  await page.getByTestId('report-device').fill('Samsung Galaxy A14');
  await shot(page, 'report-repair');
  await page.getByRole('checkbox').first().click();
  await next.click();
  await page.getByText('Kemarin').click();
  await page.getByTestId('report-paid').fill('450000');
  await shot(page, 'report-paid');
  await next.click();
  await page.getByTestId('report-phone').fill('081244332211');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await shot(page, 'report-who');
  await next.click();
  await expect(page.getByTestId('report-sent')).toBeVisible();
  await shot(page, 'report-sent');
});
