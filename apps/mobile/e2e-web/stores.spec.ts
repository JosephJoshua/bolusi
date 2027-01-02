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
// Every place of a visit says so; the hidden ones stay mounted behind the one in front.
const visiting = (page: Page) => page.locator('[data-testid="stores.visiting"]:visible');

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
  await expect(visiting(page)).toBeVisible();
  // Every place of that store, but not the owner's own Beranda.
  await expect(page.getByTestId('shell-tabs.repair').first()).toBeVisible();
  await expect(page.getByTestId('shell-tabs.beranda')).toHaveCount(0);
  await shoot(page, 'phone-visiting');

  // A servisan's request is answered here, naming its servisan, not on the servisan's page.
  await page.locator('[data-testid^="attention.request."]').first().click();
  await expect(page.getByTestId('repair.ticket')).toHaveCount(0);
  // The step says whose store the answer is for.
  await expect(visiting(page)).toBeVisible();
  await shoot(page, 'phone-visiting-answer');
  await page.keyboard.press('Escape');
});

test('Perlu dicek of another store opens its owner decisions; the rest stays with its devices', async ({
  page,
}) => {
  await open(page);
  await page.getByTestId('stores.switch').click();
  await page.getByTestId('stores.store.store-sentani').click();
  await expect(visiting(page)).toBeVisible();
  // Work needing hands at the store is gathered under one title, after what the owner decides.
  const atStore = page.getByTestId('attention.atStore');
  await atStore.scrollIntoViewIfNeeded();
  await expect(atStore).toContainText('Diselesaikan di perangkat toko');
  await expect(atStore.getByTestId('attention.list.kasDifference')).toHaveCount(0);
  await shoot(page, 'phone-visiting-lists');
  // A Selisih kas is the owner's to settle: it opens Kas there. Larger losses stand before it.
  await page.getByTestId('attention.band.loss.seeAll').click();
  await page.getByTestId('attention.list.kasDifference').click();
  await expect(page.getByTestId('money.kas.differences')).toBeVisible();
  await expect(page.getByTestId('money.kas.history')).toBeVisible();
  await shoot(page, 'phone-visiting-kas-differences');
  // Settled from the visit, as on the store's own Kas.
  await page.locator('[data-testid^="money.kas.difference."]').first().click();
  await expect(page.getByTestId('money.settle')).toBeVisible();
  await shoot(page, 'phone-visiting-settle');
});

test('Kas of another store shows its checks and where its money sits, no drawer', async ({
  page,
}) => {
  await open(page);
  await page.getByTestId('stores.switch').click();
  await page.getByTestId('stores.store.store-sentani').click();
  await expect(visiting(page)).toBeVisible();
  await page.getByTestId('shell-tabs.kas').first().click();
  await expect(page.getByTestId('money.kas')).toBeVisible();
  await expect(page.getByTestId('money.kas.count')).toHaveCount(0);
  // Where its money sits, in place: the first thing an owner looks for.
  await expect(page.getByTestId('money.kas.positions.drawers')).toBeVisible();
  await shoot(page, 'phone-visiting-kas');

  await visiting(page).getByRole('button').last().click();
  await expect(visiting(page)).toHaveCount(0);
  await expect(page.getByTestId('money.kas.count')).toBeVisible();
  await shoot(page, 'phone-back-home-kas');
});

test('an owner reads every place of another store, and does its work only on its own devices', async ({
  page,
}) => {
  await open(page);
  await page.getByTestId('stores.switch').click();
  await page.getByTestId('stores.store.store-abepura').click();
  await expect(visiting(page)).toBeVisible();

  // Servisan: its board to read, no intake.
  await page.getByTestId('shell-tabs.repair').first().click();
  await expect(page.locator('[data-testid^="repair.board.row."]').first()).toBeVisible();
  await expect(page.getByTestId('repair.board.newIntake')).toHaveCount(0);
  await expect(visiting(page)).toBeVisible();
  await shoot(page, 'phone-visiting-repair');
  await page.locator('[data-testid^="repair.board.row."]').first().click();
  await expect(page.getByTestId('repair.ticket').first()).toBeVisible();
  // The one step taken from here is the answer to its request, so that leads.
  await expect(page.getByTestId('repair.ticket.action.answer')).toBeVisible();
  // Its record to read: what changes it is done at that store.
  await expect(page.getByTestId('repair.ticket.action.handover')).toHaveCount(0);
  await expect(page.getByTestId('repair.ticket.action.changePrice')).toHaveCount(0);
  await expect(page.getByTestId('repair.ticket.action.cancel')).toHaveCount(0);
  await shoot(page, 'phone-visiting-ticket');
  await page.getByLabel('Kembali').first().click();

  // Barang: its stock to read, nothing to add.
  await page.getByTestId('shell-tabs.items').first().click();
  await page.getByTestId('items.sections.stock').first().click();
  await expect(page.locator('[data-testid^="inventory.list.row."]').first()).toBeVisible();
  await expect(page.getByTestId('inventory.list.add')).toHaveCount(0);
  await expect(visiting(page)).toBeVisible();
  await shoot(page, 'phone-visiting-items');

  // Jual: its sales and customers, no cart.
  await page.getByTestId('shell-tabs.sell').first().click();
  await expect(page.getByTestId('sell.sections.sale')).toHaveCount(0);
  await expect(page.getByTestId('sell.sections.history').filter({ visible: true })).toHaveCount(1);
  await expect(visiting(page)).toBeVisible();
  await shoot(page, 'phone-visiting-sales');

  // Back home, the counter's work is there again.
  await visiting(page).getByRole('button').last().click();
  await expect(visiting(page)).toHaveCount(0);
  await page.getByTestId('shell-tabs.sell').first().click();
  await expect(page.getByTestId('sell.sections.sale').first()).toBeVisible();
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
  await expect(visiting(page)).toBeVisible();
  await shoot(page, 'tablet-visiting');
});

test("a request's notification from another store opens that store, then the request", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner&visits=1&tap=ap-1@store-sentani');
  await expect(visiting(page)).toContainText('Sentani');
  await expect(page.getByTestId('approvals.step')).toBeVisible();
  await shoot(page, 'phone-push-visit');
});

test("Beranda opens another store's Kas from its card, as a visit there", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner-ai&visits=1');
  // Owners land on Beranda, on Perlu dicek; the cards are under Ringkasan.
  await page.getByTestId('beranda-sections.summary').first().click();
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
  await expect(visiting(page)).toBeVisible();
  await expect(page.getByTestId('money.kas')).toBeVisible();
  await expect(visiting(page)).toContainText('Toko Abepura');
  await shoot(page, 'phone-beranda-visit-kas');
});
