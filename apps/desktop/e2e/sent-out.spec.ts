// A servisan sent to a technician outside the store on the PC, and taken back: on the servisan and on
// the board. Each step is checked against the layout rules at the counter sizes.
// Screenshots go to e2e/artifacts/sent-out/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'sent-out');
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
  test(`sent out and taken back at ${String(width)}×${String(height)}`, async () => {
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
    await page.getByRole('menuitem', { name: 'Kirim ke teknisi luar' }).click();
    const submit = page.getByTestId('repair.desk.sendOut.submit');
    await expect(submit).toBeDisabled();
    await check(`empty-${size}`);
    await page.getByTestId('repair.desk.sendOut.name').fill('Pak Budi, Sinar Cell');
    await page.getByTestId('repair.desk.sendOut.phone').fill('0812-3456-7890');
    await expect(submit).toBeDisabled();
    await page.getByTestId('repair.desk.sendOut.photo').click();
    await snap(1);
    await page.getByTestId('repair.desk.sendOut.note').fill('Ganti IC, janji selesai Jumat');
    // Off the photo, whose "Foto ulang" fades in under the mouse.
    await page.mouse.move(0, 0);
    await check(`ready-${size}`);
    await submit.click();
    await expect(page.getByText('Pak Budi, Sinar Cell').first()).toBeVisible();
    await check(`ticket-${size}`);

    await page.getByTestId('repair.desk.board.search').fill('');
    await page.getByRole('tab', { name: /Di teknisi luar/ }).click();
    await expect(page.getByText('Pak Budi, Sinar Cell').first()).toBeVisible();
    await check(`board-${size}`);
    await page.getByText('Maria Kogoya').first().click();
    await page.getByRole('button', { name: 'HP sudah kembali' }).first().click();
    await check(`back-${size}`);
    await page.getByTestId('repair.desk.takeBack.note').fill('IC sudah diganti');
    const cost = page.getByTestId('repair.desk.takeBack.cost.choice');
    await expect(page.getByTestId('repair.desk.takeBack.submit')).toBeDisabled();
    await cost.getByText('Ada biaya').click();
    await page.getByTestId('repair.desk.takeBack.cost.amount').fill('250000');
    await check(`back-price-${size}`);
    await cost.getByText('Belum tahu').click();
    await page.getByTestId('repair.desk.takeBack.submit').click();
    await expect(page.getByTestId('repair.desk.takeBack.submit')).toHaveCount(0);
    const job = page.getByTestId('repair.desk.ticket.outsideJob.0');
    await expect(job).toContainText('Belum diisi');
    await job.scrollIntoViewIfNeeded();
    await check(`unpriced-${size}`);
    await page.getByTestId('repair.desk.ticket.outsideJob.0.price').click();
    await page.getByTestId('repair.desk.outsidePrice.cost.choice').getByText('Ada biaya').click();
    await page.getByTestId('repair.desk.outsidePrice.cost.amount').fill('250000');
    await check(`price-${size}`);
    await page.getByTestId('repair.desk.outsidePrice.submit').click();
    await expect(job).toContainText('250.000');
    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: 'Kirim ke teknisi luar' }).click();
    await page.getByTestId('repair.desk.sendOut.known').getByText('Pak Budi, Sinar Cell').click();
    await expect(page.getByTestId('repair.desk.sendOut.phone')).toHaveValue(/3456/);
    await check(`known-${size}`);
    await page.keyboard.press('Escape');
    const leave = page.getByRole('button', { name: 'Keluar', exact: true });
    if (await leave.isVisible()) await leave.click();

    // An owner takes one back at its price, sees it waiting in Perlu dicek and pays it from the drawer.
    // Each person of the demo has a store of their own.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.repair').click();
    await page.getByTestId('repair.desk.board.search').fill('K7Q-0011');
    await page.getByText('Maria Kogoya').click();
    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: 'Kirim ke teknisi luar' }).click();
    await page.getByTestId('repair.desk.sendOut.name').fill('Pak Budi, Sinar Cell');
    await page.getByTestId('repair.desk.sendOut.photo').click();
    await snap(1);
    await submit.click();
    await expect(submit).toHaveCount(0);
    await page.getByRole('button', { name: 'HP sudah kembali' }).first().click();
    await cost.getByText('Ada biaya').click();
    await page.getByTestId('repair.desk.takeBack.cost.amount').fill('250000');
    await page.getByTestId('repair.desk.takeBack.submit').click();
    await expect(job).toContainText('250.000');
    await page.getByTestId('nav.attention').click();
    await page.getByRole('tab', { name: /Teknisi luar/ }).click();
    const row = page.locator('[data-testid^="repair.desk.attention.outsidePays.row."]').first();
    await expect(row).toContainText('Belum bayar Pak Budi');
    await check(`attention-${size}`);
    await row.click();
    await expect(job).toContainText('Belum dibayar');
    await job.scrollIntoViewIfNeeded();
    await check(`owed-${size}`);
    await page.getByTestId('repair.desk.ticket.outsideJob.0.pay').click();
    await expect(page.getByTestId('money.desk.move.reason')).toHaveValue(
      /^Servis luar K7Q-.*Pak Budi/,
    );
    await check(`pay-${size}`);
  });
}
