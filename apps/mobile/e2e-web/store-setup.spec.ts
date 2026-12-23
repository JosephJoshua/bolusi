/**
 * "Siapkan toko" on an owner's Perlu dicek before the store's first day (`?new=1`): each step opens
 * the page that does it, and back comes back here. Screenshots go to `artifacts/store-setup/`.
 *
 * HONEST CEILING: a browser approximation. The real font scale and the system bars need the device.
 */
import { expect, shoot as check, test } from './qa';

test('an owner sees what the store still lacks, and each step comes back', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner&new=1');
  await expect(page.getByTestId('attention.setup')).toBeVisible();
  // Requests wait too: the first steps show, the rest behind "Lihat semua".
  await expect(page.getByTestId('attention.setup.logo')).toHaveCount(0);
  // Possible losses lead too: the steps stand under them.
  const loss = await page.getByTestId('attention.band.loss').boundingBox();
  const setup = await page.getByTestId('attention.setup').boundingBox();
  expect(setup!.y).toBeGreaterThan(loss!.y);
  await check(page, 'store-setup', 'list');

  for (const [step, screen] of [
    ['limits', 'limits'],
    ['logo', 'printSettings'],
  ] as const) {
    const all = page.getByTestId('attention.setup.seeAll');
    if (await all.isVisible()) await all.click();
    await page.getByTestId(`attention.setup.${step}`).click();
    await expect(page.getByTestId('attention.setup')).toHaveCount(0);
    await check(page, 'store-setup', screen);
    await page.getByRole('button', { name: 'Kembali' }).first().click();
    await expect(page.getByTestId('attention.setup')).toBeVisible();
  }

  // Their place's tab shows it, with the way back in the tabs.
  await page.getByTestId('attention.setup.items').click();
  await expect(page.getByTestId('attention.setup')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Impor dari Olsera' })).toBeVisible();
  await check(page, 'store-setup', 'items');
});

test('a store that has worked for weeks has no setup list', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.locator('[data-testid^="attention.request."]').first()).toBeVisible();
  await expect(page.getByTestId('attention.setup')).toHaveCount(0);
});
