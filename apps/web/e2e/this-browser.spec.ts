// What a browser does differently from a counter PC, against a real server: it prints on office
// paper through its own print window, shelf labels on A4 sheets, and takes a photo from its webcam
// or a saved picture.
import { expect, test, type Page } from '@playwright/test';

import { ownerBrowser, shot, startLane, type RunningLane } from './lane.js';

let running: RunningLane;
let page: Page;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  running = await startLane();
  page = await (await browser.newContext()).newPage();
  // The browser's print window, counted instead of opened.
  await page.addInitScript(() => {
    window.print = () => {
      const tab = window as { __prints?: number };
      tab.__prints = (tab.__prints ?? 0) + 1;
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
  // On paper the tab is the page alone, whenever the browser draws it.
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('body > [data-print-page] .copy')).toBeVisible();
  await expect(page.locator('#root')).toBeHidden();
  await shot(page, 'print-2-test-page');
  await page.emulateMedia({ media: null });
  await expect(page.locator('body > [data-print-page]')).toBeHidden();
  await expect(page.locator('#root')).toBeVisible();
});

test('shelf labels print on an A4 sheet, from the first unused place', async () => {
  await page.getByTestId('nav.parts').first().click();
  await page.getByTestId('inventory.desk.add').click();
  const form = page.getByTestId('inventory.desk.form');
  await form.getByTestId('inventory.desk.form.name').fill('Tempered glass Redmi Note 13');
  await form.getByRole('button', { name: 'Simpan' }).click();
  await expect(form).toHaveCount(0);

  await page.getByTestId('inventory.desk.labelsOpen').click();
  const dialog = page.getByTestId('inventory.desk.labels');
  await expect(dialog).toContainText('36 per lembar A4');
  const search = dialog.getByTestId('inventory.desk.labels.part.search');
  await (
    (await search.evaluate((node) => node.tagName)) === 'INPUT' ? search : search.locator('input')
  ).fill('tempered');
  await page.locator('[data-testid^="inventory.desk.labels.part.choice."]').first().click();
  // No label printer to pick in a browser: the sheet, and where on it the first label goes.
  await expect(dialog.getByTestId('inventory.desk.labels.printer')).toHaveCount(0);
  // It has no sell price yet: a plain barcode label.
  await dialog.getByTestId('inventory.desk.labels.withPrice').click();
  await dialog
    .locator('input[data-testid^="inventory.desk.labels.line."][data-testid$=".copies"]')
    .fill('3');
  await dialog.getByTestId('inventory.desk.labels.sheet.map.7').click();
  await expect(dialog.getByTestId('inventory.desk.labels.sheet.startAt')).toHaveValue('7');
  await expect(dialog.getByTestId('inventory.desk.labels.sheet.count')).toHaveText('1 lembar');
  await shot(page, 'labels-1-sheet');

  const before = await page.evaluate(() => (window as { __prints?: number }).__prints ?? 0);
  await dialog.getByRole('button', { name: 'Cetak 3 label' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as { __prints?: number }).__prints ?? 0))
    .toBe(before + 1);
  await expect(page.getByText('Jendela cetak dibuka.')).toBeVisible();
  const sheet = await page.evaluate(
    () =>
      (document.head.textContent ?? '') +
      (document.querySelector('body > [data-print-page]')?.shadowRoot?.innerHTML ?? ''),
  );
  expect(sheet).toContain('@page{size:A4;margin:0}');
  expect(sheet.match(/<div class="cell"><\/div>/g)).toHaveLength(6);
  expect(sheet.match(/<use href="#l0">/g)).toHaveLength(3);
  expect(sheet).toContain('Tempered glass');
  await shot(page, 'labels-2-printed');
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

test('the main owner who forgot their PIN makes a new one with the account password', async () => {
  await page.reload();
  await page
    .getByRole('button', { name: /Pemilik/ })
    .first()
    .click();
  await page.getByTestId('pin.forgot').click();
  await shot(page, 'forgotten-pin-1-password');
  const { oneTimePassword } = running.lane.credentials;
  for (const [password, answer] of [
    ['bukan kata sandi saya', 'Kata sandi salah.'],
    [oneTimePassword, null],
  ] as const) {
    await page.getByTestId('pin.forgotten.password').fill(password);
    await page.getByTestId('pin.forgotten.next').click();
    await expect(page.getByTestId('pin.forgotten.new')).toContainText('Buat PIN baru');
    await page.keyboard.type('604817');
    await expect(page.getByTestId('pin.forgotten.new')).toContainText('Ulangi PIN baru');
    await page.keyboard.type('604817');
    if (answer !== null) {
      await expect(page.getByText(answer)).toBeVisible();
      await shot(page, 'forgotten-pin-2-wrong');
    }
  }
  await expect(page.getByRole('navigation').first()).toBeVisible({ timeout: 30_000 });

  // The old one opens nothing any more; the new one does.
  await page.reload();
  await page
    .getByRole('button', { name: /Pemilik/ })
    .first()
    .click();
  await page.keyboard.type(running.lane.credentials.pin);
  await expect(page.getByTestId('pin.message')).toContainText('PIN salah');
  await page.keyboard.type('604817');
  await expect(page.getByRole('navigation').first()).toBeVisible({ timeout: 30_000 });
});
