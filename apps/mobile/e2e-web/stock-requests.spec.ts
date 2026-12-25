/**
 * Permintaan barang driven through the real phone screens in a browser, over the in-memory demo
 * (`packages/modules/src/inventory/transfers/demo.ts`): Manokwari has asked this store for parts,
 * this store waits on Jayapura, and Manokwari declined an earlier one. The store asked sends what it
 * has (a Kiriman) or declines with why; the store that asked fills a request from Perlu dipesan and
 * withdraws one still waiting.
 *
 * HONEST CEILING: a browser approximation. The hardware back and a real device font are device QA.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'stock-requests', name);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const toast = (page: Page) => page.getByTestId('toast').filter({ visible: true });

async function openRequests(page: Page): Promise<void> {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.transfers');
  await tap(page, 'inventory.transfers.filter.requests');
  await expect(page.getByTestId('inventory.requests')).toBeVisible();
}

const rowWith = (page: Page, text: string) =>
  page.locator('[data-testid^="inventory.requests.row."]').filter({ hasText: text }).first();

test('the requests read at a glance, the one to send first', async ({ page }) => {
  await openRequests(page);
  // The one to answer is counted on the way there: Barang, Kiriman, Permintaan.
  await expect(
    page.getByTestId('shell-tabs.items').filter({ visible: true }).first(),
  ).toContainText('1');
  await expect(page.getByTestId('items.sections.transfers.count').first()).toHaveText('1');
  await expect(page.getByTestId('inventory.requests.filter.requests.count').first()).toHaveText(
    '1',
  );
  const rows = page.locator('[data-testid^="inventory.requests.row."]');
  await expect(rows.first()).toContainText('Dari Toko Manokwari');
  await expect(rows.first()).toContainText('Perlu dikirim');
  await expect(rowWith(page, 'Ke Toko Jayapura')).toContainText('Menunggu');
  await expect(rowWith(page, 'Ditolak')).toBeVisible();
  await shoot(page, 'phone-01-list');
});

test('a request asked of this store is sent as a Kiriman, short parts and all', async ({
  page,
}) => {
  await openRequests(page);
  await rowWith(page, 'Perlu dikirim').click();
  await expect(page.getByText(/kurang/).first()).toBeVisible();
  await expect(page.getByTestId('inventory.request.summary')).toContainText('Dari Toko Manokwari');
  await shoot(page, 'phone-02-incoming');
  await tap(page, 'inventory.request.send');
  await expect(page.getByTestId('inventory.send.answers')).toContainText(
    // Store time: the request was asked today at the store, as its detail says.
    'Permintaan Toko Manokwari, hari ini',
  );
  // Fewer than asked because this store has no more: the line says so.
  await expect(page.getByTestId('inventory.send')).toContainText(
    'Diminta 2 · Stok di sini hanya 1',
  );
  await expect(page.locator('[data-testid^="inventory.send.line."]').first()).toBeVisible();
  await shoot(page, 'phone-03-send');
  await page.getByText('Kirim', { exact: true }).last().click();
  await expect(toast(page)).toContainText('Barang dikirim.');
  await expect(page.getByTestId('inventory.transfer.stage')).toContainText('Dalam perjalanan');

  // Back from the new Kiriman lands on the requests it came from.
  await tap(page, 'inventory.transfer.back');
  await expect(rowWith(page, 'Dari Toko Manokwari')).toContainText('Sudah dikirim');
  await expect(page.getByTestId('inventory.requests.filter.requests.count')).toHaveCount(0);
  await rowWith(page, 'Dari Toko Manokwari').click();
  await expect(page.getByTestId('inventory.request.send')).toHaveCount(0);
  await tap(page, 'inventory.request.transfer');
  await expect(page.getByTestId('inventory.transfer.stage')).toBeVisible();
});

test('a request asked of this store is declined with its reason', async ({ page }) => {
  await openRequests(page);
  await rowWith(page, 'Perlu dikirim').click();
  await tap(page, 'inventory.request.decline');
  await expect(page.getByText('Tulis alasan dulu.')).toBeVisible();
  await page
    .getByTestId('inventory.declineRequest.reason.field')
    .first()
    .fill('Stok sedang kosong.');
  await page.getByTestId('inventory.declineRequest.primary').last().click();
  await expect(toast(page)).toContainText('Permintaan ditolak.');
  await expect(page.getByTestId('inventory.request.state')).toContainText('Ditolak');
  await expect(page.getByTestId('inventory.request.reason')).toContainText('Stok sedang kosong.');
});

test('a request is filled from Perlu dipesan and sent to another store', async ({ page }) => {
  await openRequests(page);
  await tap(page, 'inventory.requests.new');
  await expect(page.getByText('Pilih toko dulu.')).toBeVisible();
  await tap(page, 'inventory.ask.store.store-jayapura');
  await expect(page.getByText('Tambah barang dulu.')).toBeVisible();
  await tap(page, 'inventory.ask.fillLow');
  await expect(toast(page)).toContainText('barang ditambahkan');
  // A part a waiting servisan named comes first, saying which servisan waits.
  await expect(page.locator('[data-testid^="inventory.ask.line."]').first()).toContainText(
    /Ditunggu\sK7Q-\u2060?0010/,
  );
  await shoot(page, 'phone-04-ask');
  await page.getByText('Kirim permintaan', { exact: true }).last().click();
  await expect(toast(page)).toContainText('Permintaan dikirim.');
  await expect(page.getByTestId('inventory.request.state')).toContainText('Menunggu');
});

test('a waiting request is withdrawn after a confirm', async ({ page }) => {
  await openRequests(page);
  await rowWith(page, 'Ke Toko Jayapura').click();
  await tap(page, 'inventory.request.withdraw');
  await expect(page.getByText('Batalkan permintaan ini?')).toBeVisible();
  await page.getByTestId('inventory.request.withdrawConfirm.confirm').first().click();
  await expect(toast(page)).toContainText('Permintaan dibatalkan.');
  await expect(page.getByTestId('inventory.request.state')).toContainText('Dibatalkan');
  await expect(page.getByTestId('inventory.request.withdraw')).toHaveCount(0);
});

test('a part shows what the other stores hold, and Minta asks one of them for it', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.stock');
  const row = page.locator('[data-testid^="inventory.list.row."]').first();
  const itemId = ((await row.getAttribute('data-testid')) ?? '').replace('inventory.list.row.', '');
  await row.click();
  const section = page.getByTestId('inventory.part.elsewhere').first();
  await section.scrollIntoViewIfNeeded();
  await expect(
    section.locator('[data-testid^="inventory.part.elsewhere.store."]').first(),
  ).toContainText(/\d/);
  await shoot(page, 'phone-06-elsewhere');
  await section.locator('[data-testid^="inventory.part.elsewhere.ask."]').first().click();
  // Minta barang opens filled: that store picked, the part on it.
  await expect(page.getByTestId('inventory.ask').first()).toBeVisible();
  await expect(page.locator(`[data-testid^="inventory.ask.line.${itemId}"]`).first()).toBeVisible();
  await shoot(page, 'phone-07-ask-from-part');
  await page.getByText('Kirim permintaan', { exact: true }).last().click();
  await expect(toast(page)).toContainText('Permintaan dikirim.');
});
