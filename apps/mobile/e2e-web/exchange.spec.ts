/**
 * "Tukar barang" on the phone: a Kasir swaps a sold piece for a dearer one and takes only the
 * difference, is stopped at a cheaper one, and an owner gives back what a cheaper one leaves.
 * Screenshots go to `artifacts/exchange/`.
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).first().fill(text);
const shoot = (page: Page, name: string) => check(page, 'exchange', name);

async function add(page: Page, search: string): Promise<void> {
  await fill(page, 'sales.sell.search', search);
  const row = page.getByTestId(/^sales\.sell\.row\.[^.]+$/).first();
  await expect(row).toContainText(new RegExp(search.split(' ')[0]!, 'i'));
  await row.click();
}

/** Sells one `search` for cash, then opens "Tukar barang" on that sale. */
async function sellThenSwap(page: Page, state: 'counter' | 'owner', search: string): Promise<void> {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(`/?screen=repair&state=${state}`);
  await tap(page, 'shell-tabs.sell');
  await add(page, search);
  await tap(page, 'sales.sell.cart.pay');
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await tap(page, 'sales.sell.checkout.primary');
  const changeCheck = page.getByTestId('sales.sell.checkout.changeCheck.confirm');
  if (await changeCheck.isVisible().catch(() => false)) await changeCheck.click();
  await tap(page, 'sales.sell.done.primary');
  await tap(page, 'sell.sections.history');
  await page
    .getByTestId(/^sales\.history\.row\.[^.]+$/)
    .first()
    .click();
  await shoot(page, `sale-${state}`);
  await tap(page, 'sales.history.sale.more.open');
  await tap(page, 'sales.history.sale.more.exchange');
}

async function pickPiece(page: Page): Promise<void> {
  const next = page.getByTestId('sales.history.sale.exchange.primary').first();
  await expect(next).toBeDisabled();
  await page
    .getByTestId(/^sales\.history\.sale\.exchange\.line\.[^.]+\.qty\.increase$/)
    .first()
    .click();
  await fill(page, 'sales.history.sale.exchange.reason', 'Salah tipe HP');
  await expect(page.getByTestId('sales.history.sale.exchange.amount').first()).not.toHaveText(
    'Rp 0',
  );
}

test('a Kasir swaps a sold piece for a dearer one and takes only the difference', async ({
  page,
}) => {
  await sellThenSwap(page, 'counter', 'charger robot');
  await pickPiece(page);
  await shoot(page, 'form');
  await tap(page, 'sales.history.sale.exchange.primary');

  // Jual opens for what replaces it, and says so while the cart is empty.
  await expect(page.getByTestId('sales.sell.exchange').first()).toContainText('Tukar dari');
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText(
    'Pilih barang pengganti',
  );
  await shoot(page, 'pick');
  await add(page, 'tempered a14');
  // The bar asks for the difference, never the full price.
  await expect(page.getByTestId('sales.sell.cart.total').first()).toHaveText('Rp\u00a030.000');
  await shoot(page, 'picked');
  await tap(page, 'sales.sell.cart.pay');
  await expect(page.getByTestId('sales.sell.checkout.exchangePays').first()).toContainText('Rp');
  await expect(page.getByTestId('sales.sell.checkout.quoteOpen')).toHaveCount(0);
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await shoot(page, 'checkout');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.done.exchange').first()).toContainText(
    'Nilai barang lama',
  );
  await page.waitForTimeout(800);
  await shoot(page, 'done');
  await tap(page, 'sales.sell.done.primary');
  await expect(page.getByTestId('sales.sell.exchange')).toHaveCount(0);

  // The new sale names the one its goods replaced, and each opens the other.
  await tap(page, 'sell.sections.history');
  await tap(page, 'sales.history.sale.back');
  await page
    .getByTestId(/^sales\.history\.row\.[^.]+$/)
    .filter({ hasText: /Tempered/ })
    .first()
    .click();
  await expect(page.getByTestId('sales.history.sale.exchangedFrom').first()).toContainText('J-');
  await shoot(page, 'new-sale');
  await tap(page, 'sales.history.sale.exchangedFromOpen');
  await expect(page.getByTestId('sales.history.sale.returns').first()).toContainText('Ditukar');
  await expect(page.getByTestId('sales.history.sale.returns').first()).toContainText(
    'Salah tipe HP',
  );
  await expect(page.getByTestId('sales.history.sale.returnOpen')).toHaveCount(0);
  await page.getByTestId('sales.history.sale.returns').first().scrollIntoViewIfNeeded();
  await shoot(page, 'old-sale');
  await tap(page, 'sales.history.sale.exchangeTo');
  await expect(page.getByTestId('sales.history.sale.exchangedFrom').first()).toBeVisible();
  await tap(page, 'sales.history.sale.back');
  await expect(
    page.getByTestId(/^sales\.history\.row\.[^.]+$/).filter({ hasText: 'Ditukar' }),
  ).toHaveCount(1);
  await shoot(page, 'list');
});

test('a Kasir cannot save a cheaper swap, and may drop it', async ({ page }) => {
  await sellThenSwap(page, 'counter', 'tempered a14');
  await pickPiece(page);
  await tap(page, 'sales.history.sale.exchange.primary');
  await add(page, 'charger robot');
  await tap(page, 'sales.sell.cart.pay');
  await expect(page.getByTestId('sales.sell.checkout.primary').first()).toBeDisabled();
  await expect(page.getByText(/lebih\smurah\sRp/).first()).toBeVisible();
  await shoot(page, 'cheaper-counter');
  await page
    .getByTestId('sales.sell.checkout.exchange')
    .first()
    .getByText('Batalkan tukar', { exact: true })
    .click();
  await sheetUp(page, 'sales.sell.checkout.exchangeDrop');
  await shoot(page, 'drop');
  await tap(page, 'sales.sell.checkout.exchangeDrop.confirm');
  await expect(page.getByTestId('sales.sell.checkout.exchange')).toHaveCount(0);
  await expect(page.getByTestId('sales.sell.checkout.exchangePays')).toHaveCount(0);
});

test('an owner swaps for a cheaper piece and gives the rest back in cash', async ({ page }) => {
  await sellThenSwap(page, 'owner', 'tempered a14');
  await pickPiece(page);
  await tap(page, 'sales.history.sale.exchange.primary');
  await add(page, 'charger robot');
  await tap(page, 'sales.sell.cart.pay');
  await expect(page.getByText(/Kembalikan Rp/).first()).toBeVisible();
  await shoot(page, 'cheaper-owner');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.done.change').first()).toContainText(
    'Kembalikan ke pelanggan',
  );
  await page.waitForTimeout(800);
  await shoot(page, 'done-cheaper');
});

/** Sells the demo's "Paket HP baru" for cash, then opens "Tukar barang" on that sale. */
async function sellPaketThenSwap(page: Page): Promise<void> {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sales.sell.ways');
  await tap(page, 'sales.sell.paketsOpen');
  await tap(page, 'sales.sell.pakets.paket-hp-baru');
  await tap(page, 'sales.sell.cart.pay');
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await tap(page, 'sales.sell.checkout.primary');
  const changeCheck = page.getByTestId('sales.sell.checkout.changeCheck.confirm');
  if (await changeCheck.isVisible().catch(() => false)) await changeCheck.click();
  await tap(page, 'sales.sell.done.primary');
  await tap(page, 'sell.sections.history');
  await page
    .getByTestId(/^sales\.history\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.history.sale.more.open');
  await tap(page, 'sales.history.sale.more.exchange');
}

test('a paket piece swapped for another colour keeps the paket’s saving', async ({ page }) => {
  await sellPaketThenSwap(page);
  await page
    .getByTestId(/^sales\.history\.sale\.exchange\.line\.[^.]+$/)
    .filter({ hasText: 'Softcase' })
    .first()
    .getByTestId(/\.qty\.increase$/)
    .click();
  await fill(page, 'sales.history.sale.exchange.reason', 'Ganti warna');
  const note = page.getByTestId('sales.history.sale.exchange.paketBroken').first();
  await expect(note).toContainText('kecuali ditukar');
  await note.scrollIntoViewIfNeeded();
  await shoot(page, 'paket-form');
  await tap(page, 'sales.history.sale.exchange.primary');
  await fill(page, 'sales.sell.search', 'softcase iphone 13 biru');
  await page.getByRole('button', { name: /^Tambah Softcase.*Biru$/ }).click();
  await tap(page, 'sales.sell.cart.pay');
  // Nothing is left to pay: no way of paying is asked for.
  await expect(page.getByTestId('sales.sell.checkout.pay.line0.method.cash')).toHaveCount(0);
  await expect(page.getByText(/Potongan paket tetap berlaku/).first()).toBeVisible();
  await shoot(page, 'paket-checkout');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.done.exchange').first()).toBeVisible();
  await page.waitForTimeout(800);
  await shoot(page, 'paket-done');
});

test('a whole paket swapped for another colour still costs nothing', async ({ page }) => {
  await sellPaketThenSwap(page);
  const lines = page.getByTestId(/^sales\.history\.sale\.exchange\.line\.[^.]+$/);
  const names: string[] = [];
  for (const line of await lines.all()) {
    names.push((await line.innerText()).split('\n')[0]!);
    await line.getByTestId(/\.qty\.increase$/).click();
  }
  await fill(page, 'sales.history.sale.exchange.reason', 'Ganti warna');
  await tap(page, 'sales.history.sale.exchange.primary');
  for (const name of names.filter((one) => !one.startsWith('Softcase'))) await add(page, name);
  await fill(page, 'sales.sell.search', 'softcase iphone 13 biru');
  await page.getByRole('button', { name: /^Tambah Softcase.*Biru$/ }).click();
  await tap(page, 'sales.sell.cart.pay');
  await expect(page.getByTestId('sales.sell.checkout.pay.line0.method.cash')).toHaveCount(0);
  const saving = page.getByText(/^Potongan Paket\sHP\sbaru/).first();
  await expect(saving).toBeVisible();
  await saving.scrollIntoViewIfNeeded();
  await shoot(page, 'paket-whole-checkout');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.done.exchange').first()).toBeVisible();
  await page.waitForTimeout(800);
  await shoot(page, 'paket-whole-done');
});
