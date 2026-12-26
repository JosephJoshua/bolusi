// Pictures pasted and dropped into chat on the PC, and links and numbers in its messages, at the
// counter sizes. The picture and the files are real ones, let go through the browser's own drag.
// Screenshots go to e2e/artifacts/chat-incoming/.
import { mkdtempSync, writeFileSync } from 'node:fs';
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
import { toBoard } from './sidebar.js';

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'chat-incoming');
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

/** Real picture files, drawn by the page itself. */
async function drawPictures(page: Page, dir: string, count: number): Promise<string[]> {
  const drawn = await page.evaluate((many) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const context = canvas.getContext('2d')!;
    return Array.from({ length: many }, (_, at) => {
      context.fillStyle = `hsl(${String(at * 30)} 45% 55%)`;
      context.fillRect(0, 0, 640, 480);
      context.fillStyle = '#fff';
      context.font = 'bold 200px sans-serif';
      context.fillText(String(at + 1), 220, 310);
      return canvas.toDataURL('image/png').split(',')[1]!;
    });
  }, count);
  return drawn.map((data, at) => {
    const file = path.join(dir, `foto-${String(at + 1)}.png`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    return file;
  });
}

/** Files from outside dragged over a point of the window, as Windows Explorer does it. */
async function drag(
  page: Page,
  files: readonly string[],
  at: { readonly x: number; readonly y: number },
) {
  const session = await page.context().newCDPSession(page);
  const send = (type: 'dragEnter' | 'dragOver' | 'drop') =>
    session.send('Input.dispatchDragEvent', {
      type,
      ...at,
      data: { items: [], files: [...files], dragOperationsMask: 1 },
    });
  await send('dragEnter');
  await send('dragOver');
  return { drop: () => send('drop') };
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`pictures come into chat, and links leave it, at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    const dataDir = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: dataDir };
    const args = ['--no-sandbox'];
    app = await electron.launch(
      INSTALLED === undefined
        ? { args: [...args, `${import.meta.dirname}/..`], env }
        : { executablePath: INSTALLED, args, env },
    );
    // What the app hands to the PC's own browser is kept here instead.
    await app.evaluate(({ shell }) => {
      const held = globalThis as unknown as { opened: string[] };
      held.opened = [];
      shell.openExternal = (url: string) => {
        held.opened.push(url);
        return Promise.resolve();
      };
    });
    const opened = () =>
      app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened.at(-1));
    const page = await app.firstWindow();
    await page.setViewportSize({ width, height });
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    const address = page.url();
    const pictures = await drawPictures(page, dataDir, 12);
    const pdf = path.join(dataDir, 'Nota supplier.pdf');
    writeFileSync(pdf, '%PDF-1.4\n%%EOF\n');
    const program = path.join(dataDir, 'hadiah.exe');
    writeFileSync(program, 'MZ');

    // Let go where nothing takes it, a file does nothing: the app stays.
    await (await drag(page, pictures.slice(0, 1), { x: 500, y: 300 })).drop();
    await page.waitForTimeout(300);
    expect(page.url()).toBe(address);

    await page.getByTestId('nav.chat').click();
    const list = page.getByTestId('desktop.chat.list');
    await list.getByText('Bolusi Sorong').click();
    const room = page.getByTestId('desktop.chat.room');
    const box = (await room.boundingBox())!;
    const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const staged = page.getByTestId('desktop.chat.staged').getByRole('listitem');

    // Dropped in the conversation, away from the edges where a held file scrolls the lines.
    const three = await drag(page, pictures.slice(0, 3), middle);
    await expect(page.getByTestId('desktop.chat.drop')).toBeVisible();
    await check(page, `drop-area-${size}`);
    await three.drop();
    await expect(page.getByTestId('desktop.chat.drop')).toHaveCount(0);
    await expect(staged).toHaveCount(3);
    const field = room.getByRole('textbox', { name: 'Pesan' });
    await expect(field).toBeFocused();

    // Pasted from the clipboard; pasted words still go into the field.
    await app.evaluate(async ({ clipboard, ClipboardItem, nativeImage }, file) => {
      const png = new Uint8Array(nativeImage.createFromPath(file).toPNG());
      await clipboard.write([
        new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) }),
      ]);
    }, pictures[3]!);
    await page.keyboard.press('Control+V');
    await expect(staged).toHaveCount(4);
    await app.evaluate(({ clipboard }) => clipboard.writeText('LCD A12'));
    await page.keyboard.press('Control+V');
    await expect(field).toHaveValue('LCD A12');
    await expect(staged).toHaveCount(4);
    await pointerAway(page);
    await check(page, `staged-${size}`);

    // A kind the chat does not send is refused; a document beside photos too.
    await (await drag(page, [program], middle)).drop();
    await expect(page.getByTestId('desktop.chat.photo.note')).toContainText(
      'Hanya foto, video, dan dokumen',
    );
    await (await drag(page, [pdf], middle)).drop();
    await expect(page.getByTestId('desktop.chat.photo.note')).toContainText('satu per satu');

    // Eleven and twelve do not fit.
    await (await drag(page, pictures.slice(4), middle)).drop();
    await expect(staged).toHaveCount(10);
    await expect(page.getByTestId('desktop.chat.photo.note')).toContainText('Maksimal 10 foto');
    await check(page, `ten-${size}`);
    const fourth = await drag(page, pictures.slice(0, 1), middle);
    await expect(page.getByTestId('desktop.chat.drop')).toContainText(
      'Sudah 10 foto. Hapus satu dulu.',
    );
    await check(page, `drop-full-${size}`);
    await fourth.drop();
    await page.getByTestId('desktop.chat.staged.remove').first().click();
    await expect(staged).toHaveCount(9);
    await page.getByTestId('desktop.chat.composer.send').click();
    await expect(page.getByTestId('desktop.chat.staged')).toHaveCount(0);

    // A PDF alone is staged as a chosen one is.
    await (await drag(page, [pdf], middle)).drop();
    await expect(page.getByTestId('desktop.chat.staged.file')).toContainText('Nota supplier.pdf');
    await page.getByTestId('desktop.chat.staged.remove').click();

    // An address in one's own message opens in the browser; a number asks first.
    const links = room.getByTestId('desktop.chat.link');
    await links.filter({ hasText: 'sumberjaya' }).scrollIntoViewIfNeeded();
    await pointerAway(page);
    await check(page, `links-${size}`);
    await links.filter({ hasText: 'sumberjaya' }).click();
    await expect.poll(opened).toBe('https://www.sumberjaya.example/katalog/baterai/a12-original');
    await links.filter({ hasText: '0812' }).click();
    await expect(page.getByRole('menuitem', { name: 'Salin nomor' })).toBeVisible();
    await check(page, `number-${size}`);
    await page.getByRole('menuitem', { name: 'Chat di WhatsApp' }).click();
    await expect.poll(opened).toBe('https://wa.me/6281234567890?text=');
    expect(page.url()).toBe(address);
  });
}
