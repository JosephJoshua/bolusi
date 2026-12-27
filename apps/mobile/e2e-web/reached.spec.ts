/**
 * Notifications of work that reached someone: a tap opens the Kiriman, the phones other stores sent,
 * or the servisan, also from inside another record. Screenshots go to `artifacts/<project>/reached/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'reached', name);
const seen = (page: Page, testID: string) => page.getByTestId(testID).filter({ visible: true });
const told = (page: Page, detail: object) =>
  page.evaluate(
    (what) => window.dispatchEvent(new CustomEvent('demo-tap', { detail: what })),
    detail,
  );

test('a tap opens what reached the person', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(seen(page, 'shell-tabs.items').first()).toBeVisible();
  await told(page, {
    category: 'work',
    route: 'transfers',
    params: { transferId: 'tr-incoming' },
  });
  await expect(seen(page, 'inventory.transfer').first()).toBeVisible();
  await shoot(page, 'transfer');
  await told(page, { category: 'work', route: 'servisan', params: { ticketId: 't-8' } });
  await expect(seen(page, 'repair.ticket').first()).toBeVisible();
  // From that servisan, the phones of another store are on the list.
  await told(page, { category: 'work', route: 'phones', params: { storeId: 'home' } });
  await expect(seen(page, 'repair.ticket')).toHaveCount(0);
  await expect(seen(page, 'repair.board').first()).toBeVisible();
  await shoot(page, 'phones');
});

test('it has one line in Settings', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await seen(page, 'ui.avatarButton').first().click();
  await seen(page, 'shell-open-settings').first().click();
  await seen(page, 'settings-notifications').first().click();
  await expect(seen(page, 'settings-notifications-work').first()).toContainText(
    'Pekerjaan untuk Anda',
  );
  await seen(page, 'settings-notifications-work').first().scrollIntoViewIfNeeded();
  await shoot(page, 'settings');
});
