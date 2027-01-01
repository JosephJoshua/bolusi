// What the shop broke and what it keeps, on the PC: damage written down, a phone the customer gives
// to the shop with a signature, and a part taken out of it into stock, each step checked against
// the layout rules at the counter sizes. Screenshots go to e2e/artifacts/dead-phones/.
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

import { openAttentionKind } from './attention-kind.js';
import { toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'dead-phones');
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
  test(`shop damage and a phone given to the shop at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
    const args = ['--no-sandbox', '--use-fake-device-for-media-stream'];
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
    const become = async (name: string): Promise<void> => {
      await page.getByTestId('desktop.person').click();
      await page.getByRole('menuitem', { name }).click();
    };
    const size = `${String(width)}x${String(height)}`;
    const openTicket = async (number: string, name: string): Promise<void> => {
      await page.getByTestId('nav.repair').click();
      await page.getByTestId('repair.desk.board.search').fill(number);
      await page.getByText(name).first().click();
    };

    await become('Andi Pratama');
    await openTicket('K7Q-0012', 'Yohanis Wenda');
    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: 'Catat kerusakan oleh toko' }).click();
    const form = page.getByTestId('repair.desk.shopDamage');
    await expect(page.getByTestId('repair.desk.shopDamage.submit')).toBeDisabled();
    await check(`damage-empty-${size}`);
    await form.getByLabel('Apa yang rusak?').fill('Kabel layar putus saat dibuka');
    await form.getByLabel('Kerugian toko (opsional)').fill('150000');
    await check(`damage-filled-${size}`);
    await page.getByTestId('repair.desk.shopDamage.submit').click();
    const damage = page.getByTestId('repair.desk.ticket.shopDamage');
    await expect(damage).toContainText('Kabel layar putus');
    await damage.scrollIntoViewIfNeeded();
    await check(`damage-shown-${size}`);
    // Taking it away is asked once more.
    await page.getByTestId('repair.desk.ticket.action.shopDamage').click();
    await page.getByTestId('repair.desk.shopDamage.remove').click();
    await check(`damage-remove-${size}`);
    await page.getByTestId('repair.desk.shopDamage.keep').click();
    // Made smaller before the owner looked: Perlu dicek still says what it was.
    await form.getByLabel('Kerugian toko (opsional)').fill('5000');
    await page.getByTestId('repair.desk.shopDamage.submit').click();
    await page.getByTestId('nav.attention').click();
    await openAttentionKind(page, /Kerusakan oleh toko/);
    await page
      .locator('[data-testid^="repair.desk.attention."][data-testid*=".row."]')
      .first()
      .click();
    await expect(page.getByText(/Sebelumnya: Kabel layar putus/).first()).toBeVisible();
    await check(`damage-attention-${size}`);

    await become('Yosua Wonda');
    await openTicket('K7Q-0008', 'Daniel Tabuni');
    await page.getByTestId('repair.desk.ticket.more').click();
    await check(`give-more-${size}`);
    await page.getByRole('menuitem', { name: 'HP diberikan ke toko' }).click();
    await check(`give-empty-${size}`);
    await page.getByTestId('repair.desk.release.photo').click();
    const camera = page.getByTestId('desktop.camera');
    await camera.getByTestId('desktop.camera.shoot').click();
    await camera.getByTestId('desktop.camera.use').click();
    await expect(page.getByTestId('repair.desk.release.submit')).toBeDisabled();
    await page.getByTestId('repair.desk.release.signature').click();
    // Measured once the dialog stopped moving, or the stroke lands beside the pad.
    await page.getByTestId('desktop.signature.pad').hover();
    const pad = (await page.getByTestId('desktop.signature.pad').boundingBox())!;
    await page.mouse.move(pad.x + pad.width * 0.2, pad.y + pad.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(pad.x + pad.width * 0.8, pad.y + pad.height * 0.3, { steps: 8 });
    await page.mouse.up();
    await page.getByTestId('desktop.signature.use').click();
    await check(`give-filled-${size}`);
    await page.getByTestId('repair.desk.release.submit').click();
    const parts = page.getByTestId('repair.desk.ticket.fromPhone');
    await parts.scrollIntoViewIfNeeded();
    await check(`parts-none-${size}`);
    await page.getByTestId('repair.desk.ticket.fromPhone.take').click();
    // Nothing in Barang is listed for this phone, and the dialog says what to do.
    const take = page.getByTestId('inventory.desk.takeFromPhone');
    await expect(take).toContainText('Belum ada sparepart untuk Realme C55');
    await check(`parts-none-fit-${size}`);
    await page.keyboard.press('Escape');
    // One nobody collected, let go of as before.
    await openTicket('K7Q-0006', 'Markus Yikwa');
    await page.getByTestId('repair.desk.ticket.action.release').click();
    await page.getByTestId('repair.desk.release.reason').fill('Tidak bisa dihubungi');
    await page.getByTestId('repair.desk.release.photo').click();
    await camera.getByTestId('desktop.camera.shoot').click();
    await camera.getByTestId('desktop.camera.use').click();
    await page.getByTestId('repair.desk.release.submit').click();
    await page.getByTestId('repair.desk.ticket.fromPhone.take').click();
    await take
      .getByTestId(/^inventory\.desk\.takeFromPhone\.choice\./)
      .first()
      .click();
    await check(`parts-picked-${size}`);
    await page.getByTestId('inventory.desk.takeFromPhone.submit').click();
    await expect(parts).toContainText('Oppo A57');
    await parts.scrollIntoViewIfNeeded();
    await check(`parts-shown-${size}`);
  });
}
