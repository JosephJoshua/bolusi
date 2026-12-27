// Moving the promised day, leaving a note, and naming who collected a phone on the PC, each step
// checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/ready-by-notes/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'ready-by-notes');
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
  test(`the promised day, a note and who collected at ${String(width)}×${String(height)}`, async () => {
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
    await page.evaluate(() => {
      window.localStorage.clear();
      window.localStorage.setItem('bolusi.demo.attention', 'bon=500000');
    });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    const openTicket = async (number: string, name: string): Promise<void> => {
      await page.getByTestId('nav.repair').click();
      await page.getByTestId('repair.desk.board.search').fill(number);
      await page.getByText(name).first().click();
    };

    // At the intake it is one line until it is needed.
    await page.keyboard.press('F2');
    await page.getByTestId('repair.desk.intake.addRisks').scrollIntoViewIfNeeded();
    await check(`intake-risks-link-${size}`);
    await page.getByTestId('repair.desk.intake.addRisks').click();
    await page.getByTestId('repair.desk.intake.risks.data').scrollIntoViewIfNeeded();
    await check(`intake-risks-${size}`);

    await page.reload();
    await toBoard(page);
    await openTicket('K7Q-0012', 'Yohanis Wenda');
    await page.getByTestId('repair.desk.ticket.readyBy').scrollIntoViewIfNeeded();
    await check(`fact-${size}`);
    await page.getByTestId('repair.desk.ticket.action.changeReadyBy').click();
    await expect(page.getByTestId('repair.desk.readyBy.submit')).toBeDisabled();
    await page.getByTestId('repair.desk.readyBy.day.7').click();
    await check(`ready-by-${size}`);
    await page.getByTestId('repair.desk.readyBy.saveOnly').click();
    await expect(page.getByTestId('repair.desk.readyBy')).toBeHidden();
    await expect(page.getByTestId('repair.desk.ticket.history')).toContainText(
      'Estimasi selesai diubah',
    );

    await page.getByTestId('repair.desk.ticket.more').click();
    await check(`more-${size}`);
    await page.getByRole('menuitem', { name: 'Tulis catatan' }).click();
    await page.getByTestId('repair.desk.addNote.note').fill('Telepon pelanggan sore saja.');
    await check(`note-${size}`);
    await page.getByTestId('repair.desk.addNote.submit').click();
    const notes = page.getByTestId('repair.desk.ticket.notes');
    await expect(notes).toContainText('Telepon pelanggan sore saja.');
    await notes.scrollIntoViewIfNeeded();
    await check(`notes-${size}`);

    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: 'Catat risiko dan izin data' }).click();
    const risks = page.getByTestId('repair.desk.agreeRisks');
    await expect(page.getByTestId('repair.desk.agreeRisks.submit')).toBeDisabled();
    await check(`risks-empty-${size}`);
    await risks.getByRole('button', { name: 'HP bisa mati total' }).click();
    await risks.getByText('Jangan', { exact: true }).click();
    await check(`risks-${size}`);
    await page.getByTestId('repair.desk.agreeRisks.submit').click();
    const agreed = page.getByTestId('repair.desk.ticket.risks');
    await expect(agreed).toContainText('Data jangan dihapus');
    await agreed.scrollIntoViewIfNeeded();
    await check(`risks-shown-${size}`);

    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: 'Catat telepon' }).click();
    await page.getByTestId('repair.desk.logCall').getByText('Tidak diangkat').click();
    await check(`call-${size}`);
    await page.getByTestId('repair.desk.logCall.submit').click();
    await expect(page.getByTestId('repair.desk.ticket.lastCall')).toContainText('Tidak diangkat');
    await page.getByTestId('repair.desk.ticket.action.correctDetails').click();
    await check(`other-phone-link-${size}`);
    await page.getByTestId('repair.desk.intake.addOther').click();
    await page.getByTestId('repair.desk.intake.otherPhone').fill('081355556666');
    await check(`other-phone-${size}`);
    await page.getByTestId('repair.desk.correct.submit').click();
    await expect(page.getByTestId('repair.desk.ticket.otherPhone')).toBeVisible();
    await check(`called-${size}`);
    // Two numbers now, so a call says which was rung.
    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: 'Catat telepon' }).click();
    const logCall = page.getByTestId('repair.desk.logCall');
    await logCall.getByText('0813-5555-6666').click();
    await logCall.getByText('Diangkat', { exact: true }).click();
    await check(`call-two-${size}`);
    await page.getByTestId('repair.desk.logCall.submit').click();
    await expect(page.getByTestId('repair.desk.ticket.lastCall')).toContainText('5555');
    await page.getByTestId('repair.desk.ticket.lastCall').scrollIntoViewIfNeeded();
    await check(`last-call-${size}`);

    // Someone other than the customer takes a finished phone home, and the servisan names them.
    await openTicket('K7Q-0009', 'Ester Mandowen');
    await page.getByTestId('repair.desk.ticket.action.handover').click();
    await page.getByTestId('repair.desk.handover.payLater').click();
    const checks = page.getByTestId('repair.desk.handover.checks').getByRole('button');
    for (const line of await checks.all()) await line.click();
    await page.getByTestId('repair.desk.handover.photo').click();
    const camera = page.getByTestId('desktop.camera');
    await camera.getByTestId('desktop.camera.shoot').click();
    await camera.getByTestId('desktop.camera.use').click();
    await page.getByTestId('repair.desk.handover.otherTaker').scrollIntoViewIfNeeded();
    await check(`other-taker-link-${size}`);
    await page.getByTestId('repair.desk.handover.otherTaker').click();
    await page.getByTestId('repair.desk.handover.collectedBy').fill('Maria (adik)');
    await check(`other-taker-${size}`);
    await page.getByTestId('repair.desk.handover.signature').click();
    // Measured once the dialog stopped moving, or the stroke lands beside the pad.
    await page.getByTestId('desktop.signature.pad').hover();
    const pad = (await page.getByTestId('desktop.signature.pad').boundingBox())!;
    await page.mouse.move(pad.x + pad.width * 0.2, pad.y + pad.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(pad.x + pad.width * 0.8, pad.y + pad.height * 0.3, { steps: 8 });
    await page.mouse.up();
    await page.getByTestId('desktop.signature.use').click();
    await page.getByTestId('repair.desk.handover.submit').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Kembali' }).click();
    const taker = page.getByTestId('repair.desk.ticket.collectedBy');
    await expect(taker).toContainText('Maria (adik)');
    await taker.scrollIntoViewIfNeeded();
    await check(`collected-by-${size}`);
  });
}
