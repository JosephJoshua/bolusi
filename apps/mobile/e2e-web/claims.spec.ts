/**
 * Supplier warranty claims driven through the real phone screens in a browser, over the in-memory
 * demo: why a part broke is asked wherever it goes into Rusak, a supplier's warranty days, the
 * "Siap diklaim" list and the return it starts, how a return travels, and the reminders in Perlu
 * dicek. A screenshot per step into `artifacts/claims/`, each checked against the design guide.
 *
 * HONEST CEILING: a browser approximation of the phone. The camera and WhatsApp are device QA.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { addDrawer, readKind, toServisan } from './shell.js';

// The demo's own clock: deadlines are days from it, so the page reads the same day.
const DEMO_NOW = Date.UTC(2026, 6, 21, 3, 0, 0);

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: DEMO_NOW });
});

const shoot = (page: Page, name: string) => check(page, 'claims', name);

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

async function openReturns(page: Page, drawer?: string): Promise<void> {
  await page.goto('/?screen=repair&state=owner');
  if (drawer !== undefined) await addDrawer(page, drawer);
  else await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.orders');
  // Bringing the chip into view scrolls its row, and a press during a scroll does not count.
  await expect(async () => {
    await tap(page, 'purchasing.orders.filter.returns');
    await expect(page.getByTestId('purchasing.orders.claims')).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

test('a part put back damaged asks whose fault it was', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.parts.take');
  await page.locator('[data-testid^="inventory.take.choice."]').last().click();
  await page.getByText('Ambil sparepart', { exact: true }).last().click();
  await page.locator('[data-testid^="repair.ticket.parts.putBack."]').first().click();
  await page.getByTestId('inventory.putBack.condition').getByText('Rusak', { exact: true }).click();
  await page.getByTestId('inventory.putBack.note.field').first().fill('Layar bergaris');
  await expect(page.getByText('Pilih penyebab rusak dulu.').first()).toBeVisible();
  await shoot(page, '01-putback-cause-empty');
  await tap(page, 'inventory.putBack.cause.supplier');
  await expect(page.getByText('Pilih penyebab rusak dulu.')).toHaveCount(0);
  await shoot(page, '02-putback-cause-supplier');
  await page.getByText('Kembalikan', { exact: true }).last().click();
  await expect(page.getByTestId('repair.ticket.parts')).toBeVisible();
});

test('moving stock to Rusak asks whose fault it was', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.stock');
  await page.locator('[data-testid^="inventory.list.row."]').first().click();
  await tap(page, 'inventory.part.toRusak');
  await expect(page.getByTestId('inventory.rusakStep.cause')).toBeVisible();
  // The button waits, saying what is missing: first the cause, then the reason.
  await expect(page.getByText('Pilih penyebab rusak dulu.').first()).toBeVisible();
  await shoot(page, '03-to-rusak-cause-empty');
  await tap(page, 'inventory.rusakStep.cause.store');
  await expect(page.getByText('Tulis alasan dulu.').first()).toBeVisible();
  await page.getByTestId('inventory.rusakStep.note.field').first().fill('Jatuh saat dipasang');
  await expect(page.getByText('Tulis alasan dulu.')).toHaveCount(0);
  await shoot(page, '04-to-rusak-cause-store');
});

test('a supplier’s warranty days, and a part’s own', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.orders');
  await tap(page, 'purchasing.orders.filter.suppliers');
  await tap(page, 'purchasing.orders.supplier.sup-1');
  await shoot(page, '05-supplier-page');
  await tap(page, 'purchasing.supplierPage.edit');
  const days = page.getByTestId('purchasing.supplierForm.warranty.field').first();
  await days.scrollIntoViewIfNeeded();
  await days.fill('45');
  await shoot(page, '06-supplier-warranty-days');

  // The part's own days show on its page in Stok, opened outside Belanja.
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.stock');
  await page.getByTestId('inventory.list.search.field').first().fill('IC power');
  // The rows move up as the search narrows, so the tap waits until only its row is left.
  await expect(page.getByRole('button', { name: /Stok: / })).toHaveCount(1);
  await page.getByText('IC power Redmi Note 12').first().click();
  const warranty = page.getByTestId('inventory.part.supplierWarranty').first();
  await warranty.scrollIntoViewIfNeeded();
  await expect(warranty).toContainText('Garansi supplier');
  await shoot(page, '06b-part-warranty');
});

test('Siap diklaim makes a return for a supplier, and the return says how it travels', async ({
  page,
}) => {
  await openReturns(page);
  await shoot(page, '07-returns-with-claims');
  await tap(page, 'purchasing.orders.claims.sup-1');
  await expect(page.getByTestId('purchasing.claims.summary')).toBeVisible();
  await shoot(page, '08-claims-supplier');
  await tap(page, 'purchasing.claims.send');
  await expect(page.getByText('Klaim garansi').first()).toBeVisible();
  await shoot(page, '09-return-prefilled');
});

test('Lihat semua lists every supplier, those past their warranty last and saying so', async ({
  page,
}) => {
  await openReturns(page);
  await tap(page, 'purchasing.orders.claims.all');
  const list = page.getByTestId('purchasing.claimList.rows');
  await expect(list).toBeVisible();
  await shoot(page, '15-claims-all');
  await list.getByText('Lewat garansi').first().click();
  await expect(page.getByTestId('purchasing.claims.late')).toContainText('sudah lewat');
  await shoot(page, '16-claims-late');
});

test('a new return pays its shipping from either drawer, with the resi', async ({ page }) => {
  await openReturns(page, 'Laci aksesoris');
  await tap(page, 'purchasing.orders.claims.sup-1');
  await tap(page, 'purchasing.claims.send');
  await page.getByText('Kirim retur', { exact: true }).last().click();
  await tap(page, 'purchasing.return.shipping.edit');
  await page.getByTestId('purchasing.shipping.courier.field').first().fill('JNE');
  await page.getByTestId('purchasing.shipping.resi.field').first().fill('JP5520193847');
  const cost = page.getByTestId('purchasing.shipping.cost.field').first();
  await cost.scrollIntoViewIfNeeded();
  await cost.fill('45000');
  await expect(page.getByTestId('purchasing.shipping.drawer')).toBeVisible();
  // Money out of a drawer needs the resi's photo before anything else.
  await expect(page.getByText('Ambil foto resi sebagai bukti ongkir.').first()).toBeVisible();
  await shoot(page, '17-shipping-pay-needs-photo');
  await tap(page, 'purchasing.shipping.photo');
  await page.getByTestId('purchasing.shipping.drawer').getByText('Laci aksesoris').click();
  await shoot(page, '18-shipping-pay-other-drawer');
});

test('a return keeps its courier, resi and shipping cost', async ({ page }) => {
  await openReturns(page);
  const row = page
    .locator('[data-testid^="purchasing.orders.return."]')
    .filter({ hasText: /0001/ })
    .first();
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await row.click();
  const shipping = page.getByTestId('purchasing.return.shipping');
  await shipping.scrollIntoViewIfNeeded();
  await expect(shipping).toContainText('JNE');
  await shoot(page, '10-return-shipping');
  await tap(page, 'purchasing.return.shipping.edit');
  await expect(page.getByTestId('purchasing.shipping.courier.field').first()).toBeVisible();
  await shoot(page, '11-shipping-step');
});

test('Perlu dicek reminds of claims running out and returns not answered', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('attention')).toBeVisible();
  await readKind(page, 'claimSoon', 'Klaim garansi supplier');
  await expect(page.getByTestId('attention.claimSoons')).toBeVisible();
  await shoot(page, '12-attention-claim-soon');
  // A row opens its supplier's parts, and back returns to the list.
  await page
    .getByTestId('attention.claimSoons')
    .locator('[data-testid^="attention.claimSoon."]')
    .first()
    .click();
  await expect(page.getByTestId('purchasing.claims.summary')).toBeVisible();
  await shoot(page, '12b-claims-of-supplier');
  await page
    .getByTestId('purchasing.claims')
    .getByRole('button', { name: 'Kembali' })
    .first()
    .click();
  await expect(page.getByTestId('attention.claimSoons')).toBeVisible();
  await readKind(page, 'unanswered', 'Retur belum dijawab');
  const waiting = page.getByTestId('attention.unanswereds');
  await shoot(page, '13-attention-unanswered');
  await waiting.locator('[data-testid^="attention.unanswered."]').first().click();
  await expect(page.getByTestId('purchasing.return.stage')).toContainText('Di supplier');
});

test('the owner changes why a part broke in Perlu dicek, and may take it back', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await expect(page.getByTestId('attention')).toBeVisible();
  await readKind(page, 'rusak', 'Barang rusak');
  const section = page.getByTestId('attention.intoRusaks');
  await section.locator('[data-testid^="attention.intoRusak."]').first().click();
  const open = page.getByTestId('attention.intoRusaks.open');
  await expect(open).toBeVisible();
  // This one was set aside before causes were asked: a first answer has nothing to go back to.
  await tap(page, 'attention.intoRusaks.open.cause.supplier');
  await expect(page.getByText('Penyebab rusak diubah.').first()).toBeVisible();
  await expect(page.getByText('Batalkan', { exact: true })).toHaveCount(0);
  // A change of a cause already given can be taken back.
  await tap(page, 'attention.intoRusaks.open.cause.store');
  // The sheet covers the screen's dock, so it shows the note itself.
  const undo = page.getByTestId('attention.intoRusaks.open.toast').getByTestId('toast.action');
  await expect(undo).toBeVisible();
  await shoot(page, '14-attention-into-rusak-cause');
  await undo.click();
  await expect(page.getByTestId('attention.intoRusaks.open.toast')).toHaveCount(0);
  // The picker is back on the supplier: picking it again changes nothing, so nothing is said.
  await tap(page, 'attention.intoRusaks.open.cause.supplier');
  await expect(page.getByText('Penyebab rusak diubah.')).toHaveCount(0);
});
