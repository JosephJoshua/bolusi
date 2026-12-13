// What a browser does differently from a counter PC, against a real server: it prints on office
// paper through its own print window, and takes a photo from its webcam or a saved picture.
import { expect, test, type Page } from '@playwright/test';

import { ownerBrowser, shot, startLane, type RunningLane } from './lane.js';

let running: RunningLane;
let page: Page;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  running = await startLane();
  page = await (await browser.newContext()).newPage();
  // The browser's print window, counted instead of opened: slips print from a hidden frame.
  await page.addInitScript(() => {
    window.print = () => {
      const top = window.top as unknown as { __prints?: number };
      top.__prints = (top.__prints ?? 0) + 1;
    };
  });
  await ownerBrowser(page, running);
});

test.afterAll(async () => {
  await running?.close();
});

test('Pengaturan names this browser and offers office paper only, A4 first', async () => {
  await page.getByTestId('nav.settings').click();
  await page.getByRole('button', { name: 'Browser ini' }).click();
  const panel = page.getByTestId('desktop.settings.computer');
  await expect(panel.getByRole('heading', { name: 'Browser ini' })).toBeVisible();
  await expect(panel).toContainText('Simpan sebagai PDF');
  const papers = page.getByTestId('repair.desk.printing');
  await expect(papers.getByRole('radio')).toHaveText(['A4', 'A5']);
  await expect(papers.getByRole('radio', { name: 'A4' })).toBeChecked();
  // A counter PC's setup guide (its printer, camera, start with Windows) is not a browser's.
  await expect(page.getByTestId('desktop.settings.setup')).toHaveCount(0);
  await shot(page, 'print-1-this-browser');
});

test('a test page goes to the browser’s print window', async () => {
  await page
    .getByTestId('repair.desk.printing')
    .getByRole('button', { name: 'Cetak halaman uji' })
    .click();
  await expect
    .poll(() => page.evaluate(() => (window as { __prints?: number }).__prints ?? 0))
    .toBe(1);
  await shot(page, 'print-2-test-page');
});

test('a photo comes from the webcam or from a saved picture', async () => {
  await page
    .getByRole('navigation', { name: 'Menu utama' })
    .getByRole('button', { name: 'Kas' })
    .click();
  await page.getByRole('button', { name: 'Uang keluar/masuk' }).click();
  await page.getByTestId('money.desk.move.kind.expense').click();
  await page.getByRole('button', { name: 'Ambil foto' }).click();
  const camera = page.getByTestId('desktop.camera');
  // The webcam is live, and a saved picture is offered beside it.
  await expect(camera.getByTestId('desktop.camera.shoot')).toBeEnabled({ timeout: 15_000 });
  await shot(page, 'photo-1-camera');
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#c33';
    context.fillRect(0, 0, 640, 480);
    return canvas.toDataURL('image/jpeg').split(',')[1]!;
  });
  const chooser = page.waitForEvent('filechooser');
  await camera.getByTestId('desktop.camera.file').click();
  await (
    await chooser
  ).setFiles({
    name: 'nota.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(jpeg, 'base64'),
  });
  await expect(camera).toHaveCount(0);
  await expect(page.getByRole('dialog').getByRole('img')).toBeVisible();
  await shot(page, 'photo-2-kept');
});
