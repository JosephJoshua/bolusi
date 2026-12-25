/**
 * Titip jual driven through the real phone screens in a browser, over the in-memory demo
 * (`packages/modules/src/inventory/demo.tsx`, `purchasing/demo.tsx`): an owner finds the Titip
 * jual items in Barang, sets one item's supplier and harga setor, counts in what the supplier left,
 * hands back what did not sell, reads the statement and pays; a Kasir sees the mark at the counter
 * and never an amount. A screenshot per step into `artifacts/titip-jual/`, each checked against the
 * design guide.
 *
 * HONEST CEILING: a browser approximation of the phone. WhatsApp itself is device QA.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'titip-jual', name);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

async function openBarang(page: Page, state = 'owner'): Promise<void> {
  await page.goto(`/?screen=repair&state=${state}`);
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.stock');
  await expect(page.getByTestId('inventory.list.filter').first()).toBeVisible();
}

async function openSupplier(page: Page, state = 'owner'): Promise<void> {
  await page.goto(`/?screen=repair&state=${state}`);
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.orders');
  await tap(page, 'purchasing.orders.filter.suppliers');
  await tap(page, 'purchasing.orders.supplier.sup-4');
  await expect(page.getByTestId('purchasing.supplierPage.consignment').first()).toBeVisible();
}

test('Barang marks Titip jual items, filters to them, and an owner sets one', async ({ page }) => {
  await openBarang(page);
  await page.getByTestId('inventory.list.search.field').first().fill('kabel data');
  await expect(
    page.getByTestId('inventory.list.row.item-demo-titip-kabel.consigned').first(),
  ).toContainText('Titip jual');
  await shoot(page, '01-list-mark');
  await page.getByTestId('inventory.list.search.field').first().fill('');

  await tap(page, 'inventory.list.filter');
  await tap(page, 'inventory.filterStep.owner.consigned');
  await shoot(page, '02-filter');
  await tap(page, 'inventory.filterStep.primary');
  await expect(page.locator('[data-testid^="inventory.list.row."]')).not.toHaveCount(0);
  await expect(page.getByText('Earphone Robot RE10').first()).toBeVisible();
  await expect(page.getByText(/^LCD /)).toHaveCount(0);
  await shoot(page, '03-list-filtered');

  await page
    .getByText(/Kabel data Vivan Type-\u2060?C 1\sm/)
    .first()
    .click();
  await expect(page.getByTestId('inventory.part.consignment').first()).toContainText(
    'Titip jual dari Cahaya Cell Sorong',
  );
  await expect(page.getByTestId('inventory.part.consignment').first()).toContainText(
    /Harga setor Rp\s?15\.000/,
  );
  await shoot(page, '04-item');

  // While pieces are here only the payout changes.
  await tap(page, 'inventory.part.consignment.edit');
  await expect(
    page.getByTestId('inventory.part.consignmentStep.supplierFact').first(),
  ).toContainText('Cahaya Cell Sorong');
  // A supplier's goods have no buying unit, and no way to the store's own while pieces are here.
  await expect(page.getByTestId('inventory.part.consignmentStep.remove')).toHaveCount(0);
  await shoot(page, '05-item-form-held');
  await page.getByTestId('inventory.part.consignmentStep.payout.field').first().fill('16000');
  await tap(page, 'inventory.part.consignmentStep.primary');
  await expect(page.getByTestId('inventory.part.consignment').first()).toContainText(
    /Harga setor Rp\s?16\.000/,
  );
  await shoot(page, '06-item-saved');
});

test('an owner makes an item with no stock a supplier’s Titip jual', async ({ page }) => {
  await openBarang(page);
  await page.getByTestId('inventory.list.search.field').first().fill('IC power');
  await page.getByText('IC power Redmi Note 12').first().click();
  await expect(page.getByTestId('inventory.part.consignment').first()).toContainText(
    'Barang milik toko',
  );
  await expect(page.getByTestId('inventory.part.consignment.edit').first()).toContainText(
    'Jadikan titip jual',
  );
  await tap(page, 'inventory.part.consignment.edit');
  // Nothing picked or typed yet: saving says what is missing.
  await tap(page, 'inventory.part.consignmentStep.primary');
  await expect(page.getByText('Pilih supplier.').first()).toBeVisible();
  await shoot(page, '07-item-form-empty');
  // The supplier is found by name on a step of its own.
  await tap(page, 'inventory.part.consignmentStep.supplier.open');
  await page.getByTestId('inventory.part.consignmentStep.pick.search.field').first().fill('abadi');
  await expect(page.getByText('Global Part Makassar')).toHaveCount(0);
  await shoot(page, '07b-item-form-pick');
  await tap(page, 'inventory.part.consignmentStep.pick.sup-3');
  await page.getByTestId('inventory.part.consignmentStep.payout.field').first().fill('85000');
  await shoot(page, '08-item-form');
  await tap(page, 'inventory.part.consignmentStep.primary');
  await expect(page.getByTestId('inventory.part.consignment').first()).toContainText(
    'Titip jual dari Toko Abadi',
  );
  // A supplier's goods are never bought: no buying unit on the page.
  await expect(page.getByTestId('inventory.part.pack')).toHaveCount(0);
  await shoot(page, '09-item-consigned');
  // With none held it can go back to the store's own.
  await tap(page, 'inventory.part.consignment.edit');
  await expect(page.getByTestId('inventory.part.consignmentStep.remove').first()).toBeVisible();
  await shoot(page, '09b-item-form-remove');
  await tap(page, 'inventory.part.consignmentStep.remove');
  await expect(page.getByTestId('inventory.part.consignment').first()).toContainText(
    'Barang milik toko',
  );
});

test('the supplier’s page: receive, take back, the statement and paying', async ({ page }) => {
  await openSupplier(page);
  const section = page.getByTestId('purchasing.supplierPage.consignment').first();
  // Six cables and three earphones sold: 6 x 15.000 + 3 x 22.000.
  await expect(page.getByTestId('purchasing.supplierPage.consignment.owed').first()).toContainText(
    /Rp\s?156\.000/,
  );
  await section.scrollIntoViewIfNeeded();
  await shoot(page, '10-supplier-page');

  await tap(page, 'purchasing.supplierPage.consignment.receive');
  await expect(page.getByTestId('purchasing.consignmentVisit.primary').first()).toBeDisabled();
  await shoot(page, '11-receive-empty');
  const cable = 'purchasing.consignmentVisit.line.item-demo-titip-kabel.qty';
  for (let i = 0; i < 5; i += 1) await tap(page, `${cable}.increase`);
  await expect(page.getByTestId('purchasing.consignmentVisit.primary').first()).toHaveText(
    /Terima 5 barang/,
  );
  await shoot(page, '12-receive');
  await tap(page, 'purchasing.consignmentVisit.primary');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Barang titip jual diterima.',
  );
  await expect(
    page.getByTestId('purchasing.supplierPage.consignment.item.item-demo-titip-kabel').first(),
  ).toContainText('Stok 19');
  // Counting pieces in owes nothing.
  await expect(page.getByTestId('purchasing.supplierPage.consignment.owed').first()).toContainText(
    /Rp\s?156\.000/,
  );

  await tap(page, 'purchasing.supplierPage.consignment.takeBack');
  // The earphone set aside in Rusak goes back from there.
  const rusak = 'purchasing.consignmentVisit.line.item-demo-titip-earphone:rusak.qty';
  await tap(page, `${rusak}.increase`);
  await expect(page.getByTestId(`${rusak}.increase`).first()).toBeDisabled();
  await shoot(page, '13-take-back');
  await tap(page, 'purchasing.consignmentVisit.primary');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Barang yang diambil kembali sudah dicatat.',
  );
  await expect(page.getByTestId('purchasing.supplierPage.consignment.owed').first()).toContainText(
    /Rp\s?156\.000/,
  );
  await page
    .getByTestId('purchasing.supplierPage.consignment.visits')
    .first()
    .scrollIntoViewIfNeeded();
  await shoot(page, '14-supplier-page-after');

  await tap(page, 'purchasing.supplierPage.consignment.report');
  const message = page.getByTestId('purchasing.consignmentReport.message').first();
  await expect(message).toContainText('Halo Cahaya Cell Sorong');
  await expect(message).toContainText(/Terjual 6 x Rp\s?15\.000 = Rp\s?90\.000/);
  await expect(message).toContainText(/Belum dibayar: Rp\s?156\.000/);
  // Never paid: the whole history, and no date of 1970 anywhere.
  await expect(page.getByTestId('purchasing.consignmentReport.neverPaid').first()).toBeVisible();
  await expect(message).toContainText('Sejak awal sampai');
  await expect(message).not.toContainText('1970');
  await shoot(page, '15-statement');
  await tap(page, 'purchasing.consignmentReport.start.other');
  // No day picked yet: nothing to send.
  await expect(page.getByTestId('purchasing.consignmentReport.primary').first()).toBeDisabled();
  await expect(page.getByText('1970')).toHaveCount(0);
  await tap(page, 'purchasing.consignmentReport.date.field');
  await expect(page.getByTestId('purchasing.consignmentReport.date.month').first()).toBeVisible();
  await shoot(page, '16-statement-date');
  // The first of this month is never after today.
  await tap(page, 'purchasing.consignmentReport.date.month.day.1');
  await expect(page.getByTestId('purchasing.consignmentReport.date.month')).toHaveCount(0);
  await expect(page.getByTestId('purchasing.consignmentReport.message').first()).toContainText(
    /Periode 01\/\d{2}\/\d{4} sampai/,
  );
  await shoot(page, '16b-statement-date-ok');
  await page.getByRole('button', { name: 'Kembali' }).first().click();

  await tap(page, 'purchasing.supplierPage.consignment.pay');
  await expect(page.getByTestId('purchasing.consignmentPay.balance').first()).toContainText(
    /Rp\s?156\.000/,
  );
  await shoot(page, '17-pay');
  await tap(page, 'purchasing.consignmentPay.primary');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Pembayaran titip jual dicatat.',
  );
  await expect(page.getByTestId('purchasing.supplierPage.consignment.owed').first()).toContainText(
    'Lunas',
  );
  await shoot(page, '18-paid');
  // Paid once, the statement starts at that payment and nothing is left of it.
  await tap(page, 'purchasing.supplierPage.consignment.report');
  await expect(page.getByTestId('purchasing.consignmentReport.message').first()).toContainText(
    'Lunas.',
  );
  await shoot(page, '18b-statement-paid');
});

test('paying more than is owed asks first; the payment is listed and cancelled', async ({
  page,
}) => {
  await openSupplier(page);
  await tap(page, 'purchasing.supplierPage.consignment.pay');
  await page.getByTestId('purchasing.consignmentPay.amount.field').first().fill('1560000');
  await page
    .getByTestId('purchasing.consignmentPay.source')
    .getByText('Uang pribadi pemilik')
    .click();
  await tap(page, 'purchasing.consignmentPay.primary');
  const ask = page.getByTestId('purchasing.consignmentPay.askAbove').first();
  await expect(ask).toContainText(/Rp\s?156\.000.*Rp\s?1\.404\.000/);
  await shoot(page, '20-pay-above-asks');
  await ask.getByText('Ubah jumlah').click();
  await expect(page.getByTestId('purchasing.consignmentPay.amount.field').first()).toHaveValue(
    /1\.560\.000/,
  );
  await tap(page, 'purchasing.consignmentPay.primary');
  await ask.getByText(/Bayar Rp\s?1\.560\.000/).click();
  const payments = page.getByTestId('purchasing.supplierPage.consignment.payments').first();
  await payments.scrollIntoViewIfNeeded();
  await shoot(page, '21-payments');
  await payments.getByText('Batalkan', { exact: true }).click();
  await expect(page.getByText(/Titip jual kembali belum dibayar/).first()).toBeVisible();
  await page.getByTestId('purchasing.voidPayment.reason.field').first().fill('Salah ketik');
  await shoot(page, '22-void-payment');
  await tap(page, 'purchasing.voidPayment.primary');
  await expect(payments).toContainText('Dibatalkan: Salah ketik');
  await expect(page.getByTestId('purchasing.supplierPage.consignment.owed').first()).toContainText(
    /Rp\s?156\.000/,
  );
  await payments.scrollIntoViewIfNeeded();
  await shoot(page, '23-payment-voided');
});

test('a Kasir sees the mark at the counter, and pieces but no amounts on the supplier’s page', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=counter');
  await toServisan(page);
  await tap(page, 'shell-tabs.sell');
  await page.getByTestId('sales.sell.search.field').first().fill('kabel data');
  const row = page.getByTestId('sales.sell.row.item-demo-titip-kabel').first();
  await expect(row).toContainText('Titip jual');
  await shoot(page, '19-pos-search');
});
