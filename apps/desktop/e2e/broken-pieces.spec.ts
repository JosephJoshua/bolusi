// Broken pieces on the PC: reported with a photo while receiving a Kiriman, the sending owner's word
// on who pays, opened from Perlu dicek, and an item's Rusak sent back to the Gudang. Each step is
// checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/broken-pieces/.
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

import { navButton, openPlace, toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'broken-pieces');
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
  test(`broken pieces are reported, decided on and sent back at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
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
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();

    await page.getByTestId('nav.attention').click();
    await expect(page.getByText('Kiriman dengan barang rusak').first()).toBeVisible();
    await check(`attention-${size}`);

    await openPlace(page, 'Barang');
    await navButton(page, 'Kiriman').first().click();
    const table = page.getByTestId('inventory.desk.transfers.table');
    await table.getByText('Ada yang rusak').first().click();
    const pane = page.getByTestId('inventory.desk.transfer');
    await expect(pane.getByTestId('inventory.desk.transfer.brokenHint')).toBeVisible();
    await check(`pane-${size}`);
    await pane.getByRole('button', { name: 'Tentukan yang menanggung' }).click();
    const decide = page.getByTestId('inventory.desk.decideBroken');
    await expect(decide).toBeVisible();
    await check(`decide-${size}`);
    await decide.locator('[data-testid$=".photo"]').first().click();
    // White on a dark overlay the contrast check cannot see through: looked at by eye.
    await page.waitForTimeout(400);
    await shoot(page, { path: path.join(ARTIFACTS, `decide-photo-${size}.png`) });
    await page.keyboard.press('Escape');
    await decide.getByRole('radio').last().click();
    await check(`decide-picked-${size}`);
    await decide.getByRole('button', { name: 'Simpan' }).click();
    const confirm = page.getByTestId('inventory.desk.decideBroken.confirm');
    await expect(confirm).toBeVisible();
    await check(`decide-confirm-${size}`);
    await confirm.getByRole('button', { name: 'Ya, simpan' }).click();
    await expect(decide).toHaveCount(0);
    await check(`decided-${size}`);

    await table.getByText('TR-M2X-0018').first().click();
    await pane.getByRole('button', { name: 'Terima barang' }).click();
    const receive = page.getByTestId('inventory.desk.receiveTransfer');
    await receive.getByTestId('inventory.desk.receiveTransfer.broken').click();
    await check(`receive-broken-${size}`);
    await receive
      .locator('[data-testid^="inventory.desk.receiveTransfer.line."][data-testid$=".broken"]')
      .first()
      .fill('1');
    await receive.getByTestId('inventory.desk.receiveTransfer.broken.photo').click();
    // Off the photo, whose "Ganti foto" shows over the picture under the pointer.
    await page.mouse.move(0, 0);
    await check(`receive-photo-${size}`);
    await receive.getByRole('button', { name: /Masukkan ke stok|Simpan/ }).click();
    await expect(receive).toHaveCount(0);
    await expect(pane.getByTestId('inventory.desk.transfer.brokenHint')).toBeVisible();
    await check(`received-${size}`);

    // An item with Rusak: only a Gudang takes it, all of it at once.
    await navButton(page, 'Stok').first().click();
    await page.getByTestId('inventory.desk.search').fill('Earphone Robot RE10');
    await page
      .getByRole('row', { name: /Earphone Robot RE10/ })
      .first()
      .click();
    await check(`rusak-part-${size}`);
    await page.getByTestId('inventory.desk.part.sendRusak').click();
    const send = page.getByTestId('inventory.desk.send');
    await expect(send).toBeVisible();
    await check(`rusak-send-${size}`);
    await send.getByRole('button', { name: 'Kirim', exact: true }).click();
    await expect(send).toHaveCount(0);
    await check(`rusak-sent-${size}`);
  });
}
