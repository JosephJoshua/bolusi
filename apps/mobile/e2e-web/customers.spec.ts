/**
 * Pelanggan on the phone: the store's customers beside the sale in Jual, searched by name or
 * number; a customer's page with their servisan and what they bought, and an owner moving them to
 * another price category and giving them their own bon limit. Screenshots go to
 * `artifacts/customers/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const shoot = (page: Page, name: string) => check(page, 'customers', name);

async function openList(page: Page, state: string): Promise<void> {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(`/?screen=repair&state=${state}`);
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.customers');
  await expect(page.getByTestId('sales.customers.list').first()).toBeVisible();
}

test('an owner finds a customer, reads their page and changes their terms', async ({ page }) => {
  await openList(page, 'owner');
  await expect(page.getByTestId(/^sales\.customers\.row\./).first()).toBeVisible();
  await shoot(page, 'list');

  await page.getByTestId('sales.customers.search.field').first().fill('yohanis');
  const row = page.getByTestId(/^sales\.customers\.row\./).first();
  await expect(row).toContainText('Yohanis');
  await shoot(page, 'search');
  await row.click();

  await expect(page.getByTestId('sales.customers.page').first()).toBeVisible();
  await expect(page.getByTestId('sales.customers.page.repairs').first()).toBeVisible();
  await shoot(page, 'page');

  await tap(page, 'sales.customers.page.category.change');
  await expect(
    page.getByText('Grosir', { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
  await shoot(page, 'category');
  await page.getByText('Reseller', { exact: true }).filter({ visible: true }).first().click();
  await tap(page, 'sales.customers.category.primary');
  await expect(page.getByTestId('sales.customers.page.category').first()).toContainText('Reseller');

  await tap(page, 'sales.customers.page.bon.change');
  // Their category's limit, their own, or none: the amount is asked only for their own.
  await expect(page.getByTestId('sales.customers.bon.categoryBon').first()).toBeVisible();
  await shoot(page, 'bon-category');
  await tap(page, 'sales.customers.bon.mode.own');
  await page.getByTestId('sales.customers.bon.amount.field').first().fill('750000');
  await shoot(page, 'bon');
  await tap(page, 'sales.customers.bon.primary');
  await expect(page.getByTestId('sales.customers.page.bon').first()).toContainText(
    'Rp\u00a0750.000 · khusus',
  );
  // A new limit changes nothing he owes.
  await expect(page.getByTestId('sales.customers.page.owes')).toHaveCount(0);
  await shoot(page, 'page-changed');

  // A name typed wrong at intake is fixed here, whatever servisan they have.
  await tap(page, 'sales.customers.page.edit');
  await page.getByTestId('sales.customers.edit.name.field').first().fill('Yohanis Wenda Kogoya');
  await page.getByTestId('sales.customers.edit.phone.field').first().fill('');
  await expect(page.getByText('Nomor HP wajib diisi.')).toBeVisible();
  await shoot(page, 'edit');
  await page.getByTestId('sales.customers.edit.phone.field').first().fill('0812-4455-6677');
  await tap(page, 'sales.customers.edit.primary');
  await expect(page.getByText('Yohanis Wenda Kogoya').first()).toBeVisible();
});

test('the counter notes something about a customer, and reads it wherever they are served', async ({
  page,
}) => {
  await openList(page, 'counter');
  await page.getByTestId('sales.customers.search.field').first().fill('yohanis');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
  const note = page.getByTestId('sales.customers.page.note').first();
  await note.scrollIntoViewIfNeeded();
  await expect(note).toContainText('Belum ada');
  await shoot(page, 'note-none');
  await tap(page, 'sales.customers.page.note.change');
  await shoot(page, 'note-step');
  await page
    .getByTestId('sales.customers.note.note.field')
    .first()
    .fill('Minta ditelepon setelah jam 5 sore. HP dipakai bersama istrinya.');
  await tap(page, 'sales.customers.note.primary');
  await expect(note).toContainText('Minta ditelepon');
  await note.scrollIntoViewIfNeeded();
  await shoot(page, 'note-page');
  await tap(page, 'sales.customers.page.newServisan');
  const picked = page.getByTestId('repair.intake.customer.note');
  await expect(picked).toContainText('Minta ditelepon');
  await shoot(page, 'note-intake');
});

test('an owner sees what a customer still owes and takes it from their page', async ({ page }) => {
  await openList(page, 'owner');
  // A demo reseller still owes Rp 350.000 on bon from before.
  const row = page
    .getByTestId(/^sales\.customers\.row\./)
    .filter({ hasText: /Rp\s350\.000[\s\S]*Belum lunas/ })
    .first();
  await row.scrollIntoViewIfNeeded();
  await shoot(page, 'list-owes');
  await row.click();
  await expect(page.getByTestId('sales.customers.page.owed').first()).toContainText(
    'Rp\u00a0350.000',
  );
  // Each bon says when it falls due, and the bill can go to them on WhatsApp.
  await expect(page.getByTestId('sales.customers.page.owed').first()).toContainText(/jatuh tempo/i);
  await expect(page.getByTestId('sales.customers.page.sendBill').first()).toBeVisible();

  await tap(page, 'sales.customers.page.bon.change');
  await tap(page, 'sales.customers.bon.mode.own');
  await page.getByTestId('sales.customers.bon.amount.field').first().fill('300000');
  await tap(page, 'sales.customers.bon.primary');
  await expect(page.getByTestId('sales.customers.page.owes').first()).toContainText(
    'Lewat Rp\u00a050.000 dari batas bon.',
  );
  await shoot(page, 'page-over');

  // Someone who owes can still buy, and their number rings them.
  await expect(page.getByTestId('sales.customers.page.sell').first()).toBeVisible();
  await expect(page.getByTestId('sales.customers.page.phone').first()).toHaveRole('link');

  await tap(page, 'sales.customers.page.primary');
  await expect(page.getByTestId('sales.customers.pay.owed').first()).toContainText('350.000');
  await page.getByRole('radio', { name: 'Tunai' }).first().click();
  await shoot(page, 'pay');
  await tap(page, 'sales.customers.pay.primary');
  // What was recorded, to print or send, before going back to them.
  await expect(page.getByTestId('sales.customers.pay.proof.outcome')).toContainText('350.000');
  await expect(page.getByTestId('sales.customers.pay.proof.left')).toContainText(/Rp\s0/);
  await expect(page.getByTestId('sales.customers.pay.proof.send')).toBeEnabled();
  await shoot(page, 'proof');
  await tap(page, 'sales.customers.pay.proof.primary');
  await expect(page.getByTestId('sales.customers.page.owed')).toHaveCount(0);
  await shoot(page, 'paid');
});

test('a number another customer has is said, and two alike are told apart at intake', async ({
  page,
}) => {
  await openList(page, 'owner');
  const search = page.getByTestId('sales.customers.search.field').first();
  const rows = page.getByTestId(/^sales\.customers\.row\./);
  await search.fill('yulianus wenda');
  await rows.first().click();
  const link = await page.getByTestId('sales.customers.page.phone').first().innerText();
  const phone = link.replace(/[^\d-]/g, '');
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await search.fill('yohanis wenda');
  await rows.first().click();
  await tap(page, 'sales.customers.page.edit');
  await page.getByTestId('sales.customers.edit.name.field').first().fill('Yulianus Wenda');
  await page.getByTestId('sales.customers.edit.phone.field').first().fill(phone);
  await expect(page.getByTestId('sales.customers.edit.sameNumber').first()).toContainText(
    'Yulianus Wenda',
  );
  await shoot(page, 'edit-same-number');
  // The same person after all: the join opens on the one who has the number.
  // Joining leaves the form, so what was typed there is asked about first.
  await tap(page, 'sales.customers.edit.sameNumber.act');
  await expect(page.getByText('Gabungkan tanpa menyimpan perubahan?')).toBeVisible();
  await shoot(page, 'edit-join-ask');
  await page.getByText('Tetap di sini', { exact: true }).click();
  await expect(page.getByTestId('sales.customers.edit.phone.field').first()).toHaveValue(phone);
  await tap(page, 'sales.customers.edit.sameNumber.act');
  await page
    .getByTestId('sales.customers.edit.join.confirm')
    .getByText('Lanjut gabungkan', { exact: true })
    .click();
  // The one who has the number is picked already; not joined after all, the list is under it.
  const ask = page.getByTestId('sales.customers.join.confirm').first();
  await expect(ask).toContainText('Digabungkan: Yulianus Wenda');
  await shoot(page, 'edit-to-join');
  await ask.getByText('Kembali', { exact: true }).click();
  await expect(
    page
      .getByTestId(/^sales\.customers\.join\.option\./)
      .filter({ visible: true })
      .first(),
  ).toContainText('Yulianus Wenda');
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await tap(page, 'sales.customers.page.edit');
  await page.getByTestId('sales.customers.edit.name.field').first().fill('Yulianus Wenda');
  await page.getByTestId('sales.customers.edit.phone.field').first().fill(phone);
  await tap(page, 'sales.customers.edit.primary');
  await expect(page.getByTestId('sales.customers.page').first()).toBeVisible();
  await page.getByRole('button', { name: 'Kembali' }).first().click();

  await page.getByTestId('shell-tabs.repair').filter({ visible: true }).click();
  await tap(page, 'repair.board.newIntake');
  await page.getByTestId('repair.intake.customer.name.field').first().fill('yulianus');
  await expect(page.getByTestId(/^repair\.intake\.customer\.match\./).first()).toContainText(
    /Terakhir/,
  );
  await shoot(page, 'intake-alike');
});

test('a bon past its due date says so on the customer page', async ({ page }) => {
  await openList(page, 'owner');
  await page.getByTestId('sales.customers.search.field').first().fill('yulianus');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
  await expect(page.getByTestId('sales.customers.page.owed').first()).toContainText(
    'Lewat jatuh tempo',
  );
  await page.getByTestId('sales.customers.page.sendBill').first().scrollIntoViewIfNeeded();
  await page.getByTestId('sales.customers.page.repairs').first().scrollIntoViewIfNeeded();
  await shoot(page, 'page-overdue');
});

test('a Kasir reads customers but changes no terms', async ({ page }) => {
  await openList(page, 'counter');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
  await expect(page.getByTestId('sales.customers.page').first()).toBeVisible();
  await expect(page.getByTestId('sales.customers.page.bon.change')).toHaveCount(0);
  await expect(page.getByTestId('sales.customers.page.edit')).toHaveCount(0);
  await shoot(page, 'page-kasir');
});

test('a purchase opens its sale, and a sale in Riwayat opens its buyer', async ({ page }) => {
  await openList(page, 'owner');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .filter({ hasText: /Rp\s350\.000[\s\S]*Belum lunas/ })
    .first()
    .click();
  const purchase = page.getByTestId(/^sales\.customers\.page\.sales\.row\./).first();
  await purchase.scrollIntoViewIfNeeded();
  await purchase.click();
  await expect(page.getByTestId('sales.customers.sale.facts').first()).toContainText('Pelanggan');
  // Seller and buyer each start a line: no separator is left hanging where a line breaks.
  await expect(page.getByTestId('sales.customers.sale.facts').first()).not.toContainText('·');
  // Opened from the buyer's own page: no way back to it but back.
  await expect(page.getByTestId('sales.customers.sale.customer')).toHaveCount(0);
  await shoot(page, 'purchase-sale');
  const back = page.getByRole('button', { name: 'Kembali' }).first();
  await back.click();
  await expect(page.getByTestId('sales.customers.page').first()).toBeVisible();
  await back.click();

  // The same sale from Riwayat, weeks back, links to whoever bought it.
  await page.getByTestId('sell.sections.history').filter({ visible: true }).first().click();
  const bonSale = page.getByTestId(/^sales\.history\.row\./).filter({ hasText: 'J-DEMO-B' });
  for (let day = 0; day < 35 && (await bonSale.count()) === 0; day += 1) {
    await page.getByTestId('sales.history.previous').filter({ visible: true }).first().click();
  }
  await bonSale.first().click();
  await tap(page, 'sales.history.sale.customer');
  await expect(page.getByTestId('sales.customers.page').first()).toBeVisible();
  await shoot(page, 'sale-customer');
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(page.getByTestId('sales.history.sale.facts').first()).toBeVisible();
});

test('a sale still owing on bon says when it falls due and takes its payment', async ({ page }) => {
  await openList(page, 'counter');
  await page.getByTestId('sell.sections.history').filter({ visible: true }).first().click();
  const bonSale = page.getByTestId(/^sales\.history\.row\./).filter({ hasText: 'J-DEMO-B' });
  for (let day = 0; day < 35 && (await bonSale.count()) === 0; day += 1) {
    await page.getByTestId('sales.history.previous').filter({ visible: true }).first().click();
  }
  await bonSale.first().click();
  await expect(page.getByTestId('sales.history.sale.bon').first()).toContainText(/jatuh tempo/i);
  const primary = page.getByTestId('sales.history.sale.primary').first();
  await expect(primary).toHaveText('Terima pembayaran');
  await page.getByTestId('sales.history.sale.bon').first().scrollIntoViewIfNeeded();
  await shoot(page, 'sale-bon-due');
  await primary.click();
  await expect(page.getByTestId('sales.history.sale.pay.owed').first()).toContainText('350.000');
  await page.getByRole('radio', { name: 'Tunai' }).first().click();
  await tap(page, 'sales.history.sale.pay.primary');
  await expect(page.getByTestId('sales.history.sale.pay.proof.left')).toContainText(/Rp\s0/);
  await tap(page, 'sales.history.sale.pay.proof.primary');
  await expect(page.getByTestId('sales.history.sale.primary')).toHaveCount(0);
  await shoot(page, 'sale-bon-paid');
});

test('a customer who owes nothing is sold to straight from their page', async ({ page }) => {
  await openList(page, 'owner');
  const row = page
    .getByTestId(/^sales\.customers\.row\./)
    .filter({ hasNotText: 'Belum lunas' })
    .first();
  const name = (await row.locator('text=/\\S/').first().textContent())?.trim() ?? '';
  await row.click();
  const primary = page.getByTestId('sales.customers.page.primary').first();
  await expect(primary).toHaveText('Jual ke pelanggan ini');
  await shoot(page, 'page-sell');
  await primary.click();
  // Jual opens with them as the buyer.
  await expect(page.getByTestId('sales.sell.customer').first()).toContainText(name);
  await shoot(page, 'sell-to');
});

test('selling to a customer holds a cart already filled for someone else', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.sell');
  await page.getByTestId('sales.sell.search.field').first().fill('tempered a14');
  await page
    .getByTestId(/^sales\.sell\.row\.[^.]+$/)
    .first()
    .click();
  await tap(page, 'sales.sell.customer');
  await page.getByText('Reseller', { exact: true }).filter({ visible: true }).first().click();
  await expect(page.getByTestId('sales.sell.cart.pieces').first()).toHaveText('1 barang');

  await tap(page, 'sell.sections.customers');
  await page.getByTestId('sales.customers.search.field').first().fill('yohanis');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
  await tap(page, 'sales.customers.page.primary');
  // Yohanis gets an empty cart; the other customer's waits in the held list.
  await expect(page.getByTestId('sales.sell.customer').first()).toContainText('Yohanis');
  await expect(page.getByTestId('sales.sell.heldOpen').first()).toContainText(
    '1 keranjang ditahan',
  );
  await expect(page.getByTestId('sales.sell.cart.pieces')).toHaveCount(0);
});

test('the counter sees whom to message about a warranty or a past repair', async ({ page }) => {
  await openList(page, 'owner');
  await tap(page, 'sales.customers.shown.followUp');
  const row = page
    .getByTestId(/^sales\.customers\.followUps\.row\./)
    .filter({ hasText: 'Sudah 3 bulan sejak servis' })
    .first();
  await expect(row).toBeVisible();
  await shoot(page, 'follow-ups');
  await page.setViewportSize({ width: 320, height: 640 });
  await shoot(page, 'follow-ups-narrow');
});

test('from a customer: a servisan with them already on it, and the quote waiting for them', async ({
  page,
}) => {
  await openList(page, 'owner');
  // Someone who owes is paid first, and can still be sold to or bring a phone in.
  await page.getByTestId('sales.customers.search.field').first().fill('yohanis');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
  await expect(page.getByTestId('sales.customers.page.next').first()).toBeVisible();
  await shoot(page, 'next-steps');
  await tap(page, 'sales.customers.page.newServisan');
  await expect(page.getByText('Yohanis Wenda').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByTestId('repair.intake.primary').filter({ visible: true })).toBeVisible();
  await shoot(page, 'next-servisan');
});

test('an order from their link is on the customer page, and back returns there', async ({
  page,
}) => {
  await openList(page, 'owner');
  await page.getByTestId('sell.sections.quotes').filter({ visible: true }).click();
  const waiting = page.getByTestId(/^sales\.quotes\.row\./).first();
  await waiting.click();
  await tap(page, 'sales.quotes.quote.buyer');
  const listed = page.getByTestId(/^sales\.customers\.page\.quotes\.row\./).first();
  await expect(listed).toBeVisible();
  await shoot(page, 'quotes');
  // The customer was opened from the quote itself: back shows it again.
  await page.getByTestId('sales.customers.page.back').first().click();
  await expect(page.getByTestId('sales.quotes.quote.buyer').first()).toBeVisible();
  await tap(page, 'sales.quotes.quote.buyer');
  await listed.click();
  await expect(page.getByTestId('sales.quotes.quote').first()).toBeVisible();
  await page.getByTestId('sales.quotes.quote.back').first().click();
  await expect(listed).toBeVisible();
  // Sold from there, it goes on to Jual, not back to the customer.
  await listed.click();
  await tap(page, 'sales.quotes.quote.primary');
  await expect(page.getByTestId('sales.sell.checkout.quote').first()).toBeVisible();
});

test('a new customer is added in Pelanggan, from what was searched for, and their page opens', async ({
  page,
}) => {
  await openList(page, 'counter');
  await page.getByTestId('sales.customers.search.field').first().fill('Yakobus Sroyer');
  await tap(page, 'sales.customers.add');
  await expect(page.getByTestId('sales.customers.new.name.field').first()).toHaveValue(
    'Yakobus Sroyer',
  );
  // Someone here has the number already: their page is one tap away, and nobody is added twice.
  await page.getByTestId('sales.customers.new.phone.field').first().fill('081299887766');
  await expect(page.getByTestId('sales.customers.new.sameNumber').first()).toContainText(
    'Yulianus Wenda',
  );
  // Their page is the answer offered first; a new record stays possible.
  await expect(page.getByTestId('sales.customers.new.primary').first()).toContainText(
    'Buka Yulianus Wenda',
  );
  await expect(page.getByTestId('sales.customers.new.saveNew').first()).toBeVisible();
  await shoot(page, 'new-same-number');
  await page.getByTestId('sales.customers.new.phone.field').first().fill('081234567890');
  await shoot(page, 'new');
  await tap(page, 'sales.customers.new.primary');
  await expect(page.getByTestId('sales.customers.page').first()).toBeVisible();
  await expect(page.getByText('Yakobus Sroyer').first()).toBeVisible();
  await expect(
    page.getByText('Pelanggan ditambahkan.').filter({ visible: true }).first(),
  ).toBeVisible();
  await shoot(page, 'new-page');
});

test('what a customer still comes for is on their page, and back from it returns there', async ({
  page,
}) => {
  await openList(page, 'owner');
  await page.getByTestId('sales.customers.search.field').first().fill('ester');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
  const coming = page.getByTestId(/^sales\.customers\.page\.bookings\.row\./).first();
  await expect(coming).toContainText('iPhone 11');
  await coming.scrollIntoViewIfNeeded();
  await shoot(page, 'bookings');
  await coming.click();
  await expect(page.getByTestId('repair.bookings.booking').first()).toContainText('Ester Mandowen');
  await shoot(page, 'booking');
  await page
    .getByTestId('repair.bookings.booking')
    .getByRole('button', { name: 'Kembali' })
    .first()
    .click();
  await expect(coming).toBeVisible();
  // Opened from Janji itself, back shows Janji.
  await page.getByTestId('sales.customers.page.back').first().click();
  await page.getByTestId('shell-tabs.repair').filter({ visible: true }).click();
  await expect(page.getByTestId('repair.bookings').first()).toBeVisible();
  await tap(page, 'repair.bookings.filter.upcoming');
  await page.getByTestId('repair.bookings.row.b-5').first().click();
  await page
    .getByTestId('repair.bookings.booking')
    .getByRole('button', { name: 'Kembali' })
    .first()
    .click();
  await expect(page.getByTestId('repair.bookings.row.b-5').first()).toBeVisible();
});

test('a search with no match in a narrowed list finds the customer outside it, and stays', async ({
  page,
}) => {
  await openList(page, 'owner');
  const search = page.getByTestId('sales.customers.search.field').first();
  const rows = page.getByTestId(/^sales\.customers\.row\.[^.]+$/);
  await page.getByTestId('sales.customers.shown').getByText('Belum lunas', { exact: true }).click();
  await search.fill('yohanis wenda');
  await expect(page.getByTestId('sales.customers.outside').first()).toContainText(
    'Tidak ada di Belum lunas.',
  );
  await shoot(page, 'search-outside');
  await page.getByText('Cari di semua pelanggan', { exact: true }).first().click();
  await expect(rows.first()).toContainText('Yohanis Wenda');

  // Back from the customer the search is still there.
  await rows.first().click();
  await expect(page.getByTestId('sales.customers.page').first()).toBeVisible();
  await page.getByRole('button', { name: 'Kembali' }).first().click();
  await expect(search).toHaveValue('yohanis wenda');
  await expect(rows.first()).toContainText('Yohanis Wenda');
});

test('a Kasir is told who can add a missing number', async ({ page }) => {
  await openList(page, 'counter');
  await page.getByTestId('sales.customers.search.field').first().fill('petrus yikwa');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
  await expect(page.getByTestId('sales.customers.page.noPhoneAsk').first()).toContainText(
    'Minta pemilik atau Manajer',
  );
  await shoot(page, 'no-phone-counter');
});

test('money the store owes a customer back is on their page and opens in Kas', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?screen=repair&state=owner');
  // A bill lowered past what was still owed: the rest goes back to the customer.
  await tap(page, 'shell-tabs.kas');
  const owed = page.getByTestId(/^money\.kas\.owed\.t-9$/).first();
  await owed.scrollIntoViewIfNeeded();
  await owed.click();
  await page.getByRole('radio', { name: 'Tunai' }).first().click();
  await page.getByTestId('money.receive.pay.line0.amount.field').first().fill('200000');
  await tap(page, 'money.receive.primary');
  await owed.scrollIntoViewIfNeeded();
  await owed.click();
  await tap(page, 'money.receive.reduce');
  await page.getByTestId('money.reduce.amount.field').first().fill('300000');
  await page.getByTestId('money.reduce.reason.field').first().fill('Pelanggan lama');
  await tap(page, 'money.reduce.primary');
  const inKas = page.getByTestId('money.kas.owedBack.t-9').first();
  await inKas.scrollIntoViewIfNeeded();
  const name = (await inKas.innerText()).split('\n')[0]!;

  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.customers');
  await page.getByTestId('sales.customers.search.field').first().fill(name);
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
  const line = page.getByTestId(/^sales\.customers\.page\.owedBack\.row\.[^.]+$/).first();
  await expect(line).toContainText('50.000');
  await shoot(page, 'owed-back');
  await line.click();
  await expect(page.getByTestId('money.refund').first()).toBeVisible();
  await shoot(page, 'owed-back-kas');
  // Left without giving it back, it returns to the customer.
  await page.getByRole('button', { name: 'Kembali' }).filter({ visible: true }).first().click();
  await expect(line).toBeVisible();
});

test('a Manajer bills who owes, notes a promise and takes it off again', async ({ page }) => {
  // The WhatsApp link, kept from leaving the app.
  await page.addInitScript(() => {
    window.open = () => window;
  });
  await openList(page, 'manager');
  await tap(page, 'sales.customers.shown.toBill');
  const rows = page.getByTestId(/^sales\.customers\.toBill\.row\./);
  // Who broke a promise leads, then the oldest debt.
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Janji kemarin, belum dibayar');
  await expect(rows.nth(1)).toContainText(/lewat\sjatuh\stempo,\spaling\slama\s10\shari/i);
  await shoot(page, 'to-bill');

  await rows.nth(1).getByText('Kirim tagihan').click();
  await expect(rows).toHaveCount(1);
  await expect(page.getByText(/lewat\sjatuh\stempo,\spaling\slama\s10\shari/i)).toHaveCount(0);
  await expect(
    page
      .getByText(/^Tagihan .+ dicatat sudah dikirim\.$/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();

  await rows.nth(0).click();
  await expect(page.getByTestId('sales.customers.page.promise').first()).toContainText('Kemarin');
  await expect(page.getByTestId('sales.customers.page.lastBilled').first()).toContainText('Maria');
  await page.getByTestId('sales.customers.page.promise').first().scrollIntoViewIfNeeded();
  await shoot(page, 'to-bill-page');
  await tap(page, 'sales.customers.page.promise.change');
  // The one not kept is said, and the usual days are a press away.
  await expect(page.getByTestId('sales.customers.promise.before').first()).toContainText('kemarin');
  await tap(page, 'sales.customers.promise.quick.threeDays');
  await expect(page.getByTestId('sales.customers.promise.primary').first()).toBeEnabled();
  await shoot(page, 'promise');
  await tap(page, 'sales.customers.promise.remove');
  await shoot(page, 'promise-remove');
  await page.getByTestId('sales.customers.promise.remove.confirm.confirm').first().click();
  await expect(page.getByTestId('sales.customers.page.promise').first()).toContainText('Belum ada');
  await shoot(page, 'promise-none');
});

test('the counter prints a bill but does not send one, and has no billing list', async ({
  page,
}) => {
  await openList(page, 'counter');
  await expect(page.getByTestId('sales.customers.shown.owing').first()).toBeVisible();
  await expect(page.getByTestId('sales.customers.shown.toBill')).toHaveCount(0);
  await tap(page, 'sales.customers.shown.owing');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
  await expect(page.getByTestId('sales.customers.page.owed').first()).toBeVisible();
  await expect(page.getByTestId('sales.customers.page.sendBill')).toHaveCount(0);
  await expect(page.getByTestId('sales.customers.page.promise')).toHaveCount(0);
});
