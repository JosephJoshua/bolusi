// The counter without a mouse: a sale from search to saved, and a new servisan's customer, typed
// straight through. Each step names the key a person presses and where the cursor must land.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { shoot } from './shoot.js';
import { toBoard } from './sidebar.js';

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'keyboard');
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

async function launch() {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: dataDir };
  const args = ['--no-sandbox'];
  app = await electron.launch(
    INSTALLED === undefined
      ? { args: [...args, `${import.meta.dirname}/..`], env }
      : { executablePath: INSTALLED, args, env },
  );
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1366, height: 768 });
  await toBoard(page);
  return page;
}

test('a cash sale is made with the keyboard alone', async () => {
  const page = await launch();
  // Alt+1 is Mulai; Alt+2 opens the next place, Jual, with the cursor in its search.
  await page.keyboard.press('Alt+2');
  await expect(page.getByTestId('sales.desk.sell.search')).toBeFocused();
  await page.keyboard.type('tempered');
  const first = page.getByTestId('sales.desk.sell.row.item-36.add');
  // The list has narrowed to what was typed: its first item is the first tempered glass.
  await expect(
    page.getByTestId('sales.desk.sell.table').locator('tbody button').first(),
  ).toHaveAttribute('data-testid', 'sales.desk.sell.row.item-36.add');
  // ↓ reaches the items found, Enter adds one, ↑ goes back to the search.
  await page.keyboard.press('ArrowDown');
  await expect(first).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('sales.desk.sell.cart.line.item-36')).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('sales.desk.sell.search')).toBeFocused();
  // F4 goes to how it is paid; picking cash puts the cursor on the money handed over.
  await page.keyboard.press('F4');
  await expect(page.getByTestId('sales.desk.sell.cart.pay.line0.methods.cash')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('sales.desk.sell.cart.pay.line0.tendered')).toBeFocused();
  // Money handed over that cannot be read holds the save back, by the keys as by the button.
  await page.keyboard.type('4.5');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('sales.desk.sell.cart.save')).toBeDisabled();
  // The reason stands over the grey button, however far the field has scrolled.
  await expect(page.getByTestId('sales.desk.sell.cart.hint')).toContainText('Jumlah belum jelas');
  await shoot(page, { path: path.join(ARTIFACTS, 'sale-unclear-tendered.png') });
  await page.keyboard.press('Control+A');
  await page.keyboard.type('400000');
  // Ctrl+Enter saves, as on Servisan baru.
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('sales.desk.sell.cart.done')).toContainText('Rp 20.000');
});

test('a returning customer is picked only on purpose, never by typing on past the phone', async () => {
  const page = await launch();
  await page.keyboard.press('F2');
  await expect(page.getByTestId('repair.desk.intake.name')).toBeFocused();
  await page.keyboard.type('Maria Kogoya');
  await page.keyboard.press('Tab');
  await page.keyboard.type('081234567890');
  await expect(page.getByTestId('repair.desk.intake.matches')).toBeVisible();
  // Tab goes on to the phone's type, past the customers found.
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('repair.desk.intake.model')).toBeFocused();
  await page.keyboard.type('Galaxy A55');
  await expect(page.getByTestId('repair.desk.intake.phone')).toHaveValue('081234567890');
  // The second number is past the customers found, for whoever needs it.
  await page.getByTestId('repair.desk.intake.phone').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId(/^repair\.desk\.intake\.match\./).first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('repair.desk.intake.addOther')).toBeFocused();
  // ↓ from the phone reaches them; Enter picks, and the cursor goes on to the phone's type.
  await page.getByTestId('repair.desk.intake.phone').focus();
  await page.keyboard.press('ArrowDown');
  const match = page.getByTestId(/^repair\.desk\.intake\.match\./).first();
  await expect(match).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('repair.desk.intake.picked')).toContainText('Maria Kogoya');
  await expect(page.getByTestId('repair.desk.intake.model')).toBeFocused();
});
