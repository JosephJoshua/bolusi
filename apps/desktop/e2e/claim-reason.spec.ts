// Why a phone came back under warranty on the PC: the reason a claim's finish asks for, which part
// failed, the claim's page and its correction, and the row in Perlu dicek when the part is not in
// Rusak. Each step is checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/claim-reason/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'claim-reason');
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
    // Several in a row ask nothing between them.
    if (shots === 1) await camera.getByTestId('desktop.camera.use').click();
  }
  await expect(camera).toBeHidden();
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`why a claim came back at ${String(width)}×${String(height)}`, async () => {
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
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();

    // An LCD recorded on Yakob's repaired phone, which then comes back under warranty.
    await page.getByTestId('nav.repair').click();
    await page.getByTestId('repair.desk.board.search').fill('K7Q-0005');
    await page.getByText('Yakob Tabuni').click();
    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: 'Ambil sparepart' }).click();
    await page.getByTestId('inventory.desk.take.search').fill('LCD KW');
    await page
      .locator('[data-testid^="inventory.desk.take.choice."]', { hasText: 'KW' })
      .first()
      .click();
    await page.getByTestId('inventory.desk.take.submit').click();
    await page.getByTestId('repair.desk.ticket.action.warrantyClaim').click();
    await page.getByTestId('repair.desk.intake.complaint').fill('Layar berkedip lagi');
    await page.getByTestId('repair.desk.intake.check.screen.issue').click();
    await page.getByTestId('repair.desk.intake.photo.all').click();
    await snap(6);
    await page.getByTestId('repair.desk.intake.save').click();
    // No printer on the test machine: the slip waits, the servisan is open behind it.
    await page.getByRole('dialog').getByRole('button', { name: 'Kembali' }).click();
    await page.getByTestId('repair.desk.ticket.action.start').click();
    await page.getByTestId('repair.desk.work.before.take').click();
    await snap(1);
    await page.getByTestId('repair.desk.work.before.submit').click();

    await page.getByTestId('repair.desk.ticket.action.markRepaired').click();
    const submit = page.getByTestId('repair.desk.work.after.submit');
    await expect(submit).toBeDisabled();
    await expect(page.getByText('Pilih alasannya dulu.')).toBeVisible();
    await check(`finish-empty-${size}`);
    await page.getByTestId('repair.desk.work.after.claimReason.part').click();
    // The one part the earlier repair took is picked already.
    await expect(
      page
        .getByTestId('repair.desk.work.after.claimReason.parts')
        .getByRole('radio', { checked: true }),
    ).toContainText('KW');
    await check(`finish-part-${size}`);
    await page.getByTestId('repair.desk.work.after.take').click();
    await snap(1);
    await submit.click();

    const reason = page.getByTestId('repair.desk.ticket.claimReason');
    await expect(reason).toContainText('Sparepart rusak');
    await reason.scrollIntoViewIfNeeded();
    await check(`claim-page-${size}`);

    // Nothing went into Rusak for it: Perlu dicek asks an owner.
    await page.getByTestId('nav.attention').click();
    await openAttentionKind(page, /Belum masuk Rusak/);
    await check(`attention-${size}`);
    await page.getByText('LCD Oppo A16/A16s KW').first().click();
    await expect(page.getByTestId('repair.desk.attention.flagged.openTicket')).toBeVisible();
    await check(`attention-open-${size}`);

    await page.getByTestId('nav.repair').click();
    await page.getByTestId('repair.desk.board.search').fill('K7Q-0014');
    await page.getByText('Yakob Tabuni').first().click();
    await page.getByTestId('repair.desk.ticket.action.claimReason').click();
    await check(`change-${size}`);
    await page.getByTestId('repair.desk.claimReason.pick.work').click();
    await page.getByTestId('repair.desk.claimReason.submit').click();
    await expect(reason).toContainText('Pengerjaan kurang baik');
  });
}
