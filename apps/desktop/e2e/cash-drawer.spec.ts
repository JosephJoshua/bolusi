// The cash drawer wired to the receipt printer opens for cash a customer pays (a sale, a servisan,
// Titipan) and for cash given back, once each, and for nothing else: not another way of paying, not
// a reprint, not with the setting off.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { navButton, toBoard } from './sidebar.js';

const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

async function launch(): Promise<Page> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: dataDir };
  const args = [
    '--no-sandbox',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
  ];
  app = await electron.launch(
    INSTALLED === undefined
      ? { args: [...args, `${import.meta.dirname}/..`], env }
      : { executablePath: INSTALLED, args, env },
  );
  // Its window is up only once the app has set its own printer handlers, so they can be replaced.
  const page = await app.firstWindow();
  // A receipt printer stands in: it takes every job and keeps its name.
  await app.evaluate(({ ipcMain }) => {
    const jobs: string[] = [];
    (globalThis as { receiptJobs?: string[] }).receiptJobs = jobs;
    ipcMain.removeHandler('printers:list');
    ipcMain.handle('printers:list', () => [{ name: 'XP-Q80A', displayName: 'Xprinter XP-Q80A' }]);
    for (const channel of ['printers:receipt', 'printers:drawer']) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (_event, _bytes, jobName: string) => {
        jobs.push(jobName);
        return { ok: true };
      });
    }
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await toBoard(page);
  // An installed app keeps this PC's settings from one run to the next: each test starts with it off.
  await page.evaluate(() =>
    (
      window as unknown as {
        bolusi: { printers: { setOpensDrawer(on: boolean): Promise<void> } };
      }
    ).bolusi.printers.setOpensDrawer(false),
  );
  return page;
}

const jobs = (): Promise<string[]> =>
  app.evaluate(() => (globalThis as { receiptJobs?: string[] }).receiptJobs ?? []);

async function turnOn(page: Page): Promise<void> {
  await page.getByTestId('nav.settings').click();
  await page.getByTestId('desktop.settings.nav.computer').click();
  await page.getByTestId('sales.desk.receiptPrinter').getByText('Xprinter XP-Q80A').click();
  const drawer = page.getByTestId('sales.desk.receiptPrinter.drawer');
  await drawer.click();
  await expect(drawer).toHaveAttribute('aria-checked', 'true');
}

async function sell(page: Page, method: string): Promise<void> {
  await page.keyboard.press('Alt+2');
  await page.getByTestId('sales.desk.sell.search').fill('tempered');
  await page.getByTestId('sales.desk.sell.row.item-36.add').click();
  await page
    .getByTestId('sales.desk.sell.cart.pay.line0.methods')
    .getByText(method, { exact: true })
    .click();
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('sales.desk.sell.cart.done')).toBeVisible();
}

test('a cash sale opens the drawer once it is turned on in Settings, and nothing else does', async () => {
  const page = await launch();
  await sell(page, 'Tunai');

  await page.getByTestId('nav.settings').click();
  await page.getByTestId('desktop.settings.nav.computer').click();
  const drawer = page.getByTestId('sales.desk.receiptPrinter.drawer');
  await page.getByTestId('sales.desk.receiptPrinter').getByText('Xprinter XP-Q80A').click();
  await expect(drawer).toHaveAttribute('aria-checked', 'false');
  await drawer.click();
  await expect(drawer).toHaveAttribute('aria-checked', 'true');
  // The sale before it was turned on opened nothing.
  expect(await jobs()).toEqual([]);

  await sell(page, 'Tunai');
  await expect.poll(jobs).toEqual(['Buka laci kas']);
  await page.getByTestId('sales.desk.sell.cart.print').click();
  await expect.poll(jobs).toEqual(['Buka laci kas', expect.stringMatching(/^Struk /)]);
  await page.getByTestId('sales.desk.sell.cart.print').click();
  await expect.poll(async () => (await jobs()).length).toBe(3);

  await page.getByTestId('sales.desk.sell.cart.new').click();
  await sell(page, 'Transfer');
  await page.waitForTimeout(300);
  expect((await jobs()).filter((name) => name === 'Buka laci kas')).toHaveLength(1);
});

test('the drawer opens when a sale gives its cash back: a return, a swap for less, a cancel', async () => {
  const page = await launch();
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await turnOn(page);
  const opened = async () => (await jobs()).filter((name) => name === 'Buka laci kas').length;
  const sale = 'sales.desk.history.sale';
  const openSold = async (action: string): Promise<void> => {
    await page.getByTestId('sales.desk.sell.cart.new').click();
    await navButton(page, 'Riwayat penjualan').first().click();
    await page.getByTestId('sales.desk.history.table').getByRole('row').nth(1).click();
    await page.getByTestId(`${sale}.more`).click();
    await page.getByRole('menuitem', { name: action }).click();
  };
  const pickOne = (form: string) =>
    page
      .locator(`[data-testid^="${sale}.${form}.line."][data-testid$=".qty.increase"]`)
      .first()
      .click();

  // ── A return ─────────────────────────────────────────────────────────────────────────────────
  await sell(page, 'Tunai');
  await expect.poll(opened).toBe(1);
  await openSold('Retur barang');
  await pickOne('return');
  await page.getByTestId(`${sale}.return.reason`).fill('Salah ukuran');
  await page.getByTestId(`${sale}.return.primary`).click();
  expect(await opened()).toBe(1);
  await page.getByTestId(`${sale}.return.confirm.confirm`).click();
  await expect.poll(opened).toBe(2);

  // ── A cancel ─────────────────────────────────────────────────────────────────────────────────
  await sell(page, 'Tunai');
  await expect.poll(opened).toBe(3);
  await openSold('Batalkan penjualan');
  await page.getByTestId(`${sale}.cancel.reason`).fill('Salah barang');
  await page.getByTestId(`${sale}.cancel.primary`).click();
  await expect.poll(opened).toBe(4);

  // ── A swap for goods worth less ──────────────────────────────────────────────────────────────
  await sell(page, 'Tunai');
  await expect.poll(opened).toBe(5);
  await openSold('Tukar barang');
  await pickOne('exchange');
  await page.getByTestId(`${sale}.exchange.reason`).fill('Salah tipe HP');
  await page.getByTestId(`${sale}.exchange.primary`).click();
  await page.getByTestId('sales.desk.sell.search').fill('vivan');
  await page.getByTestId('sales.desk.sell.row.item-demo-titip-kabel.add').click();
  await page.getByTestId('sales.desk.sell.cart.save').click();
  await expect(page.getByTestId('sales.desk.sell.cart.done')).toBeVisible();
  await expect.poll(opened).toBe(6);
  await page.waitForTimeout(300);
  expect(await opened()).toBe(6);
});

test('the drawer opens when Titipan is left and given back in cash, not by transfer', async () => {
  const page = await launch();
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await turnOn(page);
  const leaveAndGiveBack = async (method: string): Promise<void> => {
    await page.getByTestId('sales.desk.customers.pane.deposit.take').click();
    await page
      .getByTestId('sales.desk.deposit.pay.line0.methods')
      .getByText(method, { exact: true })
      .click();
    await page.getByTestId('sales.desk.deposit.pay.line0.amount').fill('200000');
    await page.getByRole('button', { name: 'Simpan titipan Rp 200.000' }).click();
    await page.getByTestId('sales.desk.proof.done').click();
    await expect(page.getByTestId('sales.desk.deposit')).toHaveCount(0);
    await page.getByTestId('sales.desk.customers.pane.deposit.back').click();
    const refund = page.getByTestId('money.desk.refund');
    // Given back through the very account it came in by, which is named.
    await refund
      .getByText(method === 'Transfer' ? 'Transfer BRI' : method, { exact: true })
      .click();
    await page.getByTestId('money.desk.refund.amount').fill('200000');
    await page.getByTestId('money.desk.refund.reason').fill('Diambil pelanggan');
    await page.getByTestId('money.desk.refund.submit').click();
    await page.getByTestId('money.desk.refund.confirm.confirm').click();
    await expect(refund).toHaveCount(0);
    await page.getByTestId('sales.desk.proof.done').click();
  };

  await page.keyboard.press('Alt+2');
  await page.getByTestId('nav.customers').click();
  await page.getByTestId('sales.desk.customers.search').fill('yulianus');
  await page.getByTestId('sales.desk.customers.table').getByRole('row').nth(1).click();
  await leaveAndGiveBack('Transfer');
  await page.waitForTimeout(300);
  expect(await jobs()).toEqual([]);
  await leaveAndGiveBack('Tunai');
  await expect.poll(jobs).toEqual(['Buka laci kas', 'Buka laci kas']);
});

test('the drawer opens for a cash DP, at intake or later, and not for an intake without one', async () => {
  test.slow();
  const page = await launch();
  await turnOn(page);
  const intake = async (name: string, downPayment: string | null): Promise<void> => {
    await page.getByTestId('nav.repair').click();
    await page.keyboard.press('F2');
    const field = (id: string) =>
      page
        .locator(`[data-testid="repair.desk.intake.${id}"]`)
        .locator('xpath=descendant-or-self::*[self::input or self::textarea]')
        .first();
    await field('name').fill(name);
    await field('brand').fill('Samsung');
    await field('model').fill('Galaxy A12');
    await field('complaint').fill('Layar pecah');
    await page.getByTestId('repair.desk.intake.restOk').click();
    await field('line.0.description').fill('Ganti layar');
    await field('line.0.amount').fill('450000');
    if (downPayment !== null) {
      await field('downPayment').fill(downPayment);
      await page
        .getByTestId('repair.desk.intake.downPaymentMethod.methods')
        .getByText('Tunai', { exact: true })
        .click();
    }
    await page.getByTestId('repair.desk.intake.photo.all').click();
    const camera = page.getByTestId('desktop.camera');
    for (let shot = 0; shot < 6; shot += 1) {
      await expect(camera.getByTestId('desktop.camera.shoot')).toBeEnabled();
      await camera.getByTestId('desktop.camera.shoot').click();
      await camera.getByTestId('desktop.camera.use').click();
    }
    await expect(camera).toBeHidden();
    expect(await jobs()).toEqual([]);
    await page.getByTestId('repair.desk.intake.save').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Kembali' }).click();
  };

  await intake('Rut Mofu', null);
  await page.waitForTimeout(300);
  expect(await jobs()).toEqual([]);
  await page.getByTestId('repair.desk.ticket.downPayment.record').click();
  await page.getByTestId('repair.desk.downPayment.record.amount').fill('100000');
  await page
    .getByTestId('repair.desk.downPayment.record.method')
    .getByText('Tunai', { exact: true })
    .click();
  await page.getByTestId('repair.desk.downPayment.record.submit').click();
  await expect.poll(jobs).toEqual(['Buka laci kas']);
  await app.evaluate(() => {
    (globalThis as { receiptJobs?: string[] }).receiptJobs!.length = 0;
  });

  await intake('Lina Rumbiak', '150000');
  await expect.poll(jobs).toEqual(['Buka laci kas']);
});
