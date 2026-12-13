// "Satuan beli": a part's supplier pack on its pane, and a supplier bill line written in packs
// (count and price per Pak, the pieces under it), then switched back to pieces. Each step is
// checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/item-pack/.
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

import { openPlace } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'item-pack');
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

async function fill(testId: string, text: string): Promise<void> {
  const field = page.getByTestId(testId);
  await (
    (await field.evaluate((node) => node.tagName)) === 'INPUT' ? field : field.locator('input')
  ).fill(text);
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`a part bought in packs and billed in packs at ${String(width)}×${String(height)}`, async () => {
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

    // The part's pane says how the supplier sells it.
    await page.getByTestId('nav.parts').first().click();
    await page.getByTestId('inventory.desk.search').fill('9D');
    await page
      .getByTestId('inventory.desk.parts')
      .getByRole('row', { name: /Tempered glass 9D/ })
      .first()
      .click();
    await expect(page.getByTestId('inventory.desk.part.pack')).toContainText('Pak isi 10');
    await check(`part-${size}`);
    await page.getByTestId('inventory.desk.part.pack.edit').click();
    await expect(page.getByTestId('inventory.desk.pack')).toBeVisible();
    await check(`pack-dialog-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('inventory.desk.pack')).toHaveCount(0);

    // A new supplier bill: the part goes on in packs, its pieces under the count.
    await openPlace(page, 'Barang');
    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'Belanja', exact: true })
      .first()
      .click();
    // A new order: the part goes on in packs; the supplier is told "3 Pak (30 pcs)".
    await page.getByTestId('purchasing.desk.new').click();
    await fill('purchasing.desk.form.part.search', '9D');
    await page.locator('[data-testid^="purchasing.desk.form.part.choice."]').first().click();
    const orderUnit = page.locator(
      '[data-testid^="purchasing.desk.form.line."][data-testid$=".unit"]',
    );
    await expect(orderUnit.getByRole('radio', { name: 'Pak isi 10' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const orderLine = ((await orderUnit.getAttribute('data-testid')) ?? '').replace(/\.unit$/, '');
    await fill(`${orderLine}.qty`, '3');
    await expect(page.getByTestId(`${orderLine}.pieces`)).toHaveText('3 Pak = 30 satuan');
    await check(`order-packs-${size}`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Buang', exact: true }).click();
    await expect(page.getByTestId('purchasing.desk.form')).toHaveCount(0);

    await page.getByTestId('purchasing.desk.views.bills').click();
    await page.getByTestId('purchasing.desk.newBill').click();
    await page.getByTestId('purchasing.desk.billForm.supplier.search').fill('toko abdi');
    await page.getByRole('radio', { name: /Toko Abadi/ }).click();
    await fill('purchasing.desk.billForm.part.search', '9D');
    await page.locator('[data-testid^="purchasing.desk.billForm.part.choice."]').first().click();
    const line = page.locator(
      '[data-testid^="purchasing.desk.billForm.line."][data-testid$=".unit"]',
    );
    await expect(line.getByRole('radio', { name: 'Pak isi 10' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const itemId = ((await line.getAttribute('data-testid')) ?? '').split('.').at(-2) ?? '';
    const at = `purchasing.desk.billForm.line.${itemId}`;
    await fill(`${at}.qty`, '3');
    await fill(`${at}.price`, '50000');
    await expect(page.getByTestId(`${at}.pieces`)).toHaveText('3 Pak = 30 satuan');
    await page.getByTestId(`${at}.price`).scrollIntoViewIfNeeded();
    await check(`bill-packs-${size}`);

    // Back to pieces: the same 30 pieces at a piece's price.
    await line.getByRole('radio', { name: 'Satuan' }).click();
    await expect(page.getByTestId(`${at}.pieces`)).toHaveCount(0);
    await check(`bill-pieces-${size}`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Buang', exact: true }).click();
    await expect(page.getByTestId('purchasing.desk.billForm')).toHaveCount(0);
  });
}
