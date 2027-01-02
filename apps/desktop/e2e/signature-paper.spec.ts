// A customer who signed on paper, at the PC: the photo of the paper, the signature taken from it,
// and both kept with the handover. Screenshots go to e2e/artifacts/signature-paper/.
import { mkdtempSync, readFileSync } from 'node:fs';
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'signature-paper');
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
      ladder: Object.values(desktopType).map((style) => style.size),
      fontScale: 1,
      minTarget: 24,
      primaryFill: themeVariables()['--b-primary'] ?? '',
      skip: [],
    },
    name,
  );
}

/** A made-up photo of a yellow nota with ruled lines, signed in blue, as a file to pick. */
async function signedNota(): Promise<Buffer> {
  // A real photo of paper may stand in, to look at the screens with.
  const given = process.env['BOLUSI_PAPER_PHOTO'];
  if (given !== undefined) return readFileSync(given);
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 900;
    const context = canvas.getContext('2d')!;
    const light = context.createLinearGradient(0, 0, 1200, 900);
    light.addColorStop(0, '#f2dd88');
    light.addColorStop(1, '#9c8c4e');
    context.fillStyle = light;
    context.fillRect(0, 0, 1200, 900);
    context.strokeStyle = '#a9a88f';
    context.lineWidth = 2;
    for (let y = 60; y < 900; y += 70) {
      context.beginPath();
      context.moveTo(40, y);
      context.lineTo(1160, y);
      context.stroke();
    }
    context.strokeStyle = '#26357c';
    context.lineWidth = 7;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(330, 560);
    context.bezierCurveTo(400, 300, 480, 340, 410, 500);
    context.bezierCurveTo(360, 620, 300, 590, 440, 480);
    context.bezierCurveTo(520, 400, 540, 580, 590, 470);
    context.bezierCurveTo(620, 400, 640, 570, 690, 470);
    context.bezierCurveTo(740, 380, 730, 580, 880, 440);
    context.stroke();
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]!;
  });
  return Buffer.from(data, 'base64');
}

for (const [width, height] of [
  [1024, 560],
  [1366, 768],
] as const) {
  test(`a signature from a photo of paper, at ${String(width)}×${String(height)}`, async () => {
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

    await page.getByTestId('repair.desk.board.views.pickup').click();
    await page.getByText('Ester Mandowen').click();
    await page.getByTestId('repair.desk.ticket.action.handover').click();
    await page.getByTestId('repair.desk.handover.signature').click();
    await page.getByTestId('desktop.signature.pad').waitFor();
    await check(`${String(width)}-pad`);

    await page.getByTestId('desktop.signature.paper').click();
    await expect(page.getByTestId('desktop.camera.shoot')).toBeEnabled();
    await check(`${String(width)}-camera`);
    const choosing = page.waitForEvent('filechooser');
    await page.getByTestId('desktop.camera.file').click();
    await (
      await choosing
    ).setFiles({ name: 'nota.jpg', mimeType: 'image/jpeg', buffer: await signedNota() });

    const signature = page.getByTestId('desktop.paper.signature');
    await expect(signature).toBeVisible();
    await check(`${String(width)}-found`);

    // Dragged by its middle the box moves, and what it holds is read again.
    const first = await signature.getAttribute('src');
    const box = (await page.getByTestId('desktop.paper.box').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 5 });
    await expect(page.getByTestId('desktop.paper.use')).toBeDisabled();
    await page.mouse.up();
    await expect(signature).not.toHaveAttribute('src', first!);
    await check(`${String(width)}-moved`);

    await page.getByTestId('desktop.paper.use').click();
    await expect(page.getByTestId('desktop.paper')).toBeHidden();
    await expect(page.getByTestId('repair.desk.handover.signature').locator('img')).toBeVisible();
    await check(`${String(width)}-kept`);
  });
}
