/**
 * "Beli + pasang sparepart" over the demo, as Otto's owner sets it up and the counter uses it: the
 * type is added to the list, the technician's percentage of the fee is set, and a servisan is taken
 * in with a sparepart picked from Barang at its Jual price.
 * Screenshots go to `artifacts/<project>/install-job/`, each checked against the design guide.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'install-job', name);
const tap = (page: Page, testID: string) =>
  page.getByTestId(testID).filter({ visible: true }).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).first().fill(text);

const LIST = 'repair.options.list.repairTypes';
const PRICE = 'repair.intake.price';

/** The owner adds the type to the list, then goes back to the board. */
async function addType(page: Page): Promise<void> {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-repair');
  await tap(page, 'settings-intake-options');
  await tap(page, 'repair.options.open.repairTypes');
  const add = page.getByTestId(`${LIST}.addInstall`);
  await add.scrollIntoViewIfNeeded();
  await shoot(page, 'options-add');
  await add.click();
  await expect(page.getByTestId(`${LIST}.row.partInstall`)).toBeVisible();
  // Once on the list it is not offered again.
  await expect(add).toHaveCount(0);
  await page.getByTestId(`${LIST}.row.partInstall`).scrollIntoViewIfNeeded();
  await shoot(page, 'options-added');
  await tap(page, `${LIST}.primary`);
  await expect(page.getByTestId('repair.options.open.repairTypes')).toBeVisible();
  const tab = page.getByTestId('shell-tabs.repair').filter({ visible: true }).first();
  for (let step = 0; step < 4 && !(await tab.isVisible()); step += 1) {
    await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  }
  await tab.click();
}

test('a sparepart is sold and fitted, from the list to the signed price', async ({ page }) => {
  await addType(page);
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Ester Mandacan');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.device.brand', 'Samsung');
  await fill(page, 'repair.intake.device.model', 'Galaxy A14');
  await fill(page, 'repair.intake.device.color', 'Hitam');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.condition.complaint', 'Minta pasang LCD');
  // It stands alone: picking it takes the other repair out.
  const types = page.getByTestId('repair.intake.condition.repairTypes');
  await types.getByText('Ganti layar', { exact: true }).click();
  await types.getByText('Beli + pasang sparepart', { exact: true }).click();
  await types.scrollIntoViewIfNeeded();
  await shoot(page, 'intake-type');
  await tap(page, 'repair.intake.condition.restOk');
  await tap(page, 'repair.intake.primary');
  for (let shot = 0; shot < 6; shot += 1) await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.primary')).toHaveText('Lanjut');
  await tap(page, 'repair.intake.primary');

  await expect(page.getByTestId(`${PRICE}.pickPart`)).toBeVisible();
  await shoot(page, 'price-empty');
  await tap(page, 'repair.intake.primary');
  await shoot(page, 'price-missing');
  await tap(page, `${PRICE}.pickPart`);
  await expect(page.getByTestId('repair.intake.pickPart').first()).toBeVisible();
  await expect(page.getByText('LCD Samsung Galaxy A14').first()).toBeVisible();
  await shoot(page, 'pick-part');
  await page.getByText('LCD Samsung Galaxy A14').first().click();
  await expect(page.getByTestId(`${PRICE}.lineName.0`)).toBeVisible();
  await expect(page.getByTestId(`${PRICE}.total`)).not.toHaveText('Rp\u00a00');
  await shoot(page, 'price-picked');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByText('Isi ongkos pasang.')).toBeVisible();
  await shoot(page, 'price-no-fee');
  await fill(page, `${PRICE}.amount.1`, '50000');
  await tap(page, `${PRICE}.edit.0`);
  await fill(page, `${PRICE}.amount.0`, '100000');
  await expect(page.getByTestId(`${PRICE}.listed.0`)).toContainText('Di bawah harga Jual');
  await shoot(page, 'price-below');
  await tap(page, `${PRICE}.listed.0.toDiscount`);
  // The Jual price stands again, with what came off it as a discount: 160.000 - 60.000 + 50.000.
  await expect(page.getByTestId(`${PRICE}.total`)).toHaveText('Rp\u00a0150.000');
  await shoot(page, 'price-discount');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.review.total')).toHaveText('Rp\u00a0150.000');
  await shoot(page, 'review');
  await tap(page, 'repair.intake.primary');
  await page
    .getByText('Beli + pasang sparepart')
    .filter({ visible: true })
    .first()
    .scrollIntoViewIfNeeded();
  await shoot(page, 'ticket');
});

test('an owner sets the percentage of the installation fee', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('shell-tabs.kas').first()).toBeVisible();
  await tap(page, 'ui.avatarButton');
  await tap(page, 'account-menu-team');
  await tap(page, 'team.sections.pay');
  await tap(page, 'pay.list.setCommission');
  await page.getByTestId('pay.storeCommission.installOn').scrollIntoViewIfNeeded();
  await shoot(page, 'commission-off');
  await tap(page, 'pay.storeCommission.installOn');
  await fill(page, 'pay.storeCommission.installPercent', '50');
  await page.getByTestId('pay.storeCommission.installPercent').first().scrollIntoViewIfNeeded();
  await shoot(page, 'commission-on');
  await tap(page, 'pay.storeCommission.primary');
  await expect(page.getByTestId('pay.list')).toBeVisible();
  await shoot(page, 'commission-list');
  await tap(page, 'pay.list.row.u-budi');
  await expect(page.getByTestId('pay.person.setTerms')).toBeVisible();
  await shoot(page, 'commission-person');
});
