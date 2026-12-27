/**
 * A Kas record names the servisan or sale it was for, and opens it: the counter taps a payment in
 * Riwayat and sees its servisan; an owner, who may cancel the payment, opens it from the cancel step.
 * Screenshots go to `artifacts/kas-links/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'kas-links', name);

/** Takes the payment of the servisan that went home unpaid, then opens Kas Riwayat. */
async function payThenHistory(page: Page, state: string): Promise<void> {
  await page.goto(`/?screen=repair&state=${state}`);
  await toServisan(page);
  await tap(page, 'shell-tabs.kas');
  await page
    .getByTestId(/^money\.kas\.owed\.t-9$/)
    .first()
    .click();
  await page.getByRole('radio', { name: 'Tunai' }).first().click();
  await tap(page, 'money.receive.primary');
  await tap(page, 'money.kas.history');
}

const servisanPayment = (page: Page) =>
  page
    .getByTestId(/^money\.history\.entry\./)
    .filter({ hasText: /Tunai/ })
    .first();

test('a payment in Riwayat names its servisan and opens it', async ({ page }) => {
  await payThenHistory(page, 'counter');
  await shoot(page, 'history');
  await servisanPayment(page).click();
  // The counter asks an owner to cancel a payment here, and sees what it was for.
  await expect(page.getByTestId('money.void.bill').first()).toContainText('K7Q-');
  await shoot(page, 'void-step');
  await tap(page, 'money.void.document');
  await expect(page.getByTestId('repair.ticket.device').first()).toBeVisible();
  await shoot(page, 'servisan');
});

test('an owner opens the servisan from the step that cancels its payment', async ({ page }) => {
  await payThenHistory(page, 'owner');
  await servisanPayment(page).click();
  await tap(page, 'money.void.document');
  await expect(page.getByTestId('repair.ticket.device').first()).toBeVisible();
});

test('a kasbon in Riwayat names the person and opens their pay', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('shell-tabs.kas').first()).toBeVisible();
  await page.getByTestId('ui.avatarButton').filter({ visible: true }).first().click();
  await tap(page, 'account-menu-team');
  await tap(page, 'team.sections.pay');
  await tap(page, 'pay.list.giveKasbon');
  await tap(page, 'pay.kasbon.person.u-maria');
  await page.getByTestId('pay.kasbon.amount.field').first().fill('100000');
  await page.getByTestId('pay.kasbon.installment.field').first().fill('25000');
  await page.getByTestId('pay.kasbon.reason.field').first().fill('Biaya sekolah anak');
  await tap(page, 'pay.kasbon.primary');
  await expect(page.getByTestId('pay.list')).toBeVisible();
  const kasTab = page.getByTestId('shell-tabs.kas');
  for (let step = 0; step < 3 && !(await kasTab.isVisible()); step += 1) {
    await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  }
  await kasTab.click();
  await tap(page, 'money.kas.history');
  const kasbon = page
    .getByTestId(/^money\.history\.entry\./)
    .filter({ hasText: 'Kasbon' })
    .first();
  await expect(kasbon).toContainText('Maria');
  await shoot(page, 'kasbon');
  await kasbon.click();
  await expect(page.getByTestId('pay.person.title').filter({ visible: true })).toContainText(
    'Maria',
  );
  await shoot(page, 'kasbon-person');
});

test('a servisan opens its customer, and back returns to the servisan', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page
    .getByTestId(/^repair\.board\.row\./)
    .filter({ visible: true })
    .first()
    .click();
  const name = page.getByTestId('repair.ticket.customer').filter({ visible: true }).first();
  const customer = await name.locator('div').first().innerText();
  await shoot(page, 'servisan-customer');
  await name.click();
  await expect(
    page.getByTestId('sales.customers.page').filter({ visible: true }).first(),
  ).toContainText(customer);
  await shoot(page, 'customer');
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await expect(page.getByTestId('repair.ticket.device').first()).toBeVisible();
});

test('a servisan in someone’s pay opens, and back returns to their pay', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('shell-tabs.kas').first()).toBeVisible();
  await page.getByTestId('ui.avatarButton').filter({ visible: true }).first().click();
  await tap(page, 'account-menu-team');
  await tap(page, 'team.sections.pay');
  await tap(page, 'pay.list.row.u-budi');
  const row = page.getByTestId(/^pay\.person\.servisan\.t-/).first();
  await row.scrollIntoViewIfNeeded();
  await shoot(page, 'pay-servisan');
  await row.click();
  await expect(page.getByTestId('repair.ticket.device').filter({ visible: true })).toBeVisible();
  await shoot(page, 'pay-servisan-opened');
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await expect(page.getByTestId('pay.person.title').filter({ visible: true })).toContainText(
    'Budi',
  );
});
