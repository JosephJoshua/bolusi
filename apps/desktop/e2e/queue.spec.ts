// The technician queue on the PC over the demo: "Per teknisi" from the board, "Keahlian teknisi" in
// Pengaturan, the waiting switch and suggested technician at intake, and "Ambil servisan berikutnya" on the
// work lists. Each screen is checked against the layout rules. Screenshots go to
// e2e/artifacts/queue/.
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
import { toBoard } from './sidebar.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'queue');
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

/** Hands the PC to another person, as the counter's person menu does. */
async function switchTo(name: string): Promise<void> {
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name }).click();
}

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
  test(`the technician queue at ${String(width)}×${String(height)}`, async () => {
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

    // A servisan whose customer waits in the store says so on its page.
    await page.getByText('K7Q-0012').first().click();
    await expect(page.getByTestId('repair.desk.ticket')).toContainText('Menunggu di toko');
    await check(`${size}-ticket-waiting`);
    await page.keyboard.press('Escape');

    // Each technician's work: an owner's or a Manajer's to see, not the Kasir's.
    await expect(page.getByTestId('repair.desk.board.team')).toHaveCount(0);
    await switchTo('Andi Pratama');
    await page.getByTestId('nav.repair').click();
    await page.getByTestId('repair.desk.board.team').click();
    const team = page.getByTestId('repair.desk.team');
    await expect(team).toContainText('Budi Santoso');
    await check(`${size}-per-technician`);
    await team.locator('[data-testid$=".list"]').first().click();
    await expect(team).toHaveCount(0);
    await check(`${size}-per-technician-list`);

    // A technician's "Ambil servisan berikutnya", on their own list.
    await switchTo('Budi Santoso');
    await page.getByTestId('nav.repair').click();
    await expect(page.getByTestId('repair.desk.board.takeNext')).toBeVisible();
    await check(`${size}-take-next`);

    await page.getByTestId('repair.desk.board.takeNext').click();
    await expect(page.getByTestId('repair.desk.ticket')).toContainText('K7Q-0012');
    await check(`${size}-taken`);

    // "Keahlian teknisi" in Pengaturan, the owner's.
    await switchTo('Andi Pratama');
    await page.getByTestId('nav.settings').click();
    await page.getByTestId('desktop.settings.nav.skills').click();
    const skills = page.getByTestId('repair.desk.skills');
    await expect(skills).toContainText('Yosua Wonda');
    await check(`${size}-skills`);
    await page.getByTestId('repair.desk.skills.row.u-budi.all').click();
    await page.getByTestId('repair.desk.skills.row.u-budi.type.screen').click();
    // Shot from the top of the page, as it opened: a click leaves the scroll wherever the chip was,
    // which can park a chip right at the save bar's edge.
    await page
      .getByTestId('repair.desk.skills')
      .evaluate((panel) => panel.scrollIntoView({ block: 'start' }));
    await check(`${size}-skills-narrowed`);
    await page.getByTestId('repair.desk.skills.save').click();
    await expect(page.getByTestId('toast')).toContainText('Keahlian teknisi disimpan.');
    await check(`${size}-skills-saved`);

    // Intake: whether the customer waits, and who gets the work.
    await page.getByTestId('nav.repair').click();
    await toBoard(page);
    await page.keyboard.press('F2');
    await page.getByTestId('repair.desk.intake').waitFor();
    const input = (id: string) =>
      page
        .locator(
          `input[data-testid="${id}"], [data-testid="${id}"] input, textarea[data-testid="${id}"], [data-testid="${id}"] textarea`,
        )
        .first();
    await input('repair.desk.intake.name').fill('Ester Mandowen');
    await input('repair.desk.intake.brand').fill('Samsung');
    await input('repair.desk.intake.model').fill('Galaxy A12');
    await input('repair.desk.intake.complaint').fill('Layar pecah');
    await page
      .getByTestId('repair.desk.intake.repairTypes')
      .getByRole('button', { name: 'Ganti layar' })
      .click();
    await page
      .getByTestId('repair.desk.intake.grade.screen')
      .getByRole('radio', { name: 'Original' })
      .click();
    await page.getByTestId('repair.desk.intake.waiting').click();
    // Who is at work follows the real clock here, so the suggestion may or may not show.
    const technician = page.getByTestId('repair.desk.intake.technician');
    await expect(technician).toContainText('Budi Santoso');
    await technician.scrollIntoViewIfNeeded();
    await check(`${size}-intake`);
  });
}
