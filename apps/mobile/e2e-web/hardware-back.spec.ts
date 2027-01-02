/**
 * The phone's own back button on half-filled steps: it does what the header's back does. Typed work
 * asks before it goes, a picker closes to the form it was opened from, an untouched step just closes.
 * Screenshots go to `artifacts/<project>/hardware-back/`.
 *
 * HONEST CEILING: the browser has no back button; the app's own handler is called (shell.ts).
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { pressHardwareBack as back, withHardwareBack } from './shell.js';

const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const field = (page: Page, testID: string) => page.getByTestId(`${testID}.field`).first();
const at = (page: Page, testID: string) => page.getByTestId(testID).filter({ visible: true });
const shoot = (page: Page, name: string) => check(page, 'hardware-back', name);

/** Back asks, "Lanjutkan mengisi" keeps the step, and the second time it is left. */
async function asksThenLeaves(page: Page, step: string, shot: string): Promise<void> {
  const sheet = at(page, `${step}.discard.sheet`);
  await back(page);
  await expect(sheet).toBeVisible();
  await shoot(page, shot);
  await tap(page, `${step}.discard.cancel`);
  await expect(at(page, step)).toBeVisible();
  await back(page);
  await tap(page, `${step}.discard.confirm`);
  await expect(at(page, step)).toHaveCount(0);
}

async function open(page: Page, state = 'owner'): Promise<void> {
  await withHardwareBack(page);
  await page.goto(`/?screen=repair&state=${state}`);
  await expect(page.getByTestId('shell-tabs.items').first()).toBeVisible();
}

async function openStock(page: Page, search: string): Promise<void> {
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.stock');
  await field(page, 'inventory.list.search').fill(search);
}

async function openCustomer(page: Page): Promise<void> {
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sell.sections.customers');
  await field(page, 'sales.customers.search').fill('yohanis');
  await page
    .getByTestId(/^sales\.customers\.row\./)
    .first()
    .click();
}

test('a kasbon being given in Tim asks, and back stays in Tim', async ({ page }) => {
  await open(page);
  await page.getByTestId('ui.avatarButton').filter({ visible: true }).first().click();
  await tap(page, 'account-menu-team');
  await tap(page, 'team.sections.pay');
  await tap(page, 'pay.list.giveKasbon');
  await tap(page, 'pay.kasbon.person.u-maria');
  await field(page, 'pay.kasbon.amount').fill('100000');
  await asksThenLeaves(page, 'pay.kasbon', 'kasbon');
  await expect(at(page, 'pay.list')).toBeVisible();
  // From the list, back leaves Tim for where it was opened.
  await back(page);
  await expect(at(page, 'pay.list')).toHaveCount(0);
});

test('a part nobody counted closes at once; a counted 0 asks', async ({ page }) => {
  await open(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.opname');
  await page.locator('[data-testid^="inventory.opname.row."]').first().click();
  await tap(page, 'inventory.opname.detail.count');
  const part = 'inventory.opname.countPart';
  const uncounted = page.locator('[data-testid^="inventory.opname.count.line."]').first();
  await uncounted.click();
  await expect(at(page, `${part}.none`)).toBeVisible();
  await back(page);
  await expect(at(page, 'inventory.opname.count')).toBeVisible();
  await uncounted.click();
  await tap(page, `${part}.none`);
  await asksThenLeaves(page, part, 'count-none');
});

test('the supplier picker of Titip jual closes to the form, which then asks', async ({ page }) => {
  await open(page);
  await openStock(page, 'IC power');
  await page.getByText('IC power Redmi Note 12').first().click();
  await tap(page, 'inventory.part.consignment.edit');
  const step = 'inventory.part.consignmentStep';
  await field(page, `${step}.payout`).fill('15000');
  await tap(page, `${step}.supplier.open`);
  await expect(at(page, `${step}.pick`)).toBeVisible();
  await back(page);
  await expect(at(page, `${step}.pick`)).toHaveCount(0);
  await expect(field(page, `${step}.payout`)).toHaveValue('15.000');
  await asksThenLeaves(page, step, 'consignment');
});

test('on a tablet another item asks before it replaces a half-filled Titip jual', async ({
  page,
  fontScale,
}) => {
  test.skip(fontScale > 1, 'one screen at a time at this text size');
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await openStock(page, 'power');
  await page.getByText('IC power Redmi Note 12').first().click();
  await tap(page, 'inventory.part.consignment.edit');
  const step = 'inventory.part.consignmentStep';
  await field(page, `${step}.payout`).fill('15000');
  // Also with the picker open: it closes, and the question stands on the form it is about.
  await tap(page, `${step}.supplier.open`);
  const other = page
    .locator('[data-testid^="inventory.list.row."]')
    .filter({ hasNotText: 'IC power Redmi Note 12' })
    .first();
  await other.click();
  await expect(at(page, `${step}.discard.sheet`)).toBeVisible();
  await shoot(page, 'tablet-row');
  await tap(page, `${step}.discard.confirm`);
  await expect(at(page, step)).toHaveCount(0);
  await expect(at(page, 'inventory.part')).toBeVisible();
  await expect(at(page, 'inventory.part')).not.toContainText('IC power Redmi Note 12');
});

test('a KTP read over a Titipan asks for itself and leaves the Titipan as it was', async ({
  page,
}) => {
  await open(page, 'counter');
  await openCustomer(page);
  await tap(page, 'sales.customers.page.deposit.take');
  const step = 'sales.customers.depositTake';
  await tap(page, `${step}.pay.line0.method.cash`);
  await field(page, `${step}.pay.line0.amount`).fill('200000');
  await tap(page, `${step}.ktp`);
  await expect(field(page, `${step}.ktpStep.name`)).toHaveValue('YOHANIS CONTOH');
  await asksThenLeaves(page, `${step}.ktpStep`, 'ktp');
  await expect(field(page, `${step}.pay.line0.amount`)).toHaveValue('200.000');
  await asksThenLeaves(page, step, 'deposit');
});

test('taking back a sale asks once something is filled in, and what is dropped is gone', async ({
  page,
}) => {
  await open(page);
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
  const sale = 'sales.history.sale';
  await tap(page, `${sale}.more.open`);
  await tap(page, `${sale}.more.cancel`);
  await back(page);
  await tap(page, `${sale}.more.open`);
  await tap(page, `${sale}.more.cancel`);
  await field(page, `${sale}.cancel.reason`).fill('Salah barang');
  await asksThenLeaves(page, `${sale}.cancel`, 'cancel-sale');
  await tap(page, `${sale}.more.open`);
  await tap(page, `${sale}.more.cancel`);
  await expect(field(page, `${sale}.cancel.reason`)).toHaveValue('');
  await back(page);

  // A piece picked and put back again is nothing to lose.
  await tap(page, `${sale}.returnOpen`);
  await page.locator('[data-testid$=".qty.increase"]').first().click();
  await page.locator('[data-testid$=".qty.decrease"]').first().click();
  await back(page);
  await tap(page, `${sale}.returnOpen`);
  await page.locator('[data-testid$=".qty.increase"]').first().click();
  await asksThenLeaves(page, `${sale}.return`, 'return-sale');
});

test('a nota photographed while receiving asks; the part picker over it only closes', async ({
  page,
}) => {
  await open(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.orders');
  await page
    .locator('[data-testid^="purchasing.orders.row."]')
    .filter({ hasText: 'Mitra Ponsel' })
    .filter({ hasText: 'Dipesan' })
    .first()
    .click();
  await tap(page, 'purchasing.order.receive');
  const step = 'purchasing.receive';
  await tap(page, `${step}.nota.take`);
  await tap(page, `${step}.nota.row.2.part`);
  await expect(at(page, `${step}.nota.pick`)).toBeVisible();
  await back(page);
  await expect(at(page, `${step}.nota.pick`)).toHaveCount(0);
  await asksThenLeaves(page, step, 'receive-nota');
});

test('a customer started from the search asks only once something is typed', async ({ page }) => {
  await open(page, 'counter');
  await tap(page, 'shell-tabs.sell');
  await tap(page, 'sales.sell.customer');
  await field(page, 'sales.sell.customer.search').fill('Yakobus');
  await tap(page, 'sales.sell.customer.add');
  const step = 'sales.sell.customer.new';
  await expect(field(page, `${step}.name`)).toHaveValue('Yakobus');
  await back(page);
  await expect(at(page, step)).toHaveCount(0);
  await tap(page, 'sales.sell.customer.add');
  await field(page, `${step}.phone`).fill('0812');
  await asksThenLeaves(page, step, 'new-customer');
});

test('an Olsera file read asks before its preview is left', async ({ page }) => {
  await open(page);
  await tap(page, 'shell-tabs.items');
  await tap(page, 'items.sections.stock');
  await tap(page, 'inventory.list.add');
  await tap(page, 'inventory.form.olsera');
  await tap(page, 'inventory.olsera.primary');
  await tap(page, 'inventory.olsera.categories.edit');
  await back(page);
  await expect(at(page, 'inventory.olsera.preview')).toBeVisible();
  await asksThenLeaves(page, 'inventory.olsera', 'olsera');
});

test('a tapped notification asks before it takes a half-given kasbon, and closes Cari', async ({
  page,
}) => {
  const notification = () =>
    page.evaluate(() =>
      window.dispatchEvent(
        new CustomEvent('demo-tap', {
          detail: { category: 'part', route: 'servisan', params: { ticketId: 't-8' } },
        }),
      ),
    );
  await open(page);
  await page.getByTestId('ui.avatarButton').filter({ visible: true }).first().click();
  await tap(page, 'account-menu-team');
  await tap(page, 'team.sections.pay');
  await tap(page, 'pay.list.giveKasbon');
  await tap(page, 'pay.kasbon.person.u-maria');
  await field(page, 'pay.kasbon.amount').fill('100000');
  await notification();
  await expect(at(page, 'pay.kasbon.discard.sheet')).toBeVisible();
  await shoot(page, 'notification');
  await tap(page, 'pay.kasbon.discard.cancel');
  await expect(field(page, 'pay.kasbon.amount')).toHaveValue('100.000');
  await notification();
  await tap(page, 'pay.kasbon.discard.confirm');
  await expect(at(page, 'repair.ticket')).toBeVisible();

  await back(page);
  await at(page, 'everywhere.open').first().click();
  await notification();
  await expect(at(page, 'repair.ticket')).toBeVisible();
  await expect(page.getByTestId('everywhere')).toHaveCount(0);
});
