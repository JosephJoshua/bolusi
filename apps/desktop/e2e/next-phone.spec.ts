// A customer who brings several phones to the PC is written down once: after each servisan the next
// phone starts from them. Screenshots go to e2e/artifacts/next-phone/.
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

import { toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'next-phone');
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

/** Opens the made-up store on the board. */
async function start(width: number, height: number): Promise<void> {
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
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`two phones of one customer, at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    await start(width, height);
    const intake = 'repair.desk.intake';
    const phone = async (brand: string, model: string): Promise<void> => {
      await page.getByTestId(`${intake}.model`).fill(model);
      await page.getByTestId(`${intake}.brand`).fill(brand);
      await page.getByTestId(`${intake}.complaint`).fill('Layar retak');
      await page.getByTestId(`${intake}.restOk`).click();
      await page.getByTestId(`${intake}.line.0.description`).fill('LCD');
      await page.getByTestId(`${intake}.line.0.amount`).fill('400000');
      await page.getByTestId(`${intake}.photo.all`).click();
      const camera = page.getByTestId('desktop.camera');
      for (let shot = 0; shot < 6; shot += 1) {
        await camera.getByTestId('desktop.camera.shoot').click();
        await camera.getByTestId('desktop.camera.use').click();
      }
      await page.getByTestId(`${intake}.save`).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Kembali' }).click();
    };
    // A search left on the board does not hide the servisan taken in after it.
    await page.getByTestId('repair.desk.board.search').fill('Ester');
    await page.getByTestId('repair.desk.board.newIntake').click();
    await page.getByTestId(`${intake}.name`).fill('Konter Maju');
    await page.getByTestId(`${intake}.phone`).fill('081299887755');
    // A DP without its method is named at the field, not only as "Belum lengkap".
    await page.getByTestId(`${intake}.downPayment`).fill('100000');
    await page.getByTestId(`${intake}.save`).click();
    await expect(page.getByTestId(`${intake}.downPaymentMethod.error`)).toBeVisible();
    await page.getByTestId(`${intake}.downPaymentMethod.error`).scrollIntoViewIfNeeded();
    await check(`dp-method-${String(width)}x${String(height)}`);
    await page.getByTestId(`${intake}.downPayment`).fill('');
    await phone('Oppo', 'A58');
    await expect(page.getByTestId('repair.desk.board.search')).toHaveValue('');
    await check(`offered-${String(width)}x${String(height)}`);
    // Nothing about the customer is asked again: the next phone's model is already being typed.
    await page.getByTestId('repair.desk.ticket.action.nextPhone').click();
    await expect(page.getByTestId(`${intake}.picked`)).toContainText('Konter Maju');
    await expect(page.getByTestId(`${intake}.model`)).toBeFocused();
    await check(`intake-${String(width)}x${String(height)}`);
    await phone('Vivo', 'Y17');
    await expect(page.getByTestId('repair.desk.ticket.customer')).toHaveText('Konter Maju');
    await expect(page.getByTestId('repair.desk.ticket.action.nextPhone')).toBeVisible();
  });
}
