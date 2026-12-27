/**
 * Perangkat: the store's devices, each other store's under its name, and taking this phone to
 * another store. Screenshots go to `artifacts/<project>/devices/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'devices', name);
const at = (page: Page, testID: string) =>
  page.getByTestId(testID).filter({ visible: true }).first();

test('devices of every store are blocked from one list', async ({ page }) => {
  await page.goto('/?screen=devices&state=ready');
  await at(page, 'devices-block-d-abe-pc').scrollIntoViewIfNeeded();
  await expect(at(page, 'devices-store-s-2')).toHaveText('Toko Abepura');
  await shoot(page, 'other-stores');
  await at(page, 'devices-block-d-abe-pc').click();
  await expect(at(page, 'devices-confirm')).toContainText('Komputer Kasir (Toko Abepura)');
  await shoot(page, 'block-elsewhere');
});

test('this phone moves only once its work is sent', async ({ page }) => {
  await page.goto('/?screen=devices&state=ready');
  await at(page, 'devices-move').click();
  await shoot(page, 'move');
  await at(page, 'devices-move-confirm.confirm').click();
  await expect(at(page, 'devices-notice')).toContainText('belum terkirim');
  await shoot(page, 'move-unsent');
});
