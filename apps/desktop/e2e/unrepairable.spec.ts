// A servisan that cannot be repaired on the PC: a technician gives it back with why and a photo, and
// an owner checks it in Perlu dicek. Each step is checked against the layout rules at the counter
// sizes. Screenshots go to e2e/artifacts/unrepairable/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'unrepairable');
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

/** Takes `shots` photos with the made-up webcam. */
async function snap(shots: number): Promise<void> {
  const camera = page.getByTestId('desktop.camera');
  for (let shot = 0; shot < shots; shot += 1) {
    await expect(camera.getByTestId('desktop.camera.shoot')).toBeEnabled();
    await camera.getByTestId('desktop.camera.shoot').click();
    await camera.getByTestId('desktop.camera.use').click();
  }
  await expect(camera).toBeHidden();
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`given back unrepaired at ${String(width)}×${String(height)}`, async () => {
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
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Budi Santoso' }).click();

    await page.getByTestId('nav.repair').click();
    await page.getByTestId('repair.desk.board.search').fill('K7Q-0011');
    await page.getByText('Maria Kogoya').click();
    await page.getByTestId('repair.desk.ticket.more').click();
    await check(`more-${size}`);
    await page.getByRole('menuitem', { name: 'Tidak bisa diperbaiki' }).click();
    const submit = page.getByTestId('repair.desk.unrepairable.submit');
    await expect(submit).toBeDisabled();
    await check(`empty-${size}`);
    // Another reason needs its words.
    await page.getByTestId('repair.desk.unrepairable.take').click();
    await snap(1);
    await page.getByTestId('repair.desk.unrepairable.reason.other').click();
    await expect(submit).toBeDisabled();
    await page.getByTestId('repair.desk.unrepairable.reason.board').click();
    await page.getByTestId('repair.desk.unrepairable.note').fill('IC power pecah');
    await expect(page.getByText('HP dikembalikan tanpa biaya.')).toBeVisible();
    // Off the photo, whose "Foto ulang" fades in under the mouse.
    await page.mouse.move(0, 0);
    await check(`ready-${size}`);
    await submit.scrollIntoViewIfNeeded();
    await submit.click();
    await expect(page.getByText('Mesin rusak').first()).toBeVisible();
    await check(`ticket-${size}`);

    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.attention').click();
    await openAttentionKind(page, /Tidak bisa diperbaiki/);
    await check(`attention-${size}`);
    await page.getByText('Ruben Mandowen').first().click();
    await expect(page.getByTestId('repair.desk.attention.flagged.openTicket')).toBeVisible();
    await check(`attention-open-${size}`);
  });
}
