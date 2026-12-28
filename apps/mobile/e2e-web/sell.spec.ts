/**
 * Jual on the phone: a Kasir taps items into the cart (a product's colour on its own), picks a
 * customer whose category prices the cart, pays in cash and sees the change. Screenshots go to
 * `artifacts/sell/`.
 */
import type { Page } from '@playwright/test';
import path from 'node:path';

import { expect, sheetUp, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).first().fill(text);
const shoot = (page: Page, name: string) => check(page, 'sell', name);
const ARTIFACTS = path.join(__dirname, 'artifacts', 'receipts');

test('a Kasir sells a tempered glass and a case colour for cash', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await expect(page.getByTestId('sales.sell.items').first()).toBeVisible();
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('Keranjang kosong');
  await shoot(page, 'list');

  await fill(page, 'sales.sell.search', 'tempered a14');
  const glass = page.getByTestId(/^sales\.sell\.row\.[^.]+$/).first();
  await expect(glass).toContainText('Tempered glass');
  await glass.click();
  await glass.click();
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('2 barang');

  await fill(page, 'sales.sell.search', 'softcase 13');
  const product = page.getByTestId('sales.sell.row.prod-case-ip13').first();
  await product.getByText('Hitam', { exact: true }).click();
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('3 barang');
  // What is typed has the whole row; clearing it brings the other ways in back.
  await expect(page.getByTestId('sales.sell.paketsOpen')).toHaveCount(0);
  await shoot(page, 'cart');
  await tap(page, 'sales.sell.search.clear');
  await expect(page.getByTestId('sales.sell.paketsOpen').first()).toBeVisible();

  await tap(page, 'sales.sell.customer');
  await expect(page.getByTestId('sales.sell.customer.anyone').first()).toBeVisible();
  await shoot(page, 'customer');
  // A Reseller pays the Reseller price for everything in the cart.
  await page.getByText('Reseller', { exact: true }).first().click();
  await expect(page.getByTestId('sales.sell.customer.category').first()).toHaveText(
    'Harga Reseller',
  );
  await shoot(page, 'customer-picked');

  // A new customer is added from the pick, and buys at Umum.
  await tap(page, 'sales.sell.customer');
  await fill(page, 'sales.sell.customer.search', 'Yakobus');
  await tap(page, 'sales.sell.customer.add');
  await expect(page.getByTestId('sales.sell.customer.new.name.field').first()).toHaveValue(
    'Yakobus',
  );
  await fill(page, 'sales.sell.customer.new.phone', '0812345');
  await shoot(page, 'customer-new-invalid');
  // Another customer's number is said, not refused.
  await fill(page, 'sales.sell.customer.new.phone', '081299887766');
  await expect(page.getByTestId('sales.sell.customer.new.sameNumber').first()).toContainText(
    'Yulianus Wenda',
  );
  await shoot(page, 'customer-same-number');
  // Picked from there, the sale is theirs and no second record is made.
  await tap(page, 'sales.sell.customer.new.sameNumber.act');
  await expect(page.getByTestId('sales.sell.customer').first()).toContainText('Yulianus Wenda');
  await tap(page, 'sales.sell.customer');
  await fill(page, 'sales.sell.customer.search', 'Yakobus');
  await tap(page, 'sales.sell.customer.add');
  await fill(page, 'sales.sell.customer.new.phone', '081234567890');
  await shoot(page, 'customer-new');
  await tap(page, 'sales.sell.customer.new.primary');
  await expect(page.getByTestId('sales.sell.customer').first()).toContainText('Yakobus');
  // Back to the Reseller, whose price the rest of the sale uses.
  await tap(page, 'sales.sell.customer');
  await page.getByText('Reseller', { exact: true }).first().click();

  await tap(page, 'sales.sell.cart.pay');
  await expect(page.getByTestId('sales.sell.checkout.total').first()).toContainText('Rp');
  await shoot(page, 'checkout');

  // "Tahan" keeps its place and size whatever the primary says ("Tampilkan QR", "Simpan penjualan").
  const hold = page.getByTestId('sales.sell.checkout.hold').first();
  await page.getByText('QRIS Xendit', { exact: true }).first().click();
  await expect(page.getByTestId('sales.sell.checkout.primary').first()).toContainText('QR');
  const underQris = (await hold.boundingBox())!;
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  // One press is the exact cash; a note over it leaves its change.
  await page.getByText('Uang pas', { exact: true }).first().click();
  await expect(page.getByTestId('sales.sell.checkout.pay.line0.changeRow')).toHaveCount(0);
  await shoot(page, 'checkout-exact');
  await fill(page, 'sales.sell.checkout.pay.line0.tendered', '1100000');
  const underCash = (await hold.boundingBox())!;
  expect([underCash.x, underCash.width]).toEqual([underQris.x, underQris.width]);
  await shoot(page, 'checkout-cash');
  await tap(page, 'sales.sell.checkout.primary');
  // A large change is checked before the sale is saved.
  const changeCheck = page.getByTestId('sales.sell.checkout.changeCheck.confirm');
  if (await changeCheck.isVisible().catch(() => false)) await changeCheck.click();
  await expect(page.getByTestId('sales.sell.done.change').first()).toContainText('Kembalian');
  // The outcome fades in: shot once it has settled.
  await page.waitForTimeout(800);
  await shoot(page, 'done');
  // The receipt, as the roll would print it: the sale as recorded, its payment and change.
  const popup = page.waitForEvent('popup');
  await tap(page, 'sales.sell.done.print');
  const receipt = await popup;
  await receipt.waitForLoadState();
  await expect(receipt.getByText('Kembalian', { exact: false }).first()).toBeVisible();
  await receipt.setViewportSize({ width: 260, height: 600 });
  await receipt.screenshot({
    path: path.join(ARTIFACTS, `receipt-${test.info().project.name}.png`),
    fullPage: true,
  });
  await receipt.close();
  // The dialog cannot say whether it printed, so the button does not claim a first print.
  await expect(page.getByTestId('sales.sell.done.print').first()).toContainText('Cetak struk');
  await expect(page.getByTestId('sales.sell.done.send').first()).toBeEnabled();

  await tap(page, 'sales.sell.done.primary');
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('Keranjang kosong');

  // Riwayat: today's sale, found by its item, opened to print its receipt again.
  await tap(page, 'sell.sections.history');
  const row = page.getByTestId(/^sales\.history\.row\.[^.]+$/).first();
  await expect(row).toContainText('Tempered glass');
  await expect(page.getByTestId('sales.history.day').first()).toHaveText('Hari ini');
  await shoot(page, 'history');
  await fill(page, 'sales.history.search', 'zzzz');
  await expect(page.getByTestId('sales.history.noMatches').first()).toBeVisible();
  await fill(page, 'sales.history.search', 'tempered');
  await row.click();
  await expect(page.getByTestId('sales.history.sale.total').first()).toContainText('Rp');
  await shoot(page, 'history-sale');
  await expect(page.getByTestId('sales.history.sale.print').first()).toBeVisible();
  await expect(page.getByTestId('sales.history.sale.send').first()).toBeEnabled();
  await tap(page, 'sales.history.sale.back');
  // The search cleared, the days step again: nothing sold in the demo, and no later day to go to from today.
  await fill(page, 'sales.history.search', '');
  await tap(page, 'sales.history.previous');
  await expect(page.getByTestId('sales.history.empty').first()).toContainText(
    'Tidak ada penjualan',
  );
  await tap(page, 'sales.history.next');
  await expect(page.getByTestId('sales.history.day').first()).toHaveText('Hari ini');
});

test('what went in the cart comes out where it was added, without opening the payment', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  const pieces = page.getByTestId('sales.sell.cart.pieces').first();
  await fill(page, 'sales.sell.search', 'tempered a14');
  const glass = page.getByTestId(/^sales\.sell\.row\.[^.]+$/).first();
  await expect(glass).toContainText('Tempered glass');
  const row = (await glass.getAttribute('data-testid'))!;
  // The plus and the row's words both add; the minus takes one out again.
  await tap(page, `${row}.qty.add`);
  await glass.click();
  await expect(page.getByTestId(`${row}.qty.count`).first()).toHaveText('2');
  await shoot(page, 'list-count');
  await tap(page, `${row}.qty.takeOne`);
  await expect(pieces).toHaveText('1 barang');

  await fill(page, 'sales.sell.search', 'softcase 13');
  const product = page.getByTestId('sales.sell.row.prod-case-ip13').first();
  await product.getByText('Hitam', { exact: true }).click();
  const colour = product.getByTestId(/\.qty\.add$/);
  await colour.click();
  await expect(pieces).toHaveText('3 barang');
  await shoot(page, 'list-count-colour');

  // The glass is no longer searched for: the cart opens over the list and lets go of it.
  await tap(page, 'sales.sell.cart.open');
  await sheetUp(page, 'sales.sell.cartSheet');
  const item = row.replace('sales.sell.row.', '');
  // The two make up a paket: its saving stands over the total, so the lines add up to it.
  const sheet = page.getByTestId('sales.sell.cartSheet.sheet');
  await expect(sheet).toContainText(/−Rp\s10\.000/);
  await expect(page.getByTestId('sales.sell.cartSheet.total')).toHaveText(/^Rp\s1\.130\.000$/);
  await shoot(page, 'cart-sheet');
  await tap(page, `sales.sell.cartSheet.line.${item}.qty.takeOne`);
  await expect(page.getByTestId(`sales.sell.cartSheet.line.${item}`)).toHaveCount(0);
  await expect(pieces).toHaveText('2 barang');
  // Emptied, it closes by itself.
  const less = page.getByTestId(/^sales\.sell\.cartSheet\.line\..+\.qty\.takeOne$/).first();
  await less.click();
  await less.click();
  await expect(page.getByTestId('sales.sell.cartSheet.sheet')).toHaveCount(0);
  await expect(pieces).toHaveText('Keranjang kosong');
});

test('the button that waits leads to what is missing, and a wrong sale opens from its done page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  for (const at of [0, 1]) {
    await page
      .getByTestId(/^sales\.sell\.row\.[^.]+$/)
      .nth(at)
      .click();
  }
  await tap(page, 'sales.sell.cart.pay');
  const cash = page.getByTestId('sales.sell.checkout.pay.line0.method.cash').first();
  await expect(cash).not.toBeInViewport();
  await expect(page.getByTestId('sales.sell.checkout.primaryHint').first()).toHaveText(
    'Pilih metode pembayaran.',
  );
  await tap(page, 'sales.sell.checkout.showMissing');
  await expect(cash).toBeInViewport({ ratio: 1 });
  await shoot(page, 'checkout-shown-missing');
  // The grey button itself goes there too.
  await page.getByTestId('sales.sell.checkout.customer').first().scrollIntoViewIfNeeded();
  await expect(cash).not.toBeInViewport();
  const waits = (await page.getByTestId('sales.sell.checkout.primary').first().boundingBox())!;
  await page.mouse.click(waits.x + waits.width / 2, waits.y + waits.height / 2);
  await expect(cash).toBeInViewport({ ratio: 1 });

  await cash.click();
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.done').first()).toBeVisible();
  await page.waitForTimeout(800);
  await shoot(page, 'done-wrong');
  // Its page in Riwayat is where it is cancelled; back from it is an empty cart.
  await tap(page, 'sales.sell.done.wrong');
  await expect(page.getByTestId('sales.history.sale.total').first()).toBeVisible();
  await tap(page, 'sales.history.sale.back');
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('Keranjang kosong');
});

test('a Jasa sells beside the goods with no stock, and Barang shows it as Jasa', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await fill(page, 'sales.sell.search', 'pasang tempered');
  const service = page.getByTestId('sales.sell.row.item-jasa-pasang-tg').first();
  await expect(service).toContainText('Jasa');
  await service.click();
  await fill(page, 'sales.sell.search', 'tempered a14');
  const glass = page.getByTestId(/^sales\.sell\.row\.[^.]+$/).first();
  await expect(glass).toContainText('Tempered glass 9D');
  await glass.click();
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('2 barang');
  await fill(page, 'sales.sell.search', 'pasang');
  await expect(service).toBeVisible();
  await shoot(page, 'jasa-list');
  await tap(page, 'sales.sell.cart.pay');
  // Jasa never warns that the sale goes past stock.
  await expect(
    page.getByTestId('sales.sell.checkout.line.item-jasa-pasang-tg.overStock'),
  ).toHaveCount(0);
  await shoot(page, 'jasa-checkout');
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.done.change').first()).toBeVisible();

  // Barang lists it with "Jasa" where the stock would be, and its page has no stock to count.
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.items');
  await fill(page, 'inventory.list.search', 'ongkir');
  const row = page.getByTestId('inventory.list.row.item-jasa-ongkir').first();
  await expect(row).toContainText('Jasa');
  await shoot(page, 'jasa-barang');
  await row.click();
  await expect(page.getByTestId('inventory.part.service').first()).toBeVisible();
  await expect(page.getByTestId('inventory.part.count')).toHaveCount(0);
  await shoot(page, 'jasa-item');
});

test('a sale paid by QRIS opens on the server first and is saved once the QR is paid', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  // An owner, who may have Xendit pay a test QR.
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.sell.cart.pay');
  // Nothing is picked for the counter, also with a method connected to Xendit.
  await expect(page.getByTestId('sales.sell.checkout.pay.line0.showQr')).toHaveCount(0);
  await page.getByText('QRIS Xendit', { exact: true }).first().click();
  await expect(page.getByTestId('sales.sell.checkout.pay.line0.showQr').first()).toBeVisible();
  await shoot(page, 'checkout-qris');
  await tap(page, 'sales.sell.checkout.pay.line0.showQr');
  await expect(page.getByTestId('sales.sell.qris.code').first()).toBeVisible();
  await shoot(page, 'qris-waiting');
  // Test mode: the step's main button has Xendit pay it.
  await tap(page, 'sales.sell.qris.primary');
  await expect(page.getByTestId('sales.sell.qris.paid').first()).toBeVisible();
  await tap(page, 'sales.sell.qris.primary');
  // Paid in full by the QR: nothing is left to take, and the sale saves.
  await expect(page.getByTestId('sales.sell.checkout.pay.qrisReceived').first()).toBeVisible();
  await expect(page.getByTestId('sales.sell.checkout.clearCart')).toHaveCount(0);
  await shoot(page, 'checkout-qris-paid');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.done').first()).toBeVisible();
  await page.waitForTimeout(800);
  await shoot(page, 'done-qris');
});

test('a cart is held while the next customer is served, then carried on with', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  const rows = page.getByTestId(/^sales\.sell\.row\.[^.]+$/);
  await rows.first().click();
  await tap(page, 'sales.sell.cart.pay');
  await shoot(page, 'checkout-hold');
  await tap(page, 'sales.sell.checkout.hold');
  // Held: the cart is empty for the next customer, and the held list has it.
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('Keranjang kosong');
  await expect(page.getByTestId('sales.sell.heldOpen').first()).toBeVisible();
  await shoot(page, 'list-held');
  // A second cart is held too, and a third one is in hand.
  await rows.nth(1).click();
  await rows.nth(1).click();
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('2 barang');
  await tap(page, 'sales.sell.cart.pay');
  await tap(page, 'sales.sell.checkout.hold');
  await rows.nth(2).click();
  await tap(page, 'sales.sell.heldOpen');
  await expect(page.getByTestId(/^sales\.sell\.held\.held-[^.]+$/)).toHaveCount(2);
  await shoot(page, 'held');
  await page
    .getByTestId(/^sales\.sell\.held\.held-/)
    .first()
    .click();
  // The held cart is back in hand; the one in hand is held in its place.
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('1 barang');
  await tap(page, 'sales.sell.heldOpen');
  await expect(page.getByTestId(/^sales\.sell\.held\.held-[^.]+$/)).toHaveCount(2);
  await expect(page.getByText('2 barang', { exact: false }).first()).toBeVisible();
  // Tutup kas names the carts still at Jual on this phone: two held and the one in hand.
  await tap(page, 'sales.sell.held.back');
  await tap(page, 'shell-tabs.kas');
  await tap(page, 'money.kas.count');
  await expect(page.getByTestId('money.count.cartsLeft').first()).toContainText('3 keranjang');
  await shoot(page, 'kas-count-carts');
});

test('a held cart, its customer picked from the list, is still there after switching user', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.sell.customer');
  await page.getByText('Reseller', { exact: true }).first().click();
  await tap(page, 'sales.sell.cart.pay');
  await tap(page, 'sales.sell.checkout.hold');
  await expect(page.getByTestId('sales.sell.heldOpen').first()).toBeVisible();

  // A colleague signs in, then the counter again: Jual opens afresh from what the phone kept.
  for (const name of ['Budi Santoso', 'Andi Pratama']) {
    await tap(page, 'ui.avatarButton');
    await tap(page, 'account-menu-switch-user');
    await page.getByText(name).first().click();
    // The preview opens on any PIN.
    for (const digit of '123456') {
      await page.getByRole('button', { name: digit, exact: true }).click();
    }
    await expect(page.getByTestId('ui.avatarButton').first()).toBeVisible();
  }
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sales.sell.heldOpen');
  await expect(page.getByTestId(/^sales\.sell\.held\.held-[^.]+$/)).toHaveCount(1);
});

test('the counter asks for a discount it may not give, and waits for the approval', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  const rows = page.getByTestId(/^sales\.sell\.row\.[^.]+$/);
  await rows.first().click();
  await rows.first().click();
  await tap(page, 'sales.sell.cart.pay');
  await tap(page, 'sales.sell.checkout.discount.open');
  await fill(page, 'sales.sell.checkout.discount.amount', '10000');
  await fill(page, 'sales.sell.checkout.discount.reason', 'Pelanggan tetap');
  // The counter gives no discount of its own: it is asked of an owner or a Manajer first.
  // Asking takes the save's place under the cart.
  await expect(page.getByTestId('sales.sell.checkout.discount.status').first()).toContainText(
    /perlu\s(disetujui|persetujuan)/i,
  );
  await expect(page.getByTestId('sales.sell.checkout.primary').first()).toContainText(
    'Minta persetujuan',
  );
  await page.getByTestId('sales.sell.checkout.discount').first().scrollIntoViewIfNeeded();
  await shoot(page, 'discount-ask');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.checkout.primaryHint').first()).toHaveText(
    'Menunggu persetujuan diskon.',
  );
  await expect(page.getByTestId('sales.sell.checkout.primary').first()).toContainText(
    'Simpan penjualan',
  );
  // While the discount waits, the cart stays as it was asked on.
  await expect(page.getByTestId('sales.sell.checkout.locked').first()).toContainText('menunggu');
  await expect(page.getByTestId(/^sales\.sell\.checkout\.line\.[^.]+\.remove$/)).toHaveCount(0);
  await shoot(page, 'discount-waiting');
  // The buyer steps aside while it waits: the cart is held, and comes back still waiting.
  await tap(page, 'sales.sell.checkout.hold');
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('Keranjang kosong');
  await tap(page, 'sales.sell.heldOpen');
  await page
    .getByTestId(/^sales\.sell\.held\.held-/)
    .first()
    .click();
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('2 barang');
  // Nothing more goes in it, and a tap on an item says why.
  await rows.nth(1).click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText('diskon');
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('2 barang');
  await shoot(page, 'discount-waiting-add');
  await tap(page, 'sales.sell.cart.pay');
  await expect(page.getByTestId('sales.sell.checkout.primaryHint').first()).toHaveText(
    'Menunggu persetujuan diskon.',
  );
});

test('an owner takes a discount off a sale, and the receipt and Riwayat show it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  const rows = page.getByTestId(/^sales\.sell\.row\.[^.]+$/);
  await rows.first().click();
  await rows.first().click();
  await tap(page, 'sales.sell.cart.pay');
  const total = page.getByTestId('sales.sell.checkout.total').first();
  const before = (await total.textContent()) ?? '';
  await tap(page, 'sales.sell.checkout.discount.open');
  await fill(page, 'sales.sell.checkout.discount.amount', '5000');
  await expect(page.getByTestId('sales.sell.checkout.primaryHint').first()).toContainText(
    'Isi jumlah dan alasan diskon.',
  );
  await fill(page, 'sales.sell.checkout.discount.reason', 'Pelanggan tetap');
  // An owner has no limit: it comes off at once, under the subtotal.
  await expect(page.getByTestId('sales.sell.checkout.discount').first()).toContainText('−Rp 5.000');
  await expect(total).not.toHaveText(before);
  await page.getByTestId('sales.sell.checkout.items').first().scrollIntoViewIfNeeded();
  await shoot(page, 'discount-own');
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await tap(page, 'sales.sell.checkout.primary');
  const changeCheck = page.getByTestId('sales.sell.checkout.changeCheck.confirm');
  if (await changeCheck.isVisible().catch(() => false)) await changeCheck.click();
  await expect(page.getByTestId('sales.sell.done.primary').first()).toBeVisible();
  await tap(page, 'sales.sell.done.primary');

  await tap(page, 'sell.sections.history');
  await page
    .getByTestId(/^sales\.history\.row\.[^.]+$/)
    .first()
    .click();
  await expect(page.getByTestId('sales.history.sale.discount').first()).toContainText(
    'Pelanggan tetap',
  );
  await shoot(page, 'history-discount');
});

test('a Reseller takes goods on bon: part paid now, the rest owed and shown on the receipt', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  const rows = page.getByTestId(/^sales\.sell\.row\.[^.]+$/);
  await rows.first().click();
  await rows.first().click();
  await rows.first().click();
  await tap(page, 'sales.sell.customer');
  // Yulianus's bon is past its 30 days (the test below): Agustina, also at Reseller, buys.
  await page.getByText('Agustina Rumbiak', { exact: true }).first().click();
  await tap(page, 'sales.sell.cart.pay');
  await tap(page, 'sales.sell.checkout.bon.toggle');
  // The bon starts at what is left to pay, within the customer's room.
  await expect(page.getByTestId('sales.sell.checkout.bon.amount.field').first()).not.toHaveValue(
    '',
  );
  await fill(page, 'sales.sell.checkout.bon.amount', '20000');
  await page.getByTestId('sales.sell.checkout.bon').first().scrollIntoViewIfNeeded();
  await shoot(page, 'bon');
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await page.getByTestId('sales.sell.checkout.pay').first().scrollIntoViewIfNeeded();
  await shoot(page, 'bon-pay');
  await tap(page, 'sales.sell.checkout.primary');
  const changeCheck = page.getByTestId('sales.sell.checkout.changeCheck.confirm');
  if (await changeCheck.isVisible().catch(() => false)) await changeCheck.click();
  await expect(page.getByTestId('sales.sell.done.primary').first()).toBeVisible();
  await page.waitForTimeout(800);
  await shoot(page, 'bon-done');
  await tap(page, 'sales.sell.done.primary');

  await tap(page, 'sell.sections.history');
  // The list says the sale still owes on bon before it is opened.
  const saleRow = page.getByTestId(/^sales\.history\.row\.[^.]+$/).first();
  await expect(saleRow).toContainText('Bon Rp 20.000');
  // The day's rows scroll inside the room above the tabs, never under them.
  const list = await page.getByTestId('sales.history.list').first().boundingBox();
  const dock = await page.getByTestId('sales.history.dock').first().boundingBox();
  expect(list!.y + list!.height).toBeLessThanOrEqual(dock!.y + 1);
  await shoot(page, 'history-bon-row');
  await saleRow.click();
  await expect(page.getByTestId('sales.history.sale.bon').first()).toContainText('Rp 20.000');
  await shoot(page, 'history-bon');
  // A named buyer's sale prints as an invoice on the store's document paper: what is owed and by when.
  await page.getByTestId('sales.history.sale.invoice').first().scrollIntoViewIfNeeded();
  await shoot(page, 'history-invoice');
  const invoicePopup = page.waitForEvent('popup');
  await tap(page, 'sales.history.sale.invoice');
  const invoice = await invoicePopup;
  await invoice.waitForLoadState();
  await expect(invoice.getByText('FAKTUR PENJUALAN').first()).toBeVisible();
  await expect(invoice.getByText('Agustina Rumbiak').first()).toBeVisible();
  await expect(invoice.getByText('Sisa tagihan').first()).toBeVisible();
  await expect(invoice.getByText('Jatuh tempo').first()).toBeVisible();
  await invoice.setViewportSize({ width: 900, height: 1200 });
  await invoice.screenshot({
    path: path.join(ARTIFACTS, `invoice-${test.info().project.name}.png`),
    fullPage: true,
  });
  await invoice.close();
  await shoot(page, 'history-invoice-printed');
  const notePopup = page.waitForEvent('popup');
  await tap(page, 'sales.history.sale.delivery');
  const note = await notePopup;
  await note.waitForLoadState();
  await expect(note.getByText('SURAT JALAN').first()).toBeVisible();
  await expect(note.getByText(/Rp\s?\d/)).toHaveCount(0);
  await note.setViewportSize({ width: 900, height: 1200 });
  await note.screenshot({
    path: path.join(ARTIFACTS, `delivery-${test.info().project.name}.png`),
    fullPage: true,
  });
  await note.close();
  // A return lowers the bon first: the form shows that part apart from what goes back.
  await tap(page, 'sales.history.sale.returnOpen');
  await page
    .getByTestId(/^sales\.history\.sale\.return\.line\.[^.]+\.qty\.increase$/)
    .first()
    .click();
  await expect(page.getByTestId('sales.history.sale.return.worth').first()).toBeVisible();
  await expect(page.getByTestId('sales.history.sale.return.reduces').first()).toBeVisible();
  await page.getByTestId('sales.history.sale.return.reduces').first().scrollIntoViewIfNeeded();
  await shoot(page, 'return-bon');
});

test('a Reseller takes all of it on bon and pays nothing now', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.sell.customer');
  await page.getByText('Agustina Rumbiak', { exact: true }).first().click();
  await tap(page, 'sales.sell.cart.pay');
  await tap(page, 'sales.sell.checkout.bon.toggle');
  // The bon covers it all, so no way of paying is asked for.
  await expect(page.getByTestId('sales.sell.checkout.primary').first()).toBeEnabled();
  await page.getByTestId('sales.sell.checkout.bon').first().scrollIntoViewIfNeeded();
  await shoot(page, 'bon-all');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.done.primary').first()).toBeVisible();
  await page.waitForTimeout(1_200);
  await shoot(page, 'bon-all-done');
});

test('cash already handed over stays when the rest goes on bon, and a cancelled QR lets it all go there', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await tap(page, 'shell-tabs.sell');
  const first = page.getByTestId(/^sales\.sell\.row\.[^.]+$/).first();
  const saved = page.getByTestId('sales.sell.done.primary').first();
  const toCheckout = async () => {
    await first.click();
    await tap(page, 'sales.sell.customer');
    await page.getByText('Agustina Rumbiak', { exact: true }).first().click();
    await tap(page, 'sales.sell.cart.pay');
  };

  await toCheckout();
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await fill(page, 'sales.sell.checkout.pay.line0.tendered', '50000');
  await tap(page, 'sales.sell.checkout.bon.toggle');
  await expect(
    page.getByTestId('sales.sell.checkout.pay.line0.tendered.field').first(),
  ).toHaveValue('50.000');
  await expect(page.getByTestId('sales.sell.checkout.actionBar').first()).toContainText(
    'Dibayar sekarang Rp\u00a050.000',
  );
  await tap(page, 'sales.sell.checkout.primary');
  await expect(saved).toBeVisible();
  await saved.click();

  await toCheckout();
  await page.getByText('QRIS Xendit', { exact: true }).first().click();
  await tap(page, 'sales.sell.checkout.pay.line0.showQr');
  // Closed while the customer looks for their phone: the main button brings the QR back.
  await tap(page, 'sales.sell.qris.back');
  await expect(page.getByTestId('sales.sell.checkout.primary').first()).toContainText(
    'Tampilkan QR',
  );
  await tap(page, 'sales.sell.checkout.primary');
  await tap(page, 'sales.sell.qris.cancelQr');
  await tap(page, 'sales.sell.checkout.bon.toggle');
  await expect(page.getByTestId('sales.sell.checkout.actionBar').first()).toContainText('Jadi bon');
  await shoot(page, 'bon-after-qr');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(saved).toBeVisible();
});

test('a customer whose bon is past due gets no new bon until it is paid, paid from the checkout', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.sell.customer');
  // The longest-standing demo reseller took Rp 350.000 on bon forty days ago.
  await page.getByText('Yulianus Wenda', { exact: true }).first().click();
  await tap(page, 'sales.sell.cart.pay');
  await expect(page.getByTestId('sales.sell.checkout.bon.overdue').first()).toContainText(
    'lewat jatuh tempo',
  );
  await expect(page.getByTestId('sales.sell.checkout.bon.toggle')).toHaveCount(0);
  await page.getByTestId('sales.sell.checkout.bon').first().scrollIntoViewIfNeeded();
  await shoot(page, 'bon-overdue');

  // The cashier takes the old bon there and then, and the sale goes on with bon open again. The
  // Rp 450.000 still owed on a repaired phone is in the same total.
  await tap(page, 'sales.sell.checkout.bon.payOld');
  await expect(page.getByTestId('sales.sell.payBon.owed').first()).toContainText('800.000');
  await page.getByRole('radio', { name: 'Tunai' }).first().click();
  await shoot(page, 'bon-overdue-pay');
  await tap(page, 'sales.sell.payBon.primary');
  await tap(page, 'sales.sell.payBon.proof.primary');
  await expect(page.getByTestId('sales.sell.checkout.bon.overdue')).toHaveCount(0);
  await expect(page.getByTestId('sales.sell.checkout.bon.toggle').first()).toBeVisible();
  await page.getByTestId('sales.sell.checkout.bon.toggle').first().scrollIntoViewIfNeeded();
  await shoot(page, 'bon-overdue-paid');
});

test('an owner may still give bon past its due date, warned', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.sell.customer');
  await page.getByText('Yulianus Wenda', { exact: true }).first().click();
  await tap(page, 'sales.sell.cart.pay');
  await expect(page.getByTestId('sales.sell.checkout.bon.overdueAllowed').first()).toContainText(
    'Perlu dicek',
  );
  await expect(page.getByTestId('sales.sell.checkout.bon.toggle').first()).toBeVisible();
  await page.getByTestId('sales.sell.checkout.bon').first().scrollIntoViewIfNeeded();
  await shoot(page, 'bon-overdue-owner');
});

test('an owner cancels a sale from Riwayat, its cash is given back, and the day no longer counts it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  const rows = page.getByTestId(/^sales\.sell\.row\.[^.]+$/);
  for (const item of [1, 0]) {
    await rows.nth(item).click();
    await tap(page, 'sales.sell.cart.pay');
    await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
    await tap(page, 'sales.sell.checkout.primary');
    const changeCheck = page.getByTestId('sales.sell.checkout.changeCheck.confirm');
    if (await changeCheck.isVisible().catch(() => false)) await changeCheck.click();
    await tap(page, 'sales.sell.done.primary');
  }

  await tap(page, 'sell.sections.history');
  await page
    .getByTestId(/^sales\.history\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.history.sale.cancelOpen');
  await expect(page.getByTestId('sales.history.sale.cancel.primary').first()).toBeDisabled();
  await fill(page, 'sales.history.sale.cancel.reason', 'Salah barang');
  await expect(page.getByTestId('sales.history.sale.cancel').first()).toContainText('Rp ');
  await shoot(page, 'cancel');
  // The step is the confirm: one red press takes the sale back.
  await tap(page, 'sales.history.sale.cancel.primary');
  await expect(page.getByTestId('sales.history.sale.cancelled').first()).toContainText(
    'Salah barang',
  );
  // Its cash went back in the same step: nothing is left to hand back.
  await expect(page.getByTestId('sales.history.sale.primary')).toHaveCount(0);
  await shoot(page, 'cancelled');
  await tap(page, 'sales.history.sale.back');
  await expect(page.getByTestId(/^sales\.history\.row\.[^.]+$/).first()).toContainText(
    'Dibatalkan',
  );
  await shoot(page, 'history-cancelled');
  // The next sale opens on itself, not on the cancel form left from the last one.
  await page
    .getByTestId(/^sales\.history\.row\.[^.]+$/)
    .nth(1)
    .click();
  await expect(page.getByTestId('sales.history.sale.cancelOpen').first()).toBeVisible();
  await expect(page.getByTestId('sales.history.sale.cancel.reason')).toHaveCount(0);
});

test('the counter asks to cancel a sale and waits for the approval', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  const rows = page.getByTestId(/^sales\.sell\.row\.[^.]+$/);
  await rows.first().click();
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
  await tap(page, 'sales.history.sale.cancelOpen');
  await fill(page, 'sales.history.sale.cancel.reason', 'Salah warna');
  await expect(page.getByTestId('sales.history.sale.cancel.primary').first()).toContainText(
    'Minta persetujuan',
  );
  await tap(page, 'sales.history.sale.cancel.primary');
  // Asked: back on the sale, which says it is waiting; nothing more is asked or returned meanwhile.
  await expect(page.getByTestId('sales.history.sale.cancelStatus').first()).toContainText(
    'Menunggu persetujuan pembatalan.',
  );
  await expect(page.getByTestId('sales.history.sale.cancelOpen')).toHaveCount(0);
  await expect(page.getByTestId('sales.history.sale.returnOpen')).toHaveCount(0);
  await shoot(page, 'cancel-waiting-sale');
});

test('an owner takes a damaged piece back from Riwayat, its cash is given back, and the row says Retur', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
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
  await tap(page, 'sales.history.sale.returnOpen');
  const primary = page.getByTestId('sales.history.sale.return.primary').first();
  await expect(primary).toBeDisabled();
  await page
    .getByTestId(/^sales\.history\.sale\.return\.line\.[^.]+\.qty\.increase$/)
    .first()
    .click();
  await page
    .getByTestId(/^sales\.history\.sale\.return\.line\.[^.]+\.damaged$/)
    .first()
    .click();
  await page
    .getByTestId(/^sales\.history\.sale\.return\.line\.[^.]+\.cause\.store$/)
    .first()
    .click();
  await fill(page, 'sales.history.sale.return.reason', 'Retak di sudut');
  await expect(page.getByTestId('sales.history.sale.return.amount').first()).not.toHaveText('Rp 0');
  await expect(page.getByTestId('sales.history.sale.return.backBy').first()).toBeVisible();
  await expect(primary).toContainText('Retur dan kembalikan');
  await shoot(page, 'return');
  await primary.click();
  await expect(page.getByTestId('sales.history.sale.return.confirm.message').first()).toContainText(
    'Kembalikan tunai',
  );
  await shoot(page, 'return-confirm');
  await tap(page, 'sales.history.sale.return.confirm.confirm');
  // Back on the sale: the return is listed and its cash was given back in the same step.
  await expect(page.getByTestId('sales.history.sale.returns').first()).toContainText(
    'Retak di sudut',
  );
  await expect(page.getByTestId('sales.history.sale.returns').first()).toContainText('rusak');
  await expect(page.getByTestId('sales.history.sale.returnOpen')).toHaveCount(0);
  await expect(page.getByTestId('sales.history.sale.primary')).toHaveCount(0);
  await shoot(page, 'returned');
  await tap(page, 'sales.history.sale.back');
  await expect(page.getByTestId(/^sales\.history\.row\.[^.]+$/).first()).toContainText('Retur');
  await shoot(page, 'history-returned');
});

test('a counter asks for a return, sees what it asked while it waits, and takes it back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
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
  await tap(page, 'sales.history.sale.returnOpen');
  await page
    .getByTestId(/^sales\.history\.sale\.return\.line\.[^.]+\.qty\.increase$/)
    .first()
    .click();
  await page
    .getByTestId(/^sales\.history\.sale\.return\.line\.[^.]+\.damaged$/)
    .first()
    .click();
  await page
    .getByTestId(/^sales\.history\.sale\.return\.line\.[^.]+\.cause\.store$/)
    .first()
    .click();
  await fill(page, 'sales.history.sale.return.reason', 'Retak di sudut');
  await expect(page.getByTestId('sales.history.sale.return.primary').first()).toContainText(
    'Minta persetujuan',
  );
  await tap(page, 'sales.history.sale.return.primary');
  // While it waits: what was asked, as words, with no stepper to change it.
  await expect(page.getByTestId('sales.history.sale.return.status').first()).toContainText(
    'Menunggu',
  );
  await expect(
    page.getByTestId(/^sales\.history\.sale\.return\.line\.[^.]+\.qty\.increase$/),
  ).toHaveCount(0);
  await expect(
    page.getByTestId(/^sales\.history\.sale\.return\.line\.[^.]+$/).first(),
  ).toContainText(', rusak');
  await expect(page.getByTestId('sales.history.sale.return.primary')).toHaveCount(0);
  await shoot(page, 'return-waiting');
  // Taken back after a confirm: the form is the counter's again, as it was asked.
  await tap(page, 'sales.history.sale.return.status.withdraw');
  await expect(page.getByTestId('sales.history.sale.return.withdrawConfirm.sheet')).toContainText(
    'Tarik permintaan',
  );
  await sheetUp(page, 'sales.history.sale.return.withdrawConfirm');
  await shoot(page, 'return-withdraw');
  await tap(page, 'sales.history.sale.return.withdrawConfirm.confirm');
  await expect(page.getByTestId('sales.history.sale.return.status')).toHaveCount(0);
  await expect(page.getByTestId('sales.history.sale.return.primary').first()).toContainText(
    'Minta persetujuan',
  );
  await expect(page.getByTestId('sales.history.sale.return.reason.field').first()).toHaveValue(
    'Retak di sudut',
  );
});

test('an owner sets each item category’s warranty in Pengaturan', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-sales');
  await tap(page, 'settings-warranties');
  const save = page.getByTestId('sales.warranties.primary').first();
  await expect(save).toBeDisabled();
  await fill(page, 'sales.warranties.days.cat-case', '14');
  await shoot(page, 'warranties');
  await save.click();
  await expect(page.getByText('Garansi disimpan.').first()).toBeVisible();
  await expect(save).toBeDisabled();
});

test('an owner picks the step this store rounds a cash sale to', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-sales');
  await tap(page, 'settings-cash-rounding');
  const save = page.getByTestId('sales.rounding.primary').first();
  await expect(save).toBeDisabled();
  await tap(page, 'sales.rounding.step.500');
  await shoot(page, 'cash-rounding');
  await save.click();
  await expect(page.getByText('Pembulatan tunai disimpan.').first()).toBeVisible();
  await expect(save).toBeDisabled();
});

test('a sale paid all in cash rounds to the store step, and the receipt and Riwayat show it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.sell.cart.pay');
  // Rp 1.270 off a round price leaves ...8.730: paid in cash it rounds down to ...8.700.
  await tap(page, 'sales.sell.checkout.discount.open');
  await fill(page, 'sales.sell.checkout.discount.amount', '1270');
  await fill(page, 'sales.sell.checkout.discount.reason', 'Pelanggan tetap');
  await expect(page.getByTestId('sales.sell.checkout.rounding')).toHaveCount(0);
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await expect(page.getByTestId('sales.sell.checkout.rounding').first()).toContainText('−Rp 30');
  await expect(page.getByTestId('sales.sell.checkout.total').first()).toContainText('8.700');
  await page.getByTestId('sales.sell.checkout.items').first().scrollIntoViewIfNeeded();
  await shoot(page, 'cash-rounding-cart');
  await tap(page, 'sales.sell.checkout.primary');
  const changeCheck = page.getByTestId('sales.sell.checkout.changeCheck.confirm');
  if (await changeCheck.isVisible().catch(() => false)) await changeCheck.click();
  await expect(page.getByTestId('sales.sell.done.primary').first()).toBeVisible();
  await tap(page, 'sales.sell.done.primary');

  await tap(page, 'sell.sections.history');
  await page
    .getByTestId(/^sales\.history\.row\.[^.]+$/)
    .first()
    .click();
  await expect(page.getByTestId('sales.history.sale.rounding').first()).toContainText('Rp 30');
  await shoot(page, 'cash-rounding-history');
});

test('a paket puts its items in the cart and its saving comes off the total', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sales.sell.paketsOpen');
  await expect(page.getByTestId('sales.sell.pakets.paket-hp-baru').first()).toBeVisible();
  await shoot(page, 'paket-pick');
  await tap(page, 'sales.sell.pakets.paket-hp-baru');
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toContainText('2');
  await tap(page, 'sales.sell.cart.pay');
  const row = page.getByTestId('sales.sell.checkout.paket.paket-hp-baru').first();
  await expect(row).toContainText('Paket HP baru');
  await expect(row).toContainText('−Rp 10.000');
  await page.getByTestId('sales.sell.checkout.items').first().scrollIntoViewIfNeeded();
  await shoot(page, 'paket-cart');
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await tap(page, 'sales.sell.checkout.primary');
  const changeCheck = page.getByTestId('sales.sell.checkout.changeCheck.confirm');
  if (await changeCheck.isVisible().catch(() => false)) await changeCheck.click();
  await expect(page.getByTestId('sales.sell.done.primary').first()).toBeVisible();
  await tap(page, 'sales.sell.done.primary');

  await tap(page, 'sell.sections.history');
  await page
    .getByTestId(/^sales\.history\.row\.[^.]+$/)
    .first()
    .click();
  await expect(page.getByTestId('sales.history.sale.paket.0').first()).toContainText('Rp 10.000');
  await shoot(page, 'paket-history');
  // One piece of the paket back: its saving no longer holds, and the return says so.
  await tap(page, 'sales.history.sale.returnOpen');
  await page
    .getByTestId(/^sales\.history\.sale\.return\.line\.[^.]+\.qty\.increase$/)
    .first()
    .click();
  const note = page.getByTestId('sales.history.sale.return.paketBroken').first();
  await expect(note).toContainText('Potongan Paket HP baru Rp 10.000 hangus');
  await note.scrollIntoViewIfNeeded();
  await shoot(page, 'paket-return');
});

test('an owner makes a paket of two items at one price in Pengaturan', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-sales');
  await tap(page, 'settings-pakets');
  await expect(page.getByTestId('sales.pakets.row.paket-hp-baru').first()).toBeVisible();
  await shoot(page, 'pakets-list');
  await tap(page, 'sales.pakets.add');
  await fill(page, 'sales.pakets.edit.name', 'Paket charger');
  for (const name of ['Charger', 'Konektor']) {
    await tap(page, 'sales.pakets.edit.addItem');
    await fill(page, 'sales.pakets.edit.pick.search', name);
    await page
      .getByTestId(/^sales\.pakets\.edit\.pick\.choice\.[^.]+$/)
      .filter({ hasText: name })
      .first()
      .click();
  }
  await expect(page.getByTestId(/^sales\.pakets\.edit\.item\.[^.]+$/)).toHaveCount(2);
  await fill(page, 'sales.pakets.edit.price', '1000');
  // Rp 1.000 for a charger and a connector is far below their normal price: said, then asked.
  await expect(page.getByTestId('sales.pakets.edit.steep').first()).toContainText(
    'di bawah normal',
  );
  await page.getByTestId('sales.pakets.edit.steep').first().scrollIntoViewIfNeeded();
  await shoot(page, 'paket-form');
  await tap(page, 'sales.pakets.edit.primary');
  await expect(page.getByTestId('sales.pakets.edit.steepConfirm.message').first()).toContainText(
    'hemat',
  );
  await shoot(page, 'paket-steep');
  await tap(page, 'sales.pakets.edit.steepConfirm.confirm');
  await expect(page.getByText('Paket disimpan.').first()).toBeVisible();
  await expect(page.getByText('Paket charger').first()).toBeVisible();
});

test('the counter picks this phone’s Bluetooth receipt printer and prints a sample on it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-receipt-printer');
  const sample = page.getByTestId('sales.receiptPrinter.test').first();
  await expect(sample).toBeDisabled();
  await expect(page.getByTestId('sales.receiptPrinter.sent').first()).toContainText(
    'Pilih printer',
  );
  await shoot(page, 'receipt-printer');
  await page.getByText('Xprinter XP-P300').first().click();
  await page.getByText('80 mm').first().click();
  await sample.click();
  await expect(page.getByTestId('sales.receiptPrinter.sent').first()).toContainText(
    'Contoh struk terkirim ke printer.',
  );
  const drawer = page.getByTestId('sales.receiptPrinter.drawer').first();
  await expect(drawer.getByRole('switch')).not.toBeChecked();
  await drawer.click();
  await expect(drawer.getByRole('switch')).toBeChecked();
  const alone = page.getByTestId('sales.receiptPrinter.alone').first();
  await expect(alone.getByRole('switch')).not.toBeChecked();
  await alone.click();
  await expect(alone.getByRole('switch')).toBeChecked();
  await shoot(page, 'receipt-printer-picked');
  // The next sale prints as it is saved: only a second copy is left to ask for.
  await tap(page, 'sales.receiptPrinter.back');
  await tap(page, 'settings-screen.back');
  await tap(page, 'shell-tabs.sell');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.sell.cart.pay');
  await tap(page, 'sales.sell.checkout.pay.line0.method.cash');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.done.print').first()).toContainText('Cetak ulang');
});

test('the counter swaps a faulty tempered glass under warranty, and finds a past sale by its number', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await fill(page, 'sales.sell.search', 'tempered a14');
  const glass = page.getByTestId(/^sales\.sell\.row\.[^.]+$/).first();
  await expect(glass).toContainText('Tempered glass');
  await glass.click();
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
  await tap(page, 'sales.history.sale.claimOpen');
  const primary = page.getByTestId('sales.history.sale.claim.primary').first();
  await expect(primary).toBeDisabled();
  await expect(page.getByTestId('sales.history.sale.claim').first()).toContainText(
    'Garansi sampai',
  );
  // The line leads to the reason still to write.
  await tap(page, 'sales.history.sale.claim.showMissing');
  await expect(page.getByTestId('sales.history.sale.claim.reason').first()).toBeInViewport({
    ratio: 1,
  });
  await shoot(page, 'claim-reason-asked');
  await fill(page, 'sales.history.sale.claim.reason', 'Retak sendiri');
  await tap(page, 'sales.history.sale.claim.cause.supplier');
  await shoot(page, 'claim');
  await primary.click();
  await expect(page.getByTestId('sales.history.sale.claims').first()).toContainText(
    'Retak sendiri',
  );
  await shoot(page, 'claimed');

  // Yesterday has no sales; the search still finds today’s by its receipt number.
  await tap(page, 'sales.history.sale.back');
  await tap(page, 'sales.history.previous');
  await fill(page, 'sales.history.search', 'j-demo-1');
  const foundSale = page.locator('[data-testid^="sales.history.row."]', { hasText: 'J-DEMO-1' });
  // Listed like the day's sales, with its amount; the day's stepper gives way.
  await expect(foundSale.first()).toContainText('Rp');
  await expect(page.getByTestId('sales.history.allDays').first()).toBeVisible();
  await expect(page.getByTestId('sales.history.previous')).toHaveCount(0);
  await shoot(page, 'by-number');
  await foundSale.last().click();
  await expect(page.getByTestId('sales.history.sale.claims').first()).toBeVisible();
});

test('an owner pastes a buyer’s WhatsApp order, checks each line, and fills the cart from it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sales.sell.orderOpen');
  // The bottom button reads the message once there is one, then fills the cart.
  const read = page.getByTestId('sales.sell.order.primary').first();
  await expect(read).toBeDisabled();
  await fill(
    page,
    'sales.sell.order.text',
    'Kak pesan ya\ntg a14 2\nsoftcase ip 13 biru 3\ncas xiaomi 33w type c 1\nkabel lightning 1m 2',
  );
  await expect(read).toHaveText('Baca pesan');
  await shoot(page, 'order-pasted');
  await read.click();
  const lines = page.getByTestId(/^sales\.sell\.order\.line\.[^.]+$/);
  await expect(lines).toHaveCount(4);
  // The lines to look at lead: which glass is not said, nothing found, then more than stock.
  await expect(lines.nth(0).getByTestId(/\.name$/)).toHaveText('Barang belum pasti');
  await expect(lines.nth(1).getByTestId(/\.name$/)).toHaveText('Barang tidak ditemukan');
  await expect(lines.nth(2).getByTestId(/\.name$/)).toContainText('Biru');
  await shoot(page, 'order-read');
  await expect(page.getByText('1 barang melebihi stok, tetap dimasukkan.').first()).toBeVisible();
  await lines.nth(3).scrollIntoViewIfNeeded();
  await shoot(page, 'order-read-end');

  // The case line goes in as another colour: picked from the stock list searched by its words.
  await lines
    .nth(2)
    .getByTestId(/\.change$/)
    .click();
  await expect(page.getByTestId('sales.sell.order.pick').first()).toBeVisible();
  await shoot(page, 'order-pick');
  await page
    .getByTestId(/^sales\.sell\.order\.pick\.item\./)
    .filter({ hasText: 'Hitam' })
    .first()
    .click();
  await expect(lines.nth(2).getByTestId(/\.name$/)).toContainText('Hitam');

  await tap(page, 'sales.sell.order.primary');
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toContainText('barang');
  await shoot(page, 'order-filled');

  // The words matched by hand are learned: the same order again finds that case at once.
  await tap(page, 'sales.sell.orderOpen');
  await fill(page, 'sales.sell.order.text', 'softcase ip 13 biru 3');
  await tap(page, 'sales.sell.order.primary');
  await expect(lines.nth(2).getByTestId(/\.learned$/)).toBeVisible();
});

test('a cart another phone lost after its QR was paid is saved here as its sale', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await expect(page.getByTestId('sales.sell.paidOpen').first()).toBeVisible();
  await tap(page, 'sales.sell.paidOpen.action');
  const paid = page.getByTestId('sales.sell.held.paid-s-paid-demo').first();
  await expect(paid).toContainText('Tempered glass');
  await expect(paid).toContainText(/J-\u2060?DEMO-\u2060?Q1/);
  await expect(paid).toContainText('oleh Rina');
  await shoot(page, 'paid-list');
  await tap(page, 'sales.sell.held.paid-s-paid-demo.save');

  // The cart comes back with its goods, already paid: it is only saved.
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('2 barang');
  await tap(page, 'sales.sell.cart.pay');
  await expect(page.getByTestId('sales.sell.checkout.primary').first()).toBeEnabled();
  await shoot(page, 'paid-checkout');
  await page.getByTestId('sales.sell.checkout.payment').first().scrollIntoViewIfNeeded();
  await expect(page.getByTestId('sales.sell.checkout.pay.qrisReceived').first()).toBeVisible();
  await shoot(page, 'paid-checkout-pay');
  await tap(page, 'sales.sell.checkout.primary');
  await expect(page.getByTestId('sales.sell.done.primary').first()).toBeVisible();
  await tap(page, 'sales.sell.done.primary');
  // Saved: nothing paid is left unsaved.
  await expect(page.getByTestId('sales.sell.paidOpen')).toHaveCount(0);
});

test('an owner adds an item Barang does not have yet from Jual, prices it, and it is in the cart', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await page.getByTestId('sales.sell').locator('input').first().fill('Holder HP motor');
  // Nothing matches: the empty list says so and offers to add it.
  await expect(page.getByTestId('sales.sell.addNew.title').first()).toHaveText(
    '“Holder HP motor” belum ada di Barang.',
  );
  await expect(page.getByTestId('sales.sell.addNew.cta').first()).toContainText('Tambah ke Barang');
  await shoot(page, 'add-new-offer');
  await tap(page, 'sales.sell.addNew.cta');
  // The name searched for is typed in already; saved, its price comes next.
  await expect(page.getByTestId('sales.sell.newItem.name').locator('input')).toHaveValue(
    'Holder HP motor',
  );
  await shoot(page, 'add-new-form');
  await tap(page, 'sales.sell.newItem.primary');
  const umum = page
    .locator('input[data-testid^="sales.priceStep."][data-testid$=".field"]')
    .first();
  await expect(umum).toBeVisible();
  await umum.fill('45000');
  await shoot(page, 'add-new-price');
  await tap(page, 'sales.priceStep.primary');
  // Back at Jual, the new item is in the cart at its price.
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('1 barang');
  await expect(page.getByTestId('sales.sell.cart').first()).toContainText('45.000');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Holder HP motor masuk keranjang.',
  );
  await shoot(page, 'add-new-in-cart');
});

test('the counter scans a barcode and its item goes in the cart', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  // The demo camera reads the Redmi battery's barcode.
  await tap(page, 'sales.sell.scan');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'masuk keranjang',
  );
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('1 barang');
  await shoot(page, 'scanned');
});

test('a struk scanned in Jual opens its sale, and back shows the cart', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  // The demo camera reads a struk's barcode instead of a battery's.
  await page.route('**/*.js', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /scanCode:\s*\(\)\s*=>\s*Promise\.resolve\([^()]*\)/g,
      "scanCode:()=>Promise.resolve('J-DEMO-B1')",
    );
    await route.fulfill({ response, body });
  });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.sell.scan');
  await expect(page.getByText('J-DEMO-B1').filter({ visible: true }).first()).toBeVisible();
  await shoot(page, 'struk-scanned');
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('1 barang');
});

test('goods that come in a pack are counted by the pack', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await fill(page, 'sales.sell.search', 'tempered glass a14');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .filter({ hasText: /Tempered glass 9D.*A14/ })
    .first()
    .click();
  await tap(page, 'sales.sell.cart.pay');
  const line = (part: string) =>
    page.getByTestId(new RegExp(`^sales\\.sell\\.checkout\\.line\\..+\\.${part}$`)).first();
  await line('unit').getByText('Pak isi 10', { exact: true }).click();
  await expect(line('pieces')).toHaveText('1 Pak = 10 pcs');
  await line('increase').click();
  await expect(line('pieces')).toHaveText('2 Pak = 20 pcs');
  await line('unit').scrollIntoViewIfNeeded();
  await shoot(page, 'by-the-pack');
  await line('unit').getByText('Pcs', { exact: true }).click();
  await expect(line('input')).toHaveValue('20');
});
