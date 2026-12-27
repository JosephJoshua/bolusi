// Perangkat on the PC: the store's devices, each other store's under its name, and taking this PC to
// another store. Checked against the layout rules. Screenshots go to e2e/artifacts/devices/.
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

import { pointerAway } from './pointer.js';
import { shoot } from './shoot.js';
import { toBoard } from './sidebar.js';

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'devices');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

async function asOwner(width: number, height: number): Promise<Page> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: dataDir };
  const args = ['--no-sandbox'];
  app = await electron.launch(
    INSTALLED === undefined
      ? { args: [...args, `${import.meta.dirname}/..`], env }
      : { executablePath: INSTALLED, args, env },
  );
  const page = await app.firstWindow();
  await page.setViewportSize({ width, height });
  await toBoard(page);
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await page.getByTestId('nav.attention').waitFor();
  return page;
}

async function check(page: Page, name: string): Promise<void> {
  await pointerAway(page);
  await page.waitForTimeout(250);
  await shoot(page, { path: path.join(ARTIFACTS, `${name}.png`) });
  await expectCleanLayout(
    page,
    {
      ladder: LADDER,
      fontScale: 1,
      minTarget: 24,
      primaryFill: themeVariables()['--b-primary'] ?? '',
    },
    name,
  );
}

test('devices of every store are blocked from one list, and this PC can move', async () => {
  const page = await asOwner(1024, 700);
  await page.getByTestId('nav.settings').click();
  await page.getByTestId('desktop.settings.nav.devices').click();
  await expect(page.getByRole('heading', { name: 'Toko Abepura' })).toBeVisible();
  await check(page, 'list');
  await page.getByTestId('desktop.settings.devices.row.d-abe-rina').scrollIntoViewIfNeeded();
  await check(page, 'list-other-stores');
  await page.getByTestId('desktop.settings.devices.block.d-abe-pc').click();
  const confirm = page.getByTestId('desktop.settings.devices.confirm');
  await expect(confirm).toContainText('Komputer Kasir (Toko Abepura)');
  await check(page, 'block-elsewhere');
  await confirm.getByRole('button', { name: 'Kembali' }).click();
  await page.getByTestId('desktop.settings.devices.move').click();
  const move = page.getByTestId('desktop.settings.devices.moveConfirm');
  await expect(move).toBeVisible();
  await check(page, 'move');
  await move.getByRole('button', { name: 'Hapus dan pindahkan' }).click();
  await expect(page.getByText(/belum terkirim/)).toBeVisible();
  await expect(page.getByText(/belum terkirim/)).toBeInViewport();
  await check(page, 'move-unsent');
});
