/**
 * Supplier bills driven through the real phone screens in a browser, over the in-memory demo
 * (`packages/modules/src/purchasing/demo.tsx`): an owner reads the Tagihan list, opens a bill billed
 * ahead of its parts, records one for an order and one on its own with terms, voids one, and pays
 * what is left on an overdue one and cancels that payment. A screenshot per step into `artifacts/bills/`, each checked against the design guide.
 *
 * HONEST CEILING: a browser approximation of the phone. The number pad is device QA.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { addDrawer, toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'bills', name);

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

async function openBills(page: Page, drawer?: string): Promise<void> {
  await page.goto('/?screen=repair&state=owner');
  if (drawer !== undefined) await addDrawer(page, drawer);
  else await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.orders');
  await tap(page, 'purchasing.orders.filter.unpaid');
  await expect(billWith(page, /SJ-\u2060?0912/)).toBeVisible();
  await expectClearOfFades(page, 'purchasing.orders.filter', 'unpaid');
}

/** A picked view in a sideways row reads whole: no edge fade lies over it, at any font size. */
async function expectClearOfFades(page: Page, row: string, value: string): Promise<void> {
  const picked = await page.getByTestId(`${row}.${value}`).first().boundingBox();
  expect(picked).not.toBeNull();
  for (const side of ['start', 'end'] as const) {
    const fade = page.getByTestId(`${row}.fade.${side}`);
    if ((await fade.count()) === 0) continue;
    const box = await fade.first().boundingBox();
    if (box === null || picked === null) continue;
    const overlap =
      Math.min(box.x + box.width, picked.x + picked.width) - Math.max(box.x, picked.x);
    expect(overlap, `the ${side} fade lies over the picked view`).toBeLessThanOrEqual(0.5);
  }
}

/** One of the bill views: unpaid (the default), overdue, all. */
const showBills = (page: Page, view: 'unpaid' | 'overdue' | 'all') =>
  tap(page, `purchasing.orders.filter.${view}`);

const billWith = (page: Page, text: string | RegExp) =>
  page.locator('[data-testid^="purchasing.orders.bill."]').filter({ hasText: text }).first();

test('the Tagihan list, and a bill billed ahead of its parts', async ({ page }) => {
  await openBills(page);
  // Belum lunas leaves out what is paid off or void.
  await expect(billWith(page, /INV\/\u2060?MP\/\u2060?2611-\u2060?B/)).toHaveCount(0);
  await shoot(page, '01-list');
  await showBills(page, 'all');
  await expect(billWith(page, /INV\/\u2060?MP\/\u2060?2611-\u2060?B/)).toContainText('Dibatalkan');
  await expect(billWith(page, 'Toko Abadi')).toContainText('Lunas');
  await shoot(page, '01b-list-all');
  await showBills(page, 'unpaid');

  await billWith(page, /SJ-\u2060?0912/).click();
  await expect(page.getByTestId('purchasing.bill.check')).toBeVisible();
  await expect(page.getByText(/belum\sdatang/).first()).toBeVisible();
  await shoot(page, '02-bill');
});

test('an owner records a bill on its own, with terms and ongkir', async ({ page }) => {
  await openBills(page);
  await tap(page, 'purchasing.orders.newBill');
  await expect(page.getByText('Pilih supplier dulu.')).toBeVisible();
  // Seven suppliers: the form shows only the pick, and the step finds one by name, typos and all.
  await shoot(page, '03a-supplier-unpicked');
  await tap(page, 'purchasing.billForm.supplier.open');
  await expect(page.getByTestId('purchasing.supplierPick.sup-7').first()).toBeVisible();
  await shoot(page, '03b-supplier-step');
  await page.getByTestId('purchasing.supplierPick.search.field').first().fill('zzqx');
  await expect(page.getByTestId('purchasing.supplierPick.noMatches').first()).toBeVisible();
  await shoot(page, '03c-supplier-none');
  await page.getByTestId('purchasing.supplierPick.search.field').first().fill('toko abdi');
  await expect(page.getByTestId('purchasing.supplierPick.sup-3').first()).toBeVisible();
  await expect(page.getByTestId('purchasing.supplierPick.sup-1')).toHaveCount(0);
  await shoot(page, '03d-supplier-found');
  await tap(page, 'purchasing.supplierPick.sup-3');
  await expect(page.getByTestId('purchasing.billForm.supplier.picked')).toContainText('Toko Abadi');
  await shoot(page, '03e-supplier-picked');
  await tap(page, 'purchasing.billForm.addPart');
  await page.locator('[data-testid^="purchasing.pick.choice."]').first().click();
  await expect(page.getByText('Isi harga setiap barang.')).toBeVisible();
  // From the top of the form, the line leads down to the price it is about.
  const price = page.locator('[data-testid$=".price.field"]').first();
  await page.getByTestId('purchasing.billForm.supplier').first().scrollIntoViewIfNeeded();
  await expect(price).not.toBeInViewport();
  await tap(page, 'purchasing.billForm.showMissing');
  await expect(price).toBeInViewport({ ratio: 1 });
  await shoot(page, '03g-price-asked');
  await page.locator('[data-testid$=".price.field"]').first().fill('85000');
  await page.getByTestId('purchasing.billForm.supplierRef.field').first().fill('AB-77');
  await tap(page, 'purchasing.billForm.term.14');
  await expect(page.getByTestId('purchasing.billForm.due')).toContainText('Jatuh tempo');
  await page.getByTestId('purchasing.billForm.charges.field').first().fill('10000');
  await page.getByTestId('purchasing.billForm.discount.field').first().fill('5000');
  await expect(page.getByTestId('purchasing.billForm.total')).toContainText('90.000');
  await shoot(page, '03-form');
  // The end of the form: the discount typed, and the total it comes off.
  await page.getByTestId('purchasing.billForm.total').first().scrollIntoViewIfNeeded();
  await shoot(page, '03f-form-total');
  await page.getByText('Simpan tagihan', { exact: true }).last().click();
  // A price far from the item's last one is asked about once, over the button.
  await expect(page.getByTestId('purchasing.billForm.asks').last()).toBeVisible();
  await shoot(page, 'odd-price-asked');
  // A tap sooner after the question is a double tap, and is ignored.
  await page.waitForTimeout(700);
  await page.getByText('Simpan tagihan', { exact: true }).last().click();

  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Tagihan dicatat.',
  );
  await expect(page.getByTestId('purchasing.bill.discount')).toContainText('5.000');
  await expect(page.getByTestId('purchasing.bill.total')).toContainText('90.000');
  await shoot(page, '04-recorded');
  await expect(page.getByTestId('toast').filter({ visible: true })).toHaveCount(0, {
    timeout: 10_000,
  });
  await page.getByTestId('purchasing.bill.total').first().scrollIntoViewIfNeeded();
  await shoot(page, '04b-recorded-total');
});

test('a bill for an order starts from its parts', async ({ page }) => {
  await openBills(page);
  await tap(page, 'purchasing.orders.filter.open');
  await page
    .locator('[data-testid^="purchasing.orders.row."]')
    .filter({ hasText: 'Dipesan' })
    .first()
    .click();
  await expect(page.getByTestId('purchasing.order.bills')).toBeVisible();
  await shoot(page, '05-order');
  await tap(page, 'purchasing.order.bills.new');
  await expect(page.getByTestId('purchasing.billForm.fromOrder')).toBeVisible();
  await expect(
    page.locator('[data-testid^="purchasing.billForm.line."][data-testid$=".price"]'),
  ).not.toHaveCount(0);
  await shoot(page, '06-order-form');
});

test('a second bill for an order says its parts are billed already', async ({ page }) => {
  await openBills(page);
  await tap(page, 'purchasing.orders.filter.open');
  await page
    .locator('[data-testid^="purchasing.orders.row."]')
    .filter({ hasText: 'Diterima sebagian' })
    .first()
    .click();
  await tap(page, 'purchasing.order.bills.new');
  const warning = page.getByTestId('purchasing.billForm.billedBefore');
  await expect(warning).toContainText(/Semua\sbarang\spesanan\sini\ssudah/);
  await warning.scrollIntoViewIfNeeded();
  await shoot(page, '06b-second-bill');
});

test('voiding a bill asks why, and keeps it in the history', async ({ page }) => {
  await openBills(page);
  await showBills(page, 'all');
  await billWith(page, 'Toko Abadi').click();
  await tap(page, 'purchasing.bill.void');
  await expect(page.getByText('Tulis alasan dulu.')).toBeVisible();
  await page.getByTestId('purchasing.voidBill.reason.field').first().fill('Salah supplier');
  await shoot(page, '07-void');
  await page.getByText('Batalkan tagihan', { exact: true }).last().click();

  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Tagihan dibatalkan.',
  );
  await expect(page.getByTestId('purchasing.bill.voided')).toContainText('Salah supplier');
  await expect(page.getByTestId('purchasing.bill.edit')).toHaveCount(0);
  await shoot(page, '08-voided');
});

test('voiding a bill that was paid says where the money goes, and leaves the payment to cancel', async ({
  page,
}) => {
  await openBills(page, 'Laci aksesoris');
  await showBills(page, 'overdue');
  await billWith(page, /INV\/\u2060?MP\/\u2060?2611(?!-)/).click();
  await tap(page, 'purchasing.bill.void');
  await expect(page.getByText(/masuk ke saldo supplier/)).toBeVisible();
  const reason = page.getByTestId('purchasing.voidBill.reason.field').first();
  await reason.fill('Salah supplier');
  await shoot(page, '07b-void-paid');
  // A reason written is not dropped unasked.
  await tap(page, 'purchasing.voidBill.back');
  await expect(page.getByTestId('purchasing.voidBill.discard.sheet')).toBeVisible();
  await shoot(page, '07c-void-leave');
  await tap(page, 'purchasing.voidBill.discard.cancel');
  await expect(reason).toHaveValue('Salah supplier');
  await page.getByText('Batalkan tagihan', { exact: true }).last().click();
  await expect(page.getByTestId('purchasing.bill.voided')).toBeVisible();
  const cancel = page.locator('[data-testid^="purchasing.bill.payment."][data-testid$=".void"]');
  await cancel.first().scrollIntoViewIfNeeded();
  await expect(cancel.first()).toBeVisible();
  await shoot(page, '08b-voided-paid');
});

test('paying what is left on an overdue bill, then cancelling that payment', async ({ page }) => {
  await openBills(page, 'Laci aksesoris');
  await showBills(page, 'overdue');
  const overdue = billWith(page, /INV\/\u2060?MP\/\u2060?2611(?!-)/);
  // The view already says it is late: no chip repeats it on each row.
  await expect(overdue).toContainText('Jatuh tempo');
  await expect(overdue).not.toContainText('Lewat jatuh tempo');
  await shoot(page, '09-overdue');
  await overdue.click();
  await expect(page.getByTestId('purchasing.bill.balance')).toContainText('540.000');
  await shoot(page, '10-bill-partly-paid');

  await tap(page, 'purchasing.bill.pay');
  const amount = page.getByTestId('purchasing.pay.amount.field').first();
  await expect(amount).toHaveValue('Rp\u00a0540.000');
  await amount.fill('600000');
  await expect(page.getByTestId('purchasing.pay.above')).toBeVisible();
  await page.getByTestId('purchasing.pay.source').getByText('Transfer BRI').click();
  await expect(page.getByTestId('purchasing.pay.reference').first()).toBeVisible();
  await shoot(page, '11-pay-above-bank');
  // A store with two drawers pays from either: the accessories drawer takes no reference.
  await page.getByTestId('purchasing.pay.source').getByText('Laci aksesoris').click();
  await expect(page.getByTestId('purchasing.pay.reference')).toHaveCount(0);
  await shoot(page, '11-pay-other-drawer');
  // More than that drawer holds: said under it with what to do, and not saved.
  await expect(page.getByTestId('purchasing.pay.short')).toContainText('Pilih sumber lain');
  await expect(page.getByTestId('purchasing.pay.primary')).toBeDisabled();
  await amount.fill('540000');
  await tap(page, 'purchasing.pay.source.cash');
  await expect(page.getByTestId('purchasing.pay.reference')).toHaveCount(0);
  await shoot(page, '12-pay-cash');
  await page.getByText('Bayar Rp\u00a0540.000', { exact: true }).last().click();

  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Pembayaran dicatat.',
  );
  await expect(page.getByTestId('purchasing.bill.stage')).toContainText('Lunas');
  await expect(page.getByTestId('purchasing.bill.pay')).toHaveCount(0);
  await shoot(page, '13-paid');

  await page
    .locator('[data-testid^="purchasing.bill.payment."][data-testid$=".void"]')
    .last()
    .click();
  await expect(page.getByText('Tulis alasan dulu.')).toBeVisible();
  await page.getByTestId('purchasing.voidPayment.reason.field').first().fill('Salah tagihan');
  await shoot(page, '14-void-payment');
  await page.getByText('Batalkan pembayaran', { exact: true }).last().click();

  await expect(page.getByTestId('toast').filter({ visible: true }).last()).toContainText(
    'Pembayaran dibatalkan.',
  );
  await expect(page.getByText('Dibatalkan: Salah tagihan')).toBeVisible();
  await expect(page.getByTestId('purchasing.bill.pay').first()).toBeVisible();
  await shoot(page, '15-payment-voided');
});

test('a store pays what it owes its Gudang from the Tagihan list', async ({ page }) => {
  await openBills(page);
  const gudang = page.locator('[data-testid^="purchasing.orders.gudang."]').first();
  // What came in, less the two LCDs sent back and what was paid.
  await expect(gudang).toContainText('Rp\u00a01.530.000');
  await shoot(page, '20-gudang-line');
  await gudang.click();
  await expect(page.getByTestId('purchasing.gudang.summary')).toBeVisible();
  await expect(page.getByTestId('purchasing.gudang.returned')).toContainText('Rp\u00a0640.000');
  await shoot(page, '21-gudang-account');
  const back = page.getByTestId('purchasing.gudang.arrival.gt-back-1');
  await back.scrollIntoViewIfNeeded();
  await expect(back).toContainText('Dikirim balik');
  await shoot(page, '21a-gudang-sent-back');
  await page.mouse.wheel(0, -4000);
  await tap(page, 'purchasing.gudang.pay');
  const amount = page.getByTestId('purchasing.gudangPay.amount.field').first();
  await amount.fill('100000');
  await tap(page, 'purchasing.gudangPay.source.cash');
  await shoot(page, '22-gudang-pay');
  await page.getByText('Bayar Rp\u00a0100.000', { exact: true }).last().click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toBeVisible();
  await expect(page.getByTestId('purchasing.gudang.summary')).toBeVisible();
  await shoot(page, '23-gudang-paid');
});

test('a part bought in packs: its Satuan beli, and a bill written in packs', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.stock');
  await page.getByTestId('inventory.list.search.field').first().fill('9D');
  await page.getByText('Tempered glass 9D Samsung Galaxy A14').first().click();
  await expect(page.getByTestId('inventory.part.pack')).toContainText('Pak isi 10');
  await page.getByTestId('inventory.part.pack').scrollIntoViewIfNeeded();
  await shoot(page, '09-part-pack');
  await tap(page, 'inventory.part.pack.edit');
  await expect(page.getByTestId('inventory.part.packSheet.size').first()).toBeVisible();
  await shoot(page, '10-pack-sheet');

  await openBills(page);
  await tap(page, 'purchasing.orders.newBill');
  await tap(page, 'purchasing.billForm.supplier.open');
  await tap(page, 'purchasing.supplierPick.sup-3');
  await tap(page, 'purchasing.billForm.addPart');
  await page.getByTestId('purchasing.pick.search.field').first().fill('9D');
  await page
    .locator('[data-testid^="purchasing.pick.choice."]')
    .filter({ hasText: 'Tempered glass 9D' })
    .first()
    .click();
  const unit = page.locator('[data-testid^="purchasing.billForm.line."][data-testid$=".unit"]');
  await expect(unit.first()).toBeVisible();
  const at = ((await unit.first().getAttribute('data-testid')) ?? '').replace(/\.unit$/, '');
  await tap(page, `${at}.qty.increase`);
  await tap(page, `${at}.qty.increase`);
  await page.getByTestId(`${at}.price.field`).first().fill('50000');
  await expect(page.getByTestId(`${at}.pieces`)).toHaveText('3 Pak = 30 pcs');
  await expect(page.getByTestId('purchasing.billForm.total')).toContainText('150.000');
  await page.getByTestId(`${at}.price.field`).first().scrollIntoViewIfNeeded();
  await shoot(page, '11-bill-in-packs');
  await page.getByText('Simpan tagihan', { exact: true }).last().click();

  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Tagihan dicatat.',
  );
  await expect(page.getByText('3 Pak × Rp 50.000 · 30 pcs').first()).toBeVisible();
  await shoot(page, '12-bill-recorded');
});
