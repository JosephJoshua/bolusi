/**
 * Belanja driven through the real phone screens in a browser, over the in-memory demo
 * (`packages/modules/src/purchasing/demo.tsx`): an owner orders parts from a supplier and receives
 * them in the Barang tab, and a technician is offered only the stock. A screenshot per flow into `artifacts/purchasing/`.
 *
 * HONEST CEILING: a browser approximation. WhatsApp, the share sheet and the camera scan are device QA.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'purchasing', name);

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

async function openItems(page: Page, role: 'owner' | 'technician'): Promise<void> {
  await page.goto(`/?screen=repair&state=${role}`);
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
}

/** Belanja: the second section of the Barang tab. */
async function openBuying(page: Page): Promise<void> {
  await openItems(page, 'owner');
  await tap(page, 'items.sections.orders');
}

/** The order row whose text holds `text`. */
const rowWith = (page: Page, text: string) =>
  page.locator('[data-testid^="purchasing.orders.row."]').filter({ hasText: text }).first();

test('an owner orders a part from a supplier and places it', async ({ page }) => {
  await openBuying(page);
  await expect(rowWith(page, 'Diterima sebagian')).toBeVisible();

  await tap(page, 'purchasing.orders.new');
  // Nothing to save until there is a supplier and a part.
  await expect(page.getByText('Pilih supplier dan barang terlebih dahulu.')).toBeVisible();
  await tap(page, 'purchasing.form.supplier.open');
  await tap(page, 'purchasing.supplierPick.sup-2');
  await tap(page, 'purchasing.form.addPart');
  await page.locator('[data-testid^="purchasing.pick.choice."]').first().click();
  await expect(page.locator('[data-testid^="purchasing.form.line."]').first()).toBeVisible();
  await shoot(page, '01-form');
  await page.getByText('Pesan', { exact: true }).last().click();

  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Pesanan dipesan.',
  );
  await expect(page.getByTestId('purchasing.order.stage')).toContainText('Dipesan');
  await expect(page.getByTestId('purchasing.order.send')).toBeVisible();
  await shoot(page, '02-placed');
});

test('receiving what came moves the order on and says the stock grew', async ({ page }) => {
  await openBuying(page);
  await rowWith(page, 'Diterima sebagian').click();
  await tap(page, 'purchasing.order.receive');
  // It starts at what is still to come, so a full delivery is one tap.
  await expect(page.getByText('Dipesan 4, sudah datang 1')).toBeVisible();
  await shoot(page, '03-receive');
  await page.getByText('Simpan', { exact: true }).last().click();

  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'stok bertambah.',
  );
  await expect(page.getByTestId('purchasing.order.stage')).toContainText('Diterima');
  await expect(page.getByTestId('purchasing.order.receive')).toHaveCount(0);
  await shoot(page, '04-received');
});

test('a technician sees the stock in Barang but is not offered Belanja', async ({ page }) => {
  await openItems(page, 'technician');
  await expect(page.getByTestId('inventory.list')).toBeVisible();
  await expect(page.getByTestId('items.sections')).toHaveCount(0);
});

test('a second tap on Pesan does not open Terima barang where Pesan was', async ({ page }) => {
  await openBuying(page);
  await rowWith(page, 'Draf').click();
  await tap(page, 'purchasing.order.place');
  const receive = page.getByTestId('purchasing.order.receive').first();
  await expect(receive).toBeVisible();
  // The double tap's second press lands where Pesan was, now Terima barang: nothing opens.
  await receive.click();
  await expect(page.getByTestId('purchasing.receive')).toHaveCount(0);
  // A deliberate press a moment later opens it.
  await page.waitForTimeout(700);
  await receive.click();
  await expect(page.getByTestId('purchasing.receive').first()).toBeVisible();
});

test('a photo of the nota fills what came and marks what to check', async ({ page }) => {
  await openBuying(page);
  await rowWith(page, 'Diterima sebagian').click();
  await tap(page, 'purchasing.order.receive');
  await tap(page, 'purchasing.receive.nota.take');

  // The demo reads the nota at once: each part still to come, one smudged, and a line on no part.
  await expect(page.getByTestId('purchasing.receive.nota.status').first()).toHaveText(
    'Terisi dari nota. Periksa baris yang bertanda.',
  );
  await expect(page.getByText('Cek lagi').first()).toBeVisible();
  await expect(page.getByTestId('purchasing.receive.nota.extra').first()).toContainText(
    'tempered glass 9d',
  );
  await expect(page.getByText(/^Di nota: /).first()).toBeVisible();
  await shoot(page, '05-nota-filled');
  await page.getByTestId('purchasing.receive.nota.extra').first().scrollIntoViewIfNeeded();
  await shoot(page, '06-nota-extra');

  // The supplier's own code matched no part: the person puts it on the part the nota seemed to miss.
  const pick = page.locator('[data-testid$=".nota.pick.0"]').first();
  await expect(pick).toContainText('kd-7781 ori');
  await pick.scrollIntoViewIfNeeded();
  await shoot(page, '07-nota-pick');
  await pick.click();
  await expect(page.getByText('Di nota: kd-7781 ori').first()).toBeVisible();
  await expect(page.locator('[data-testid$=".nota.pick.0"]')).toHaveCount(0);
  await page.getByText('Di nota: kd-7781 ori').first().scrollIntoViewIfNeeded();
  await shoot(page, '08-nota-picked');

  await page.getByText('Simpan', { exact: true }).last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'stok bertambah.',
  );
  await expect(page.getByTestId('purchasing.order.stage')).toContainText('Diterima');
});
