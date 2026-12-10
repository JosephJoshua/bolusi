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
