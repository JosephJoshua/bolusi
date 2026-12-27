/** Cetak label on the phone: ticked items or one part, on an A4 sheet (e2e over the demo). */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'labels', name);

async function toItems(page: Page, search: string) {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('shell-tabs.items').first().click();
  await page.getByTestId('inventory.list.search.field').first().fill(search);
  return page.getByTestId(/^inventory\.list\.row\.[^.]+$/).filter({ visible: true });
}

test('ticked items print on an A4 sheet, from the first unused sticker', async ({ page }) => {
  const rows = await toItems(page, 'Konektor cas');
  await expect(rows).toHaveCount(3);
  const first = (await rows.nth(0).boundingBox())!;
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await rows.nth(1).click();
  await shoot(page, 'ticked');
  await page.getByTestId('inventory.list.many.labels').click();

  const step = page.getByTestId('inventory.labels').first();
  await expect(step).toBeVisible();
  await shoot(page, 'step');
  await page
    .getByTestId(/^inventory\.labels\.line\..*\.copies\.increase$/)
    .first()
    .click();
  await page.getByTestId('inventory.labels.addPart').first().click();
  await page.getByTestId('inventory.labels.pick.search.field').first().fill('Baterai');
  await page
    .getByTestId(/^inventory\.labels\.pick\.choice\.[^.]+$/)
    .first()
    .click();
  const start = page.getByTestId('inventory.labels.sheet.startAt').first();
  for (let n = 1; n < 7; n += 1) {
    await start.getByTestId('inventory.labels.sheet.startAt.increase').click();
  }
  await start.scrollIntoViewIfNeeded();
  await shoot(page, 'step-sheet');

  const popup = page.waitForEvent('popup');
  await page.getByText('Cetak 4 label', { exact: true }).click();
  const sheet = await (await popup).content();
  expect(sheet.match(/<div class="cell"><\/div>/g)).toHaveLength(6);
  expect(sheet.match(/<use href="#l\d"/g)).toHaveLength(4);
  expect(sheet).toMatch(/Rp \d/);
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Jendela cetak dibuka.',
  );
  await expect(page.getByTestId('inventory.list.many')).toHaveCount(0);
  await shoot(page, 'printed');
});

test("one part's labels print from its page, and leaving goes back to it", async ({ page }) => {
  const rows = await toItems(page, 'Konektor cas');
  await rows.first().click();
  const row = page.getByTestId('inventory.part.labels').first();
  await shoot(page, 'part');
  await row.click();
  await expect(page.getByTestId('inventory.labels').first()).toBeVisible();
  // Finding another part is a step of its own: back returns to the labels, then to the part.
  await page.getByTestId('inventory.labels.addPart').first().click();
  await expect(page.getByTestId('inventory.labels.pick').first()).toBeVisible();
  await page.getByTestId('inventory.labels.pick.back').first().click();
  await expect(page.getByTestId('inventory.labels.addPart').first()).toBeVisible();
  await page.getByTestId('inventory.labels.back').first().click();
  await expect(page.getByTestId('inventory.part.content').first()).toBeVisible();
});

test('a Jasa has nothing to stick a label on, on its page or ticked', async ({ page }) => {
  const rows = await toItems(page, 'Pasang tempered glass');
  await rows.filter({ hasText: 'Pasang tempered glass' }).first().click();
  await expect(page.getByTestId('inventory.part.content').first()).toBeVisible();
  await expect(page.getByTestId('inventory.part.labels')).toHaveCount(0);
  await shoot(page, 'jasa');
});

test('at a Gudang the price is left off until it is asked for', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner&store=warehouse');
  await page.getByTestId('shell-tabs.items').first().click();
  await page
    .getByTestId(/^inventory\.list\.row\.[^.]+$/)
    .filter({ visible: true })
    .first()
    .click();
  await page.getByTestId('inventory.part.labels').first().click();
  await shoot(page, 'gudang');
  const popup = page.waitForEvent('popup');
  await page.getByText('Cetak 1 label', { exact: true }).click();
  const sheet = await (await popup).content();
  expect(sheet).toContain('<use href="#l0"');
  expect(sheet).not.toMatch(/Rp \d/);
});
