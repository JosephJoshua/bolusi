/**
 * An owner of several stores opens another one's Perlu dicek and Kas from this phone (a store
 * visit), answers a request there, and comes back. Screenshots go to `artifacts/stores/`.
 *
 * HONEST CEILING: a browser approximation over the demo runtime; the visit's data comes from the
 * same demo, not a server.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'stores', name);

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner&visits=1');
  await expect(page.getByTestId('attention')).toBeVisible();
}

test('an owner opens another store, answers its request in place, and comes back', async ({
  page,
}) => {
  await open(page);
  await expect(page.getByTestId('stores.switch')).toBeVisible();
  await shoot(page, 'phone-home');

  await page.getByTestId('stores.switch').click();
  await expect(page.getByTestId('stores.sheet')).toBeVisible();
  await shoot(page, 'phone-pick');

  await page.getByTestId('stores.store.store-abepura').click();
  await expect(page.getByTestId('stores.sheet')).toHaveCount(0);
  await expect(page.getByTestId('stores.visiting')).toBeVisible();
  // Only the places that hold decisions made from afar.
  await expect(page.getByTestId('shell-tabs.repair')).toHaveCount(0);
  await expect(page.getByTestId('shell-tabs.beranda')).toHaveCount(0);
  await shoot(page, 'phone-visiting');

  // A servisan's request is answered here, naming its servisan, not on the servisan's page.
  await page.locator('[data-testid^="attention.request."]').first().click();
  await expect(page.getByTestId('repair.ticket')).toHaveCount(0);
  // The step says whose store the answer is for.
  await expect(page.getByTestId('stores.visiting')).toBeVisible();
  await shoot(page, 'phone-visiting-answer');
  await page.keyboard.press('Escape');
});

test('Kas of another store shows its checks and where its money sits, no drawer', async ({
  page,
}) => {
  await open(page);
  await page.getByTestId('stores.switch').click();
  await page.getByTestId('stores.store.store-sentani').click();
  await expect(page.getByTestId('stores.visiting')).toBeVisible();
  await page.getByTestId('shell-tabs.kas').first().click();
  await expect(page.getByTestId('money.kas')).toBeVisible();
  await expect(page.getByTestId('money.kas.count')).toHaveCount(0);
  // Where its money sits, in place: the first thing an owner looks for.
  await expect(page.getByTestId('money.kas.positions.drawers')).toBeVisible();
  await shoot(page, 'phone-visiting-kas');

  await page.getByTestId('stores.visiting').getByRole('button').last().click();
  await expect(page.getByTestId('stores.visiting')).toHaveCount(0);
  await expect(page.getByTestId('money.kas.count')).toBeVisible();
  await shoot(page, 'phone-back-home-kas');
});

test('a store that cannot be reached says so in the picker', async ({ page }) => {
  await open(page);
  await page.getByTestId('stores.switch').click();
  await page.getByTestId('stores.store.store-biak').click();
  await expect(page.getByTestId('stores.problem')).toBeVisible();
  await shoot(page, 'phone-offline');
});

test('on a wide tablet the switch and the banner sit with Perlu dicek', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?screen=repair&state=owner&visits=1');
  await expect(page.getByTestId('attention')).toBeVisible();
  await page.getByTestId('stores.switch').click();
  await page.getByTestId('stores.store.store-abepura').click();
  await expect(page.getByTestId('stores.visiting')).toBeVisible();
  await shoot(page, 'tablet-visiting');
});

test("a request's notification from another store opens that store, then the request", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner&visits=1&tap=ap-1@store-sentani');
  await expect(page.getByTestId('stores.visiting')).toContainText('Sentani');
  await expect(page.getByTestId('approvals.step')).toBeVisible();
  await shoot(page, 'phone-push-visit');
});

test("Beranda opens another store's Kas from its card, as a visit there", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner-ai&visits=1');
  // Owners land on Beranda.
  await expect(page.getByTestId('beranda-cards')).toBeVisible();
  // Every store together: no card opens a list.
  await expect(page.getByTestId('beranda-open-payments')).toHaveCount(0);
  await page.getByTestId('beranda-store.01920000-0000-7000-8000-00000000d002').click();
  // Only its Kas opens; its servisan and parts are on its own devices.
  await expect(page.getByTestId('beranda-open-cash')).toBeVisible();
  await expect(page.getByTestId('beranda-open-open')).toHaveCount(0);
  await page.getByTestId('beranda-open-cash').scrollIntoViewIfNeeded();
  await shoot(page, 'phone-beranda-other-store');

  await expect(page.getByTestId('beranda-open-cash')).toContainText('Buka Kas Toko Abepura');
  await page.getByTestId('beranda-open-cash').click();
  await expect(page.getByTestId('stores.visiting')).toBeVisible();
  await expect(page.getByTestId('money.kas')).toBeVisible();
  await expect(page.getByTestId('stores.visiting')).toContainText('Toko Abepura');
  await shoot(page, 'phone-beranda-visit-kas');
});
