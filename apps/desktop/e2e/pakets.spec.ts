// Paket on the PC: Jual puts a paket's items in the cart and its saving shows above the total, and
// the owner makes a paket in Pengaturan from two items found in Barang. Each step is checked
// against the layout rules at the counter sizes. Screenshots go to e2e/artifacts/pakets/.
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

import { expectCleanLayout } from '@bolusi/test-support/layout-audit';
import { desktopType, themeVariables } from '@bolusi/ui-web/theme';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'pakets');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;
let page: Page;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

async function check(name: string): Promise<void> {
  await page.waitForTimeout(250);
  await shoot(page, { path: path.join(ARTIFACTS, `${name}.png`) });
  await expectCleanLayout(
    page,
    {
      ladder: LADDER,
      fontScale: 1,
      minTarget: 24,
      primaryFill: themeVariables()['--b-primary'] ?? '',
      skip: [],
    },
    name,
  );
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`a paket sells at its price and the owner sets one at ${String(width)}×${String(height)}`, async () => {
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
    const args = ['--no-sandbox'];
    app = await electron.launch(
      INSTALLED === undefined
        ? { args: [...args, `${import.meta.dirname}/..`], env }
        : { executablePath: INSTALLED, args, env },
    );
    page = await app.firstWindow();
    page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
    await page.setViewportSize({ width, height });
    await page.getByTestId('repair.desk.board').waitFor();
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await page.getByTestId('repair.desk.board').waitFor();
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    // An owner opens on Perlu dicek, Beranda's first section; the cards are under Ringkasan.
    await page.getByTestId('nav.beranda').click();
    await expect(page.getByTestId('desktop.beranda.card.payments')).toBeVisible();

    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'Jual', exact: true })
      .first()
      .click();
    await page.getByTestId('sales.desk.sell.paketsOpen').click();
    await expect(page.getByTestId('sales.desk.sell.pakets.paket-hp-baru')).toBeVisible();
    await check(`pick-${size}`);
    await page.getByTestId('sales.desk.sell.pakets.paket-hp-baru').click();
    const row = page.getByTestId('sales.desk.sell.cart.paket.paket-hp-baru');
    await expect(row).toContainText('Paket HP baru');
    await expect(row).toContainText('−Rp 10.000');
    await check(`cart-${size}`);
    // Sold, then one piece of the paket comes back: the paket's saving no longer holds, and the
    // return says so above what goes back.
    await page.getByTestId('sales.desk.sell.cart.pay').getByText('Tunai', { exact: true }).click();
    await page.getByTestId('sales.desk.sell.cart.save').click();
    await expect(page.getByTestId('sales.desk.sell.cart.done')).toBeVisible();
    await page.getByTestId('sales.desk.sell.cart.new').click();
    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'Riwayat penjualan', exact: true })
      .first()
      .click();
    await page.getByTestId('sales.desk.history.table').getByRole('row').nth(1).click();
    await page.getByTestId('sales.desk.history.sale.more').click();
    await page.getByRole('menuitem', { name: 'Retur barang' }).click();
    await page
      .getByTestId(/^sales\.desk\.history\.sale\.return\.line\.[^.]+\.qty\.increase$/)
      .first()
      .click();
    await expect(page.getByTestId('sales.desk.history.sale.return.paketBroken')).toContainText(
      'Potongan Paket HP baru Rp 10.000 tidak berlaku',
    );
    await check(`return-${size}`);
    await page.getByTestId('sales.desk.history.sale.return.close').click();

    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'Pengaturan', exact: true })
      .first()
      .click();
    await page.getByRole('button', { name: 'Paket', exact: true }).first().click();
    await expect(page.getByTestId('sales.desk.pakets.row.paket-hp-baru')).toBeVisible();
    await check(`list-${size}`);
    await page.getByTestId('sales.desk.pakets.add').click();
    await page.getByTestId('sales.desk.pakets.edit.name').fill('Paket charger');
    for (const name of ['Charger', 'Konektor']) {
      const search = page.getByTestId('sales.desk.pakets.edit.pick.search');
      await (
        (await search.evaluate((node) => node.tagName)) === 'INPUT'
          ? search
          : search.locator('input')
      ).fill(name);
      await page
        .locator('[data-testid^="sales.desk.pakets.edit.pick.choice."]')
        .filter({ hasText: name })
        .first()
        .click();
    }
    const price = page.getByTestId('sales.desk.pakets.edit.price');
    await (
      (await price.evaluate((node) => node.tagName)) === 'INPUT' ? price : price.locator('input')
    ).fill('1000');
    await expect(page.getByTestId('sales.desk.pakets.edit.items').locator('li')).toHaveCount(2);
    await expect(page.getByTestId('sales.desk.pakets.edit.steep')).toContainText('lebih murah');
    await page.getByTestId('sales.desk.pakets.edit.steep').scrollIntoViewIfNeeded();
    await check(`form-${size}`);
    await page.getByTestId('sales.desk.pakets.edit.save').click();
    await expect(page.getByTestId('sales.desk.pakets.edit.steepConfirm')).toContainText('hemat');
    await check(`steep-${size}`);
    await page.getByTestId('sales.desk.pakets.edit.steepConfirm.confirm').click();
    await expect(page.getByText('Paket disimpan.').first()).toBeVisible();
    await expect(page.getByTestId('sales.desk.pakets.rows').first()).toContainText('Paket charger');
  });
}
