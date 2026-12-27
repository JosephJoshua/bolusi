/**
 * The main owner's "Toko & Gudang" driven through the real phone screen over the in-memory demo
 * (`packages/device/src/models/staff/demo.ts`): the business's stores, a pure Gudang added, a store
 * renamed, a taken name refused, and a change refused without internet. A screenshot per step into
 * `artifacts/add-store/`, each checked against the design guide.
 *
 * HONEST CEILING: a browser approximation of the phone; the server's own checks are its tests.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'add-store', name);

test('the main owner adds a pure Gudang and renames a store', async ({ page }) => {
  await page.goto('/?screen=stores&state=ready');
  await expect(page.getByTestId('stores-store-st-demo-gudang')).toBeVisible();
  await expect(page.getByTestId('stores-store-s-demo')).toContainText('Perangkat ini');
  await shoot(page, 'list');

  await page.getByTestId('stores-add').click();
  await page.getByTestId('stores-save').click();
  await expect(page.getByText('Isi nama toko.')).toBeVisible();
  await page.getByTestId('stores-name.field').fill('toko manokwari');
  await expect(page.getByText('Nama ini sudah digunakan toko lain.')).toBeVisible();
  await page.getByTestId('stores-name.field').fill('Gudang Surabaya');
  await page.getByTestId('stores-kind-warehouse_only').click();
  await shoot(page, 'add');
  await page.getByTestId('stores-save').click();

  await expect(page.getByRole('alert')).toContainText('Gudang Surabaya ditambahkan.');
  const added = page.getByTestId('stores-list').getByText('Gudang Surabaya');
  await expect(added).toBeVisible();
  await expect(page.getByTestId('stores-list').getByText('Gudang', { exact: true })).toBeVisible();
  await shoot(page, 'added');

  await page.getByTestId('stores-store-st-demo-manokwari').click();
  await expect(page.getByTestId('stores-name.field')).toHaveValue('Toko Manokwari');
  await expect(page.getByTestId('stores-kind-store')).toHaveCount(0);
  await page.getByTestId('stores-name.field').fill('Toko Manokwari Sanggeng');
  await shoot(page, 'rename');
  await page.getByTestId('stores-save').click();
  await expect(page.getByRole('alert')).toContainText(
    'Nama toko diubah menjadi Toko Manokwari Sanggeng.',
  );
  await expect(page.getByTestId('stores-store-st-demo-manokwari')).toContainText(
    'Toko Manokwari Sanggeng',
  );
});

test('the main owner closes a store with nothing left, opens it again, and removes one never used', async ({
  page,
}) => {
  await page.goto('/?screen=stores&state=ready');
  // Another store still has work: what is left is listed, and there is nothing to press but look again.
  await page.getByTestId('stores-store-s-demo').click();
  await page.getByTestId('stores-close').click();
  await expect(page.getByTestId('stores-close-steps')).toBeVisible();
  await expect(page.getByTestId('stores-close-confirm')).toHaveCount(0);
  await shoot(page, 'close-left');
  await page.goto('/?screen=stores&state=ready');

  await page.getByTestId('stores-store-st-demo-manokwari').click();
  await shoot(page, 'edit');
  await page.getByTestId('stores-close').click();
  await expect(page.getByTestId('stores-close-ready')).toBeVisible();
  await shoot(page, 'close-ready');
  await page.getByTestId('stores-close-confirm').click();
  await expect(page.getByRole('alert')).toContainText('Toko Manokwari');
  await expect(page.getByTestId('stores-store-st-demo-manokwari')).toContainText('Ditutup');
  await shoot(page, 'closed-list');
  await page.getByTestId('stores-store-st-demo-manokwari').click();
  await shoot(page, 'closed');
  await page.getByTestId('stores-reopen').click();
  await expect(page.getByTestId('stores-store-st-demo-manokwari')).not.toContainText('Ditutup');

  await page.getByTestId('stores-add').click();
  await page.getByTestId('stores-name.field').fill('Toko Biak');
  await page.getByTestId('stores-save').click();
  await page.getByTestId('stores-list').getByText('Toko Biak').click();
  await page.getByTestId('stores-close').click();
  await expect(page.getByTestId('stores-close-confirm')).toBeVisible();
  await shoot(page, 'remove');
  await page.getByTestId('stores-close-confirm').click();
  await expect(page.getByTestId('stores-list').getByText('Toko Biak')).toHaveCount(0);
});

test('without internet nothing changes and the owner is told why', async ({ page }) => {
  await page.goto('/?screen=stores&state=offline');
  await page.getByTestId('stores-add').click();
  await page.getByTestId('stores-name.field').fill('Toko Biak');
  await page.getByTestId('stores-save').click();
  await expect(page.getByTestId('stores-failure')).toContainText('Tidak ada internet');
  await shoot(page, 'offline');
});
