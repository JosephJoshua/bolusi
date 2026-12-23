// Automatic WhatsApp on the PC over the demo: the question at intake, a message that did not
// arrive, what its servisan says, and the owner's settings with this month's cost. Each screen is
// checked against the layout rules. Screenshots go to e2e/artifacts/whatsapp/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'whatsapp');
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
  test(`automatic WhatsApp at ${String(width)}×${String(height)}`, async () => {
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
    await page.evaluate(() => {
      window.localStorage.clear();
      window.localStorage.setItem('bolusi.demo.attention', 'whatsapp=1');
    });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;

    // A new servisan at the counter: the question comes once the number can take WhatsApp.
    await page.getByTestId('repair.desk.board.newIntake').click();
    await page.getByTestId('repair.desk.intake.name').fill('Naomi Tabuni');
    await page.getByTestId('repair.desk.intake.phone').fill('081344229900');
    await expect(page.getByTestId('repair.desk.intake.messages')).toBeVisible();
    await check(`${size}-intake`);
    await page.getByTestId('repair.desk.intake.messages.yes').click();
    await check(`${size}-intake-yes`);
    await page.getByTestId('repair.desk.intake.name').fill('');
    await page.getByTestId('repair.desk.intake.phone').fill('');
    await page.getByTestId('nav.repair').click();
    await toBoard(page);

    await page.getByTestId('repair.desk.board').getByText('Perlu dikabari').first().click();
    await expect(page.getByTestId('repair.desk.board')).toContainText('Pesan tidak terkirim');
    await check(`${size}-not-delivered`);
    await page.getByText('Ester Mandowen').first().click();
    await expect(page.getByTestId('repair.desk.ticket.messages')).toContainText('Ya');
    await check(`${size}-not-delivered-ticket`);
    // Rung by hand: it is no longer news.
    await page.getByTestId('repair.desk.ticket.called').click();
    await expect(page.getByTestId('repair.desk.ticket.called')).toBeHidden();
    await page.getByTestId('repair.desk.ticket.messages').scrollIntoViewIfNeeded();
    await check(`${size}-ticket-answer`);

    // What a customer wrote back, over the price that still waits for their answer.
    await page.getByText('Maria Kogoya').first().click();
    const replies = page.getByTestId('repair.desk.ticket.replies');
    await expect(replies).toContainText('Setuju kak');
    await expect(replies).not.toContainText('Pesan suara');
    await replies.scrollIntoViewIfNeeded();
    await check(`${size}-replies`);
    await page.getByTestId('repair.desk.ticket.replies.earlier').click();
    await expect(replies).toContainText('Pesan suara');
    await replies.scrollIntoViewIfNeeded();
    await check(`${size}-replies-all`);

    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.settings').click();
    await page.getByTestId('desktop.settings.nav.messages').click();
    await expect(page.getByTestId('repair.desk.messages.month')).toContainText(
      'Batas hampir habis',
    );
    await check(`${size}-settings`);
    await page.getByTestId('repair.desk.messages.what').scrollIntoViewIfNeeded();
    await check(`${size}-settings-what`);
    await page.getByTestId('repair.desk.messages.limit').fill('400000');
    await page.getByTestId('repair.desk.messages.save').click();
    await expect(page.getByTestId('repair.desk.messages.month')).toContainText(
      'Habis, pesan berhenti',
    );
    await check(`${size}-settings-used-up`);
  });
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`linking the store's number at ${String(width)}×${String(height)}`, async () => {
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
    const args = ['--no-sandbox'];
    app = await electron.launch(
      INSTALLED === undefined
        ? { args: [...args, `${import.meta.dirname}/..`], env }
        : { executablePath: INSTALLED, args, env },
    );
    page = await app.firstWindow();
    await page.setViewportSize({ width, height });
    await toBoard(page);
    // No number yet, whatever the walk before this one left in the same folder.
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    const at = (testId: string) => page.getByTestId(`repair.desk.number${testId}`);
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.settings').click();
    await page.getByTestId('desktop.settings.nav.whatsAppNumber').click();

    // Nothing here is needed, and it says so before asking whose number it is.
    await expect(at('.optional')).toContainText('Tidak wajib');
    await check(`${size}-number-whose`);
    await at('.whose.store').click();
    // What it changes comes before anything is asked for.
    await expect(at('.changes')).toContainText('WhatsApp untuk Windows tidak dapat');
    await check(`${size}-number-begin`);
    await at('.next').click();
    await at('.phone').fill('12');
    await at('.begin').click();
    await expect(at('')).toContainText('Nomor belum benar.');
    await at('.begin').scrollIntoViewIfNeeded();
    await check(`${size}-number-bad`);
    await at('.phone').fill('0811 4800 1234');
    await at('.begin').click();
    await expect(at('.address')).toBeVisible();
    await expect(at('.waiting')).toBeVisible();
    await check(`${size}-number-steps`);
    await at('.address.copy').click();
    await expect(at('.address.copy')).toContainText('Disalin');

    // Another number was scanned: it is named, and can be linked instead.
    await expect(at('.other')).toBeVisible({ timeout: 20_000 });
    await at('.other').scrollIntoViewIfNeeded();
    await check(`${size}-number-other`);
    await at('.useOther').click();
    await expect(at('.key')).toBeVisible({ timeout: 20_000 });
    await at('.apiKey').fill('dh_live_contoh-salah');
    await at('.saveKey').click();
    await expect(at('.key')).toContainText('bukan untuk nomor ini');
    await check(`${size}-number-key-refused`);
    await at('.apiKey').fill('dh_live_contoh-toko-1234');
    await at('.saveKey').click();
    await expect(at('')).toContainText('Terhubung');
    await check(`${size}-number-linked`);
    await at('.web').scrollIntoViewIfNeeded();
    await check(`${size}-number-web`);
    await at('.unlink').click();
    await check(`${size}-number-unlink`);
    await at('.confirm').getByRole('button', { name: 'Putuskan nomor' }).click();

    // The owner's own WhatsApp instead: linked, left to another store, and taken up again.
    await at('.whose.mine').click();
    await expect(at('.changes')).toContainText('Chat pribadi ikut tersimpan');
    await check(`${size}-own-begin`);
    await at('.next').click();
    await at('.phone').fill('0812 4800 5678');
    await at('.begin').click();
    await expect(at('.waiting')).toBeVisible();
    await check(`${size}-own-steps`);
    await expect(at('.other')).toBeVisible({ timeout: 20_000 });
    await at('.useOther').click();
    await expect(at('.key')).toBeVisible({ timeout: 20_000 });
    await at('.apiKey').fill('dh_live_contoh-saya-1234');
    await at('.saveKey').click();
    await expect(at('')).toContainText('Hanya Anda');
    await check(`${size}-own-linked`);
    await at('.unlink').click();
    await check(`${size}-own-leave`);
    await at('.confirm').getByRole('button', { name: 'Berhenti gunakan nomor' }).click();
    await at('.whose.mine').click();
    await expect(at('.own')).toContainText('Bolusi Waisai');
    await check(`${size}-own-again`);
    await at('.useOwn').click();
    await expect(at('')).toContainText('Terhubung');

    // The automatic messages lead here while there is no number.
    await page.reload();
    await toBoard(page);
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.settings').click();
    await page.getByTestId('desktop.settings.nav.messages').click();
    await expect(page.getByTestId('repair.desk.messages.blocked')).toContainText('tidak wajib');
    await check(`${size}-messages-no-number`);
    await page.getByTestId('repair.desk.messages.link').click();
    await expect(at('.whose')).toBeVisible();
  });
}
