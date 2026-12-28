// Tanya AI on the PC: several pieces of work from one question, a reminder switched off by asking,
// and an answer that goes on while another page is open. Checked against the layout rules at the
// counter sizes. Screenshots go to e2e/artifacts/tanya-ai/.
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
import { navButton, openPlace, toBoard } from './sidebar.js';

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'tanya-ai');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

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

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`Tanya AI at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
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
    // Tanya AI is an owner's.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    const size = `${String(width)}x${String(height)}`;
    const turn = () => page.getByTestId('desktop.assistant.turn').last();
    const ask = async (question: string) => {
      await page.getByTestId('desktop.assistant.composer.field').fill(question);
      await page.getByTestId('desktop.assistant.composer.send').click();
    };
    const open = async () => {
      await openPlace(page, 'Beranda');
      await navButton(page, 'Ringkasan').first().click();
      await page.getByTestId('desktop.beranda.ask').click();
    };
    await open();

    await ask('Catat listrik 350 ribu, terus ingatkan setiap Senin soal pembayaran');
    await expect(turn()).toContainText('Periksa satu per satu.');
    await expect(turn().getByTestId('desktop.assistant.draft')).toHaveCount(2);
    // Read from the top: the first card is not missed.
    await expect(turn().getByText('1 dari 2')).toBeInViewport();
    await check(page, `several-${size}`);
    await turn().getByTestId('desktop.assistant.draft').last().scrollIntoViewIfNeeded();
    await check(page, `several-end-${size}`);

    // Off by asking; its switch under the answer puts it back on.
    await ask('Matikan pengingat listrik');
    const switched = turn().getByTestId('desktop.assistant.switched');
    await expect(switched.getByRole('switch')).not.toBeChecked();
    await check(page, `switched-${size}`);
    await switched.getByRole('switch').click();
    await expect(switched.getByRole('switch')).toBeChecked();

    // Left while it is answered, it is there on coming back.
    await ask('Berapa servisan masuk minggu ini?');
    await expect(page.getByTestId('desktop.assistant.turn')).toHaveCount(3);
    await page.getByTestId('nav.chat').click();
    await expect(page.getByTestId('desktop.chat.list')).toBeVisible();
    await open();
    await expect(page.getByTestId('desktop.assistant.turn')).toHaveCount(3);
    await expect(turn().getByTestId('desktop.assistant.helpful')).toBeVisible();
    await expect(turn().getByTestId('desktop.assistant.answer')).toBeInViewport();
    await check(page, `back-${size}`);
  });
}
