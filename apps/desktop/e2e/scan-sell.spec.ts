// Selling by barcode on the PC: a USB scanner types the code into Jual's search and presses Enter,
// and the one item it names goes in the cart. Checked against the layout rules at the counter
// sizes. Screenshots go to e2e/artifacts/scan-sell/.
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
import { navButton, toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'scan-sell');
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

/** A code as a scanner types it: every key sent at once, whatever the page is still doing. */
async function scan(code: string): Promise<void> {
  await Promise.all([...code, 'Enter'].map((key) => page.keyboard.press(key)));
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`a scanned code puts its item in the cart at ${String(width)}×${String(height)}`, async () => {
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
    await toBoard(page);
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    // The owner, who may also add an item Barang does not have.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    // An owner opens on Perlu dicek, Beranda's first section; the cards are under Ringkasan.
    await page.getByTestId('nav.beranda').click();
    await expect(page.getByTestId('desktop.beranda.card.payments')).toBeVisible();

    await navButton(page, 'Jual').first().click();
    const search = page.getByTestId('sales.desk.sell.search');
    // A code that names nothing stays in the search, which offers to add it.
    await search.fill('0000000000000');
    await search.press('Enter');
    await expect(search).toHaveValue('0000000000000');
    // Added to Barang from there, the code is its barcode, not its name.
    await page.getByTestId('sales.desk.sell.addNew').click();
    await expect(page.getByTestId('inventory.desk.form.barcode')).toHaveValue('0000000000000');
    await check(`unknown-code-${size}`);
    // A code another item already has is noted under the field: a scan would list both.
    await page.getByTestId('inventory.desk.form.barcode').fill('6941059648208');
    await expect(page.getByTestId('inventory.desk.form')).toContainText(
      'Barcode ini juga di Baterai',
    );
    await page.getByText(/^Barcode ini juga di Baterai/).scrollIntoViewIfNeeded();
    await check(`barcode-used-${size}`);
    // Put back as it came, so closing has nothing to discard.
    await page.getByTestId('inventory.desk.form.barcode').fill('0000000000000');
    await page.keyboard.press('Escape');
    // The battery's code: it goes in the cart and the search is ready for the next scan.
    await search.fill('BN54');
    await search.press('Enter');
    await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
      'masuk keranjang',
    );
    await expect(search).toHaveValue('');
    await expect(page.getByTestId('sales.desk.sell.cart')).toContainText('Redmi');
    await check(`added-${size}`);

    // A scanner types wherever the cursor stands: from a button, the code still finds its item, and
    // one that names nothing is left selected, so the next scan replaces it.
    const pieces = page.getByTestId(/^sales\.desk\.sell\.cart\.line\..+\.qty$/);
    await page.getByTestId('sales.desk.sell.cart.customer').focus();
    await scan('BN54');
    await expect(pieces).toHaveValue('2');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(search).toBeFocused();
    await scan('1111111111');
    await expect(search).toHaveValue('1111111111');
    // The item before it no longer says it went in, as if it were this one.
    await expect(page.getByTestId('toast').filter({ visible: true })).toHaveCount(0);
    await check(`unknown-selected-${size}`);
    await scan('BN54');
    await expect(pieces).toHaveValue('3');
    // Into a quantity: the count is put back as it was, and the piece is added.
    await pieces.focus();
    await scan('BN54');
    await expect(pieces).toHaveValue('4');
    await check(`scanned-in-quantity-${size}`);

    // Goods that come in a pack are counted by the pack: two of 10 are 20 pieces.
    await search.fill('8992222053242');
    await search.press('Enter');
    const packed = page
      .getByTestId(/^sales\.desk\.sell\.cart\.line\.[^.]+$/)
      .filter({ hasText: 'Pak isi 10' });
    await packed.getByText('Pak isi 10', { exact: true }).click();
    await packed.getByRole('textbox').fill('2');
    await expect(packed).toContainText('2 Pak = 20 pcs');
    await packed.scrollIntoViewIfNeeded();
    await check(`by-the-pack-${size}`);
    await packed.getByRole('button', { name: /^Hapus/ }).click();

    // The whole sale on bon needs no way of paying.
    await page.getByTestId('sales.desk.sell.cart.customer').click();
    await page.getByTestId('sales.desk.sell.customers.search').fill('Agustina');
    await expect(page.getByRole('dialog').getByText('Agustina Rumbiak')).toBeVisible();
    await check(`customer-found-${size}`);
    await page.getByTestId('sales.desk.sell.customers.search').press('Enter');
    await expect(page.getByTestId('sales.desk.sell.cart.customer')).toContainText('Agustina');
    // The cursor is back in the search first, or it would take the count typed next.
    await expect(search).toBeFocused();
    // Cleared to type another number, the count stays empty instead of jumping to 1.
    await pieces.fill('');
    await expect(pieces).toHaveValue('');
    await pieces.pressSequentially('1');
    await expect(pieces).toHaveValue('1');
    // Cash counted out stays on the line when the rest goes on bon, also while it is corrected.
    const bon = page.getByTestId('sales.desk.sell.cart.bon.toggle');
    const cash = page.getByTestId('sales.desk.sell.cart.pay.line0.tendered');
    await page.getByTestId('sales.desk.sell.cart.pay.line0.methods.cash').click();
    // A code scanned while the cursor stands there is no money: the piece is added, nothing typed.
    await cash.focus();
    await scan('BN54');
    // A code read wrong would wait here: the count typed just before the click is no part of it.
    await expect(search).toHaveValue('');
    await expect(pieces).toHaveValue('2');
    await expect(cash).toHaveValue('');
    await expect(search).toBeFocused();
    await pieces.fill('1');
    await cash.fill('100000');
    await bon.click();
    await expect(page.getByTestId('sales.desk.sell.cart.bon.amount')).toHaveValue('260.000');
    await cash.fill('');
    await cash.pressSequentially('120000');
    await expect(page.getByTestId('sales.desk.sell.cart.bon.amount')).toHaveValue('260.000');
    await expect(page.getByTestId('sales.desk.sell.cart.pay.line0.amount')).toHaveValue('100.000');
    await expect(page.getByTestId('sales.desk.sell.cart')).toContainText(
      'Dibayar sekarang Rp\u00a0100.000',
    );
    await check(`cash-and-bon-${size}`);
    await cash.fill('');
    await bon.click();
    await bon.click();
    await expect(page.getByTestId('sales.desk.sell.cart.save')).toBeEnabled();
    await check(`all-on-bon-${size}`);
    await page.getByTestId('sales.desk.sell.cart.save').click();
    await expect(page.getByTestId('sales.desk.sell.cart.bon')).toContainText('Agustina');
    await expect(page.getByTestId('sales.desk.sell.cart.new')).toBeEnabled();
    await check(`bon-done-${size}`);

    // A Kasir's discount waits for its answer: the cart takes nothing more, and says why.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Siti' }).click();
    await navButton(page, 'Jual').first().click();
    await search.fill('BN54');
    await search.press('Enter');
    await expect(pieces).toHaveValue('1');
    await page.getByTestId('sales.desk.sell.cart.discount.open').click();
    await page.getByTestId('sales.desk.sell.cart.discount.amount').fill('20000');
    await page.getByTestId('sales.desk.sell.cart.discount.reason').fill('Pelanggan tetap');
    await page.getByTestId('sales.desk.sell.cart.save').click();
    await expect(page.getByTestId('sales.desk.sell.cart.locked')).toBeVisible();
    await search.fill('BN54');
    await search.press('Enter');
    await expect(
      page
        .getByTestId('toast')
        .filter({ visible: true, hasText: 'Tunggu persetujuan diskon' })
        .first(),
    ).toBeVisible();
    await check(`discount-waiting-${size}`);
    await page.getByTestId('sales.desk.sell.cart.hold').click();
    await expect(page.getByTestId('sales.desk.sell.heldOpen')).toBeVisible();
  });
}
