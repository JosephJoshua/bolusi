// The counter screens in the real Electron window: the parts jsdom cannot judge, namely keyboard
// handling across dialogs and how the board fits common counter PC screens.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

import { openAttentionKind } from './attention-kind.js';
import { navButton, openPlace, toBoard, openView } from './sidebar.js';
import { shoot } from './shoot.js';

// A fresh profile for this file, so a setting saved by an earlier run (the sidebar left expanded)
// never changes the layout these tests measure. Restarts within the file keep it.
const DATA_DIR = mkdtempSync(join(tmpdir(), 'bolusi-e2e-'));

let app: ElectronApplication;
let page: Page;

// The built app from the source tree, or an installed copy when BOLUSI_E2E_EXECUTABLE names its
// exe (the Windows CI job installs the fresh installer and runs these tests against it).
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];
// Chromium's built-in test pattern stands in for a webcam; the app's own permission rules still
// decide whether the page may use it.
const FLAGS = ['--no-sandbox', '--use-fake-device-for-media-stream'];
const TILES = '[data-testid^="repair.desk.intake.photo."]:not([data-testid$=".all"])';

async function launch(flags: readonly string[] = FLAGS): Promise<void> {
  // No sandbox: CI runs as a user the Chromium sandbox helper refuses. The app's own window
  // settings are unchanged.
  // These screens run over the seeded demo; the live app has its own tests.
  const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
  app = await electron.launch(
    INSTALLED === undefined
      ? { args: [...flags, `${import.meta.dirname}/..`], env }
      : { executablePath: INSTALLED, args: [...flags], env },
  );
  page = await app.firstWindow();
  // Electron shows no dialog for an unload the page holds back (the close guard); Playwright still
  // reports one, and answering it itself fails. Taking it over leaves the page's question alone.
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
  await toBoard(page);
  // The installed app ignores BOLUSI_DESKTOP_DATA_DIR, so its page settings (the sidebar) are wiped
  // here too: every test starts from the layout a fresh install shows.
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await toBoard(page);
}

test.beforeEach(() => launch());

test.afterEach(async () => {
  // Quits outright: a test may end with a dialog open, which the close guard would ask about.
  // A test that closed the window itself has already quit the app.
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

test('Escape closes the dialog and keeps the servisan open; a second Escape closes it', async () => {
  await page.getByText('Maria Kogoya').click();
  await page.getByTestId('repair.desk.ticket.action.decidePrice').click();
  await expect(page.getByTestId('repair.desk.proposal')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('repair.desk.proposal')).toBeHidden();
  await expect(page.getByTestId('repair.desk.ticket.customer')).toHaveText('Maria Kogoya');

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('repair.desk.ticket.customer')).toBeHidden();
});

test('Tunggu sparepart can name the part awaited, shown on the servisan', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Budi Santoso' }).click();
  await toBoard(page);
  await page.getByText('Maria Kogoya').click();
  await page.getByTestId('repair.desk.ticket.action.waitForParts').click();
  await page.getByTestId('repair.desk.waitForParts.note').fill('Menunggu kiriman');
  await page.getByTestId('repair.desk.waitForParts.part.pick').click();
  const choices = page.locator('[data-testid^="repair.desk.waitForParts.pick.choice."]');
  await choices.first().waitFor();
  const name = (await choices.first().innerText()).split('\n')[0] ?? '';
  await choices.first().click();
  await expect(page.getByTestId('repair.desk.waitForParts')).toContainText(name);
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'part', 'picked.png') });
  await page.getByTestId('repair.desk.waitForParts.submit').click();
  await expect(page.getByTestId('repair.desk.ticket.awaitedPart')).toContainText(name);
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'part', 'awaited.png') });
});

test('Perlu dicek lists a priced servisan with no repair type and a removed accessory', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await page.getByTestId('nav.attention').click();
  await page.getByTestId('repair.desk.attention').waitFor();
  await openAttentionKind(page, /Harga tanpa jenis perbaikan/);
  await page.getByTestId('repair.desk.attention.noRepairTypes').waitFor();
  await shoot(page, {
    path: join(import.meta.dirname, 'artifacts', 'part', 'no-repair-type.png'),
  });
  await openAttentionKind(page, /Kelengkapan dihapus/);
  await page.getByTestId('repair.desk.attention.accessoryRemoveds').waitFor();
  await page
    .locator('[data-testid^="repair.desk.attention.accessoryRemoveds.row."]')
    .first()
    .click();
  await expect(page.getByTestId('repair.desk.attention.flagged')).toContainText('Casing');
  // The pane fades in; the picture waits for it to settle.
  await page.waitForTimeout(400);
  await shoot(page, {
    path: join(import.meta.dirname, 'artifacts', 'part', 'accessory-removed.png'),
  });
});

test('a wrong Tunggu sparepart is taken back from the Batalkan toast, over the open servisan', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Budi Santoso' }).click();
  await toBoard(page);
  await page.getByText('Maria Kogoya').click();
  await page.getByTestId('repair.desk.ticket.action.waitForParts').click();
  await page.getByTestId('repair.desk.waitForParts.note').fill('Baterai');
  await page.getByTestId('repair.desk.waitForParts.submit').click();
  const toast = page.getByTestId('toast');
  await expect(toast).toContainText('Ditandai tunggu sparepart.');
  // It sits over the page without covering the servisan's next step.
  await expect(page.getByTestId('repair.desk.ticket.action.resume')).toBeInViewport({ ratio: 1 });
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'undo', 'offered.png') });
  await page.getByTestId('toast.action').click();
  await expect(toast).toBeHidden();
  await expect(page.getByTestId('repair.desk.ticket.action.waitForParts')).toBeVisible();

  // Only the newest step on the servisan can be taken back: the earlier note loses its Batalkan,
  // and with nothing left to offer it makes way for the new one.
  await page.getByTestId('repair.desk.ticket.action.waitForParts').click();
  await page.getByTestId('repair.desk.waitForParts.note').fill('Baterai');
  await page.getByTestId('repair.desk.waitForParts.submit').click();
  await page.getByTestId('repair.desk.ticket.action.resume').click();
  await expect(toast).toHaveCount(1);
  await expect(toast).toContainText('Servisan mulai dikerjakan.');
  await expect(toast.getByTestId('toast.action')).toHaveCount(1);
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'undo', 'stacked.png') });
  // On a small window it still keeps to the bottom left, clear of the open servisan.
  await page.setViewportSize({ width: 1024, height: 520 });
  await expect(page.getByTestId('nav.sidebar')).toHaveJSProperty('offsetWidth', 64);
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'undo', 'small.png') });

  // The note stays with Servisan: opening Pengaturan drops it at once, well inside its window.
  await page.getByTestId('nav.settings').click();
  await expect(toast).toHaveCount(0, { timeout: 500 });
  await shoot(page, {
    path: join(import.meta.dirname, 'artifacts', 'undo', 'other-place.png'),
  });
});

test('several ticked servisan go to one technician from the bulk bar', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  // A manager hands out the morning's work.
  await page.getByRole('menuitem', { name: 'Maria Kogoya' }).click();
  await page.getByTestId('nav.repair').click();
  await page.getByTestId('repair.desk.board.views.unassigned').click();
  const boxes = page.locator('[data-testid^="repair.desk.board.table.check."]');
  await boxes.nth(0).click();
  await boxes.nth(2).click({ modifiers: ['Shift'] });
  const bar = page.getByTestId('repair.desk.board.bulk');
  await expect(bar).toContainText('3 dipilih');
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'bulk', 'ticked.png') });
  await page.getByTestId('repair.desk.board.bulk.assign').click();
  const dialog = page.getByTestId('repair.desk.assignMany');
  await expect(dialog).toContainText('Pilih teknisi untuk 3 servisan');
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'bulk', 'assign.png') });
  await dialog.getByRole('button', { name: /Budi Santoso/ }).click();
  await expect(page.getByTestId('toast')).toContainText('3 servisan diberikan ke Budi Santoso.');
  await expect(bar).toBeHidden();
  await expect(boxes).toHaveCount(2);
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'bulk', 'done.png') });
  // Batalkan takes all three back to no technician.
  await page.getByTestId('toast').getByTestId('toast.action').click();
  await expect(boxes).toHaveCount(5);
});

test('F2 does not start an intake while a dialog is open', async () => {
  await page.getByText('Maria Kogoya').click();
  await page.getByTestId('repair.desk.ticket.action.decidePrice').click();
  await page.keyboard.press('F2');
  await expect(page.getByTestId('repair.desk.intake')).toBeHidden();
});

for (const [width, height] of [
  [1024, 600],
  [1024, 640],
  [1280, 720],
  [1366, 768],
  [1536, 864],
  [1920, 1080],
  [2560, 1440],
] as const) {
  test(`the board fits a ${String(width)}×${String(height)} screen, with and without a servisan open`, async () => {
    await page.setViewportSize({ width, height });
    // The board lays itself out again after the window changes size (its columns and page follow
    // the room there is), so each measure is of the settled layout: polled, not read once.
    const fits = async (paneOpen: boolean): Promise<void> => {
      const table = page.getByTestId('repair.desk.board.table');
      await expect
        .poll(() =>
          table.evaluate((grid) =>
            [...grid.querySelectorAll('[role="row"]')].some(
              (row) => row.scrollWidth > row.clientWidth + 1,
            ),
          ),
        )
        .toBe(false);
      // Customer names show in full; only free text such as a complaint may be cut.
      await expect
        .poll(() =>
          table.evaluate((grid) => {
            const headers = [...grid.querySelectorAll('[role="columnheader"]')];
            const column = headers.findIndex(
              (header) => header.textContent?.trim() === 'Pelanggan',
            );
            return [...grid.querySelectorAll('[role="row"]')]
              .slice(1)
              .map((row) => row.children[column]?.querySelector('.truncate'))
              .filter((name) => name != null && name.scrollWidth > name.clientWidth)
              .map((name) => name!.textContent);
          }),
        )
        .toEqual([]);
      // The queues stay on one line: those past the edge wait in the menu beside them, and every
      // one in sight shows whole.
      const views = page.getByTestId('repair.desk.board.views');
      await expect.poll(async () => (await views.boundingBox())!.height).toBeLessThan(48);
      await expect(page.getByTestId('repair.desk.board.views.more')).toBeInViewport({ ratio: 1 });
      await expect
        .poll(() =>
          views.evaluate((row) => {
            const edge = row.getBoundingClientRect().right + 1;
            return [...row.querySelectorAll('[role="tab"]')]
              .filter((tab) => getComputedStyle(tab).visibility !== 'hidden')
              .filter((tab) => tab.getBoundingClientRect().right > edge)
              .map((tab) => tab.textContent);
          }),
        )
        .toEqual([]);
      await expect(page.getByTestId('repair.desk.board.views.active')).toBeInViewport({ ratio: 1 });
      // Every filter shows whole: none runs under the toolbar's faded edge.
      const filters = page.getByTestId('repair.desk.board.table.filters').locator('> div').first();
      await expect
        .poll(() => filters.evaluate((row) => row.scrollWidth <= row.clientWidth + 1))
        .toBe(true);
      if (paneOpen) {
        // The servisan sits beside the table, never over part of it (its pane shows the total).
        const tableBox = (await table.boundingBox())!;
        const paneBox = (await page.getByTestId('repair.desk.ticket').boundingBox())!;
        expect(paneBox.x).toBeGreaterThanOrEqual(tableBox.x + tableBox.width - 1);
      } else {
        await expect(page.getByRole('columnheader', { name: 'Total' })).toBeInViewport({
          ratio: 1,
        });
      }
      // Only the table and the pane scroll; the window never does, so paging stays in reach.
      await expect
        .poll(() =>
          page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight),
        )
        .toBe(true);
      await expect(page.getByTestId('repair.desk.board.table.pagination')).toBeInViewport({
        ratio: 1,
      });
    };
    await fits(false);
    await page.getByText('Maria Kogoya').click();
    await expect(page.getByTestId('repair.desk.ticket.customer')).toBeVisible();
    await fits(true);
  });
}

for (const [width, height, sidebar] of [
  [1024, 640, 'expanded'],
  [1024, 640, 'collapsed'],
  [1366, 768, 'expanded'],
  [2560, 1440, 'expanded'],
] as const) {
  test(`the intake fits a ${String(width)}×${String(height)} screen with the sidebar ${sidebar}`, async () => {
    await page.setViewportSize({ width, height });
    await page.evaluate((state) => localStorage.setItem('bolusi.sidebar', state), sidebar);
    await page.reload();
    await toBoard(page);
    await expect(page.getByTestId('desktop.shell')).toHaveAttribute('data-sidebar', sidebar);
    await page.keyboard.press('F2');
    await expect(page.getByTestId('repair.desk.intake')).toBeVisible();
    // Nothing sticks out sideways or spills out of its box, such as the save button's label.
    const spilled = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="repair.desk.intake"] *')]
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width > 0 && (box.right > window.innerWidth + 1 || box.left < -1);
        })
        .map((el) => el.outerHTML.slice(0, 80)),
    );
    expect(spilled).toEqual([]);
    const save = page.getByTestId('repair.desk.intake.save');
    expect(
      await save.evaluate((button) =>
        [button, ...button.querySelectorAll('*')].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
    ).toBe(true);
  });
}

test('an owner reaches every queue beside an open servisan on a 1366×768 screen', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Yosua Wonda' }).click();
  // An owner opens on Perlu dicek; the board is a sidebar item away.
  await expect(page.getByTestId('repair.desk.attention')).toBeVisible();
  await page.getByTestId('nav.repair').click();
  await openView(page, 'cancelled');
  await page.getByText('Lince Wakerkwa').click();
  await expect(page.getByTestId('repair.desk.ticket.customer')).toBeVisible();
  const views = page.getByTestId('repair.desk.board.views');
  // One line of queues; the picked one is scrolled into sight, the others a scroll away.
  expect((await views.boundingBox())!.height).toBeLessThan(48);
  await expect(page.getByTestId('repair.desk.board.views.cancelled')).toBeInViewport({ ratio: 1 });
  await page.getByTestId('repair.desk.board.views.active').click();
  await expect(page.getByTestId('repair.desk.board.views.active')).toBeInViewport({ ratio: 1 });
  await openView(page, 'cancelled');
  // Nor is a filter cut off at the toolbar's edge.
  await expect(page.getByTestId('repair.desk.filter.priceWaiting')).toBeInViewport({ ratio: 1 });
  const toolbar = (await page.getByTestId('repair.desk.board.table.filters').boundingBox())!;
  const price = (await page.getByTestId('repair.desk.filter.priceWaiting').boundingBox())!;
  expect(price.x + price.width).toBeLessThanOrEqual(toolbar.x + toolbar.width);
});

test('a part in another Kualitas shows on its servisan and in Perlu dicek until it is checked', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Yosua Wonda' }).click();
  await expect(page.getByTestId('repair.desk.attention')).toBeVisible();
  await page.getByTestId('nav.repair').click();
  // Maria's charging port was agreed at Original; a KW screen is taken for it.
  await page.getByText('Maria Kogoya').click();
  await page.getByTestId('repair.desk.ticket.parts.take').click();
  await page.getByTestId('inventory.desk.take.search').fill('LCD KW');
  await page
    .locator('[data-testid^="inventory.desk.take.choice."]', { hasText: 'KW' })
    .first()
    .click();
  await page.getByTestId('inventory.desk.take.submit').click();
  const notice = page.getByTestId('repair.desk.ticket.wrongGrade');
  await expect(notice).toContainText('Disepakati: Ganti konektor cas (Original)');
  await notice.scrollIntoViewIfNeeded();
  await shoot(page, {
    path: join(import.meta.dirname, 'artifacts', 'grades-wrong-ticket.png'),
  });
  // A part's name opens its page in Stok, then the servisan is one click away again.
  await page.locator('[data-testid^="repair.desk.ticket.parts.open."]').first().click();
  await expect(page.getByTestId('inventory.desk.part.name')).toContainText('KW');
  await shoot(page, {
    path: join(import.meta.dirname, 'artifacts', 'parts-open-item.png'),
  });
  await page.getByTestId('nav.repair').click();

  await page.getByTestId('nav.attention').click();
  // Each section is a tab; requests lead, so the part's own tab is picked.
  await openAttentionKind(page, /Kualitas sparepart berbeda/);
  const table = page.getByTestId('repair.desk.attention.wrongGrades');
  await expect(table).toContainText('K7Q-0011');
  await table.getByText('K7Q-0011').click();
  await expect(page.getByTestId('repair.desk.ticket.wrongGrade.check')).toBeVisible();
  // The pane slides in: shoot it once it has settled.
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await shoot(page, {
    path: join(import.meta.dirname, 'artifacts', 'grades-wrong-attention.png'),
  });
  await page.getByTestId('repair.desk.ticket.wrongGrade.check').click();
  await expect(page.getByTestId('repair.desk.ticket.wrongGrade')).toHaveCount(0);
  await expect(page.getByTestId('repair.desk.attention.wrongGrades')).toHaveCount(0);
});

test('a phone nobody collected shows in its own list, and the message opens WhatsApp outside the app', async () => {
  // Stands in for the OS: records what the app asked to open instead of starting a browser.
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as { opened?: string[] }).opened = opened;
    shell.openExternal = (url: string) => {
      opened.push(url);
      return Promise.resolve();
    };
  });
  await openView(page, 'uncollected');
  await page.getByText('Markus Yikwa').click();
  await expect(page.getByTestId('repair.desk.ticket.customer')).toHaveText('Markus Yikwa');
  await page.getByTestId('repair.desk.ticket.action.message').click();
  await expect
    .poll(() => app.evaluate(() => (globalThis as { opened?: string[] }).opened ?? []))
    .toEqual([expect.stringMatching(/^https:\/\/wa\.me\/6281344556677\?text=/)]);
  // The app itself stays on its one page.
  expect(app.windows()).toHaveLength(1);
});

test('the page gets only the narrow print, update, startup, camera, chat file, window and core calls, through the real preload', async () => {
  const shape = await page.evaluate(() => {
    const bridge = (window as { bolusi?: Record<string, Record<string, unknown>> }).bolusi;
    return {
      keys: bridge === undefined ? null : Object.keys(bridge).sort(),
      printers: bridge?.['printers'] === undefined ? null : Object.keys(bridge['printers']).sort(),
      core: bridge?.['core'] === undefined ? null : Object.keys(bridge['core']).sort(),
      window: bridge?.['window'] === undefined ? null : Object.keys(bridge['window']).sort(),
      startup: bridge?.['startup'] === undefined ? null : Object.keys(bridge['startup']).sort(),
      media: bridge?.['media'] === undefined ? null : Object.keys(bridge['media']).sort(),
      sentFiles:
        bridge?.['sentFiles'] === undefined ? null : Object.keys(bridge['sentFiles']).sort(),
      node: typeof (window as { require?: unknown }).require,
      process: typeof (window as { process?: unknown }).process,
    };
  });
  expect(shape).toEqual({
    keys: ['core', 'media', 'printers', 'sentFiles', 'startup', 'updates', 'window'],
    printers: [
      'choose',
      'chooseLabel',
      'chooseReceipt',
      'list',
      'pagePdf',
      'printLabels',
      'printPage',
      'printRaw',
      'printReceipt',
      'pulseDrawer',
      'setOpensDrawer',
      'setPaper',
      'setReceiptPrintsAlone',
      'setReceiptWidth',
      'settings',
    ],
    core: ['connect'],
    window: ['bringForward', 'fullscreen', 'onFullscreenChange'],
    startup: ['get', 'set'],
    media: ['choices', 'choose'],
    sentFiles: ['clear', 'open', 'saveAs'],
    node: 'undefined',
    process: 'undefined',
  });

  // The printer list comes from the OS through the main process; with none chosen, no test page.
  await page.getByTestId('nav.settings').click();
  await page.getByTestId('desktop.settings.nav.computer').click();
  await expect(page.getByTestId('repair.desk.printing')).toBeVisible();
  await expect(
    page
      .getByTestId('repair.desk.printing.none')
      .or(page.getByTestId('repair.desk.printing.printers')),
  ).toBeVisible();
  await expect(page.getByTestId('repair.desk.printing.test')).toBeDisabled();
  await expect(page.getByTestId('desktop.version')).toHaveText(/^\d+\.\d+\.\d+$/);
});

test('the paper picked in Settings is kept by the main process across a restart', async () => {
  await page.getByTestId('nav.settings').click();
  await page.getByTestId('desktop.settings.nav.computer').click();
  const a5 = page.getByTestId('repair.desk.printing.paper.a5');
  await a5.click();
  await expect(a5).toHaveAttribute('data-state', 'on');
  await app.close();
  await launch();
  await page.getByTestId('nav.settings').click();
  await page.getByTestId('desktop.settings.nav.computer').click();
  await expect(page.getByTestId('repair.desk.printing.paper.a5')).toHaveAttribute(
    'data-state',
    'on',
  );
  // Back to the default for the next run on this machine.
  await page.getByTestId('repair.desk.printing.paper.continuous_half').click();
});

test('the receipt roll picked in Settings is kept by the main process across a restart', async () => {
  await page.getByTestId('nav.settings').click();
  await page.getByTestId('desktop.settings.nav.computer').click();
  await expect(page.getByTestId('sales.desk.receiptPrinter')).toBeVisible();
  // No receipt printer chosen yet: no sample receipt.
  await expect(page.getByTestId('sales.desk.receiptPrinter.test')).toBeDisabled();
  const narrow = page.getByTestId('sales.desk.receiptPrinter.width.58');
  await narrow.click();
  await expect(narrow).toHaveAttribute('data-state', 'on');
  await app.close();
  await launch();
  await page.getByTestId('nav.settings').click();
  await page.getByTestId('desktop.settings.nav.computer').click();
  await expect(page.getByTestId('sales.desk.receiptPrinter.width.58')).toHaveAttribute(
    'data-state',
    'on',
  );
  // Back to the default for the next run on this machine.
  await page.getByTestId('sales.desk.receiptPrinter.width.80').click();
});

test('takes an intake photo with the webcam', async () => {
  await page.getByTestId('repair.desk.board.newIntake').click();
  await page.getByTestId('repair.desk.intake').waitFor();
  const tile = page.locator(TILES).first();
  await tile.click();
  const camera = page.getByTestId('desktop.camera');
  await expect(camera.getByTestId('desktop.camera.shoot')).toBeEnabled();
  await camera.getByTestId('desktop.camera.shoot').click();
  await expect(camera.getByTestId('desktop.camera.shot')).toBeVisible();
  await camera.getByTestId('desktop.camera.use').click();
  await expect(camera).toBeHidden();
  // The tile now shows the photo just taken.
  await expect(tile.locator('img')).toHaveAttribute('src', /^(blob:|data:image)/);
});

test('records the ownership video with the webcam and microphone, and plays it back', async () => {
  await page.keyboard.press('F2');
  await page.getByTestId('repair.desk.intake.repairTypes').getByText('Buka kunci / akun').click();
  const section = page.getByTestId('repair.desk.intake.video');
  await section.getByTestId('repair.desk.intake.video.clip.record').click();
  const recorder = page.getByTestId('desktop.video');
  await expect(recorder.getByTestId('desktop.video.start')).toBeEnabled();
  await recorder.getByTestId('desktop.video.start').click();
  await expect(recorder.getByTestId('desktop.video.timer')).toBeVisible();
  await page.waitForTimeout(1500);
  await recorder.getByTestId('desktop.video.stop').click();
  await expect(recorder.getByTestId('desktop.video.take')).toBeVisible();
  await recorder.getByTestId('desktop.video.use').click();
  await expect(recorder).toBeHidden();
  await expect(section.getByTestId('repair.desk.intake.video.clip.recorded')).toBeVisible();
  await section.getByTestId('repair.desk.intake.video.clip.play').click();
  const player = page.getByTestId('desktop.videoPlayer');
  await expect(player.getByTestId('desktop.videoPlayer.video')).toHaveAttribute('src', /^blob:/);
  // The page's own policy lets it play what it recorded.
  await expect
    .poll(() =>
      player
        .getByTestId('desktop.videoPlayer.video')
        .evaluate((video: HTMLVideoElement) => video.error?.code ?? 0),
    )
    .toBe(0);
  await player.getByTestId('desktop.videoPlayer.close').click();
  await expect(player).toBeHidden();
});

test('takes the customer signature at handover, over the handover dialog', async () => {
  await page.getByTestId('repair.desk.board.views.pickup').click();
  await page.getByText('Ester Mandowen').click();
  await page.getByTestId('repair.desk.ticket.action.handover').click();
  await page.getByTestId('repair.desk.handover').waitFor();
  await page.getByTestId('repair.desk.handover.signature').click();
  const pad = page.getByTestId('desktop.signature.pad');
  await expect(page.getByTestId('desktop.signature.use')).toBeDisabled();
  // Measured once the dialog stopped moving, or the stroke lands beside the pad.
  await pad.hover();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.3, { steps: 8 });
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.6, { steps: 8 });
  await page.mouse.up();
  await page.getByTestId('desktop.signature.use').click();
  await expect(page.getByTestId('desktop.signature')).toBeHidden();
  await expect(page.getByTestId('repair.desk.handover')).toBeVisible();
  await expect(page.getByTestId('repair.desk.handover.signature').locator('img')).toHaveAttribute(
    'src',
    /^(blob:|data:image)/,
  );
});

test('a free repair: the counter asks an owner, with why, at handover', async () => {
  await page.getByTestId('repair.desk.board.views.pickup').click();
  await page.getByText('Paulus Rumbiak').click();
  await page.getByTestId('repair.desk.ticket.action.handover').click();
  const dialog = page.getByTestId('repair.desk.handover');
  await expect(dialog).toContainText('Servisan gratis. Tulis alasan, lalu minta persetujuan.');
  await expect(page.getByTestId('repair.desk.handover.askFree')).toBeDisabled();
  await page.getByTestId('repair.desk.handover.freeReason').fill('Pelanggan tetap, update gratis');
  await page.waitForTimeout(300);
  const shots = join(import.meta.dirname, 'artifacts', 'free-handover');
  await shoot(page, { path: join(shots, 'ask.png') });
  await page.getByTestId('repair.desk.handover.askFree').click();
  await expect(dialog).toContainText('Menunggu persetujuan pemilik.');
  await expect(page.getByTestId('repair.desk.handover.askFree')).toHaveCount(0);
  await expect(page.getByTestId('repair.desk.handover.submit')).toBeDisabled();
  await shoot(page, { path: join(shots, 'waiting.png') });
});

test('the pane lists each repair type with its warranty, and the counter changes them', async () => {
  await page.getByText('Maria Kogoya').click();
  const types = page.getByTestId('repair.desk.ticket.repairTypes');
  await expect(types).toContainText('Ganti konektor cas (Original) · garansi 7 hari');
  await expect(types).toContainText('Ganti baterai (Original) · garansi 7 hari');
  await page.getByTestId('repair.desk.ticket.action.repairTypes').click();
  const chips = page.getByTestId('repair.desk.repairTypes.chips');
  await chips.getByText('Ganti baterai').click();
  await chips.getByText('Ganti layar').click();
  // A part repair added later asks its grade too.
  await page.getByTestId('repair.desk.repairTypes.submit').click();
  await expect(page.getByTestId('repair.desk.repairTypes')).toContainText(
    'Pilih kualitas sparepart dulu.',
  );
  await page
    .getByTestId('repair.desk.repairTypes.grade.screen')
    .getByRole('radio', { name: 'KW' })
    .click();
  await shoot(page, { path: 'e2e/artifacts/grades-change.png' });
  await page.getByTestId('repair.desk.repairTypes.submit').click();
  await expect(page.getByTestId('repair.desk.repairTypes')).toBeHidden();
  await expect(types).not.toContainText('Ganti baterai');
  await expect(types).toContainText('Ganti layar (KW) · garansi 7 hari');
});

test('the intake offers the store’s repair types next to the complaint', async () => {
  await page.keyboard.press('F2');
  const chips = page.getByTestId('repair.desk.intake.repairTypes');
  await expect(chips).toContainText('Buka kunci / akun');
  const screen = chips.getByRole('button', { name: 'Ganti layar' });
  await screen.click();
  await expect(screen).toHaveAttribute('aria-pressed', 'true');
  // The grade the customer agreed to, with its warranty beside it.
  const grade = page.getByTestId('repair.desk.intake.grade.screen');
  await grade.getByRole('radio', { name: 'Original' }).click();
  await expect(grade).toContainText('Garansi 7 hari');
  await shoot(page, { path: 'e2e/artifacts/grades-intake.png' });
});

test('a phone back under warranty starts a claim from its servisan, with no types of its own', async () => {
  await page.getByTestId('repair.desk.board.search').fill('K7Q-0005');
  await page.getByText('Yakob Tabuni').click();
  await expect(page.getByTestId('repair.desk.ticket.repairTypes')).toContainText(
    /Ganti layar \(Original\) ·\sgaransi\ssampai\s\d{2}\/\u2060?\d{2}\/\u2060?\d{4}/,
  );
  await page.getByTestId('repair.desk.ticket.action.warrantyClaim').click();
  await expect(page.getByTestId('repair.desk.intake')).toBeVisible();
  await expect(page.getByTestId('repair.desk.intake.claim')).toContainText('mengikuti K7Q-0005');
  await expect(page.getByTestId('repair.desk.intake')).toContainText('Yakob Tabuni');
  await expect(page.getByTestId('repair.desk.intake.repairTypes')).toHaveCount(0);
});

test('a check of the phones ticks by click and by number, and flags the rest', async () => {
  const shots = `${import.meta.dirname}/artifacts/check`;
  await openView(page, 'inStore');
  await page.getByTestId('repair.desk.board.check.start').click();
  const rows = page.getByTestId('repair.desk.check.table').getByRole('row');
  await expect(rows.nth(1)).toBeVisible();
  // The table draws only the rows in view; the footer counts them all.
  const progress = page.getByTestId('repair.desk.check.progress');
  const total = Number((/dari (\d+)/.exec((await progress.textContent()) ?? '') ?? [])[1]);
  expect(total).toBeGreaterThan(3);
  const drawn = await rows.count();

  // A click ticks the phone in hand; the next is typed by number, and Enter ticks the one left.
  await rows.nth(1).click();
  await rows.nth(2).click();
  const number = (await rows.nth(3).getByRole('gridcell').nth(1).textContent()) ?? '';
  await page.keyboard.press('/');
  await page.keyboard.type(number.replace(/\D/g, ''));
  await expect(rows).toHaveCount(2);
  await shoot(page, { path: `${shots}/typed-number.png` });
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(drawn);
  await expect(progress).toHaveText(`3 dari ${String(total)} HP ada di rak`);
  await shoot(page, { path: `${shots}/ticked.png` });

  // Leaving with ticks asks first; staying keeps them.
  await page.getByTestId('repair.desk.check').getByRole('button', { name: 'Kembali' }).click();
  await expect(page.getByTestId('repair.desk.check.discard')).toBeVisible();
  await shoot(page, { path: `${shots}/leave-asks.png` });
  await page.getByRole('button', { name: 'Lanjutkan cek' }).click();

  await page.getByTestId('repair.desk.check.save').click();
  await expect(page.getByTestId('repair.desk.check.confirm')).toBeVisible();
  await shoot(page, { path: `${shots}/confirm.png` });
  await page
    .getByTestId('repair.desk.check.confirm')
    .getByRole('button', { name: 'Simpan hasil cek' })
    .click();
  await expect(page.getByTestId('repair.desk.check.done')).toBeVisible();
  await shoot(page, { path: `${shots}/saved.png` });
  await page.getByTestId('repair.desk.check.close').click();

  // The board opens on the phones not found, each flagged, and the ticket says what to do.
  await expect(page.getByTestId('repair.desk.board.views.missing')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const flagged = page.getByTestId('repair.desk.board.table').getByRole('row');
  const range = page.getByTestId('repair.desk.board.table.pagination.range');
  await expect(range).toContainText(`dari ${String(total - 3)}`);
  await expect(flagged.nth(1)).toContainText('Tidak ditemukan saat cek');
  await shoot(page, { path: `${shots}/board-missing.png` });
  await flagged.nth(1).click();
  await expect(page.getByTestId('repair.desk.ticket.missing')).toBeVisible();
  // The pane slides in and the tabs' underline glides after it.
  await page.waitForTimeout(400);
  await shoot(page, { path: `${shots}/ticket-missing.png` });
  await page.getByTestId('repair.desk.ticket.foundIt').click();
  await expect(page.getByTestId('repair.desk.ticket.missing')).toBeHidden();
  await expect(range).toContainText(`dari ${String(total - 4)}`);
});

test('the title bar is ours, but minimise, maximise, close and snapping stay Windows’ own', async () => {
  const bar = page.getByTestId('desktop.titlebar');
  await expect(bar).toBeVisible();
  // Windows draws its caption buttons over the bar and says where they are; the bar's own
  // controls end before them, and the empty part drags the window (double click maximises).
  const layout = await page.evaluate(() => {
    const overlay = (
      navigator as Navigator & {
        windowControlsOverlay?: { visible: boolean; getTitlebarAreaRect(): DOMRect };
      }
    ).windowControlsOverlay;
    const header = document.querySelector('[data-testid="desktop.titlebar"]')!;
    const person = document.querySelector('[data-testid="desktop.person"]')!;
    const region = (element: Element): string =>
      getComputedStyle(element).getPropertyValue('-webkit-app-region') ||
      getComputedStyle(element).getPropertyValue('app-region');
    return {
      overlay: overlay?.visible ?? false,
      area: overlay?.getTitlebarAreaRect().toJSON() as { x: number; width: number } | undefined,
      barHeight: header.getBoundingClientRect().height,
      personRight: person.getBoundingClientRect().right,
      barRegion: region(header),
      personRegion: region(person.parentElement!),
    };
  });
  expect(layout.overlay).toBe(true);
  expect(layout.barHeight).toBe(40);
  expect(layout.personRight).toBeLessThanOrEqual(layout.area!.x + layout.area!.width);
  expect(layout.barRegion).toBe('drag');
  expect(layout.personRegion).toBe('no-drag');

  // Maximised keeps the bar; fullscreen (F11) has no caption buttons, so the bar takes the width.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.maximize());
  await expect(bar).toBeVisible();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFullScreen(true));
  await expect(bar).toHaveAttribute('data-fullscreen', 'true');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFullScreen(false));
  await expect(bar).not.toHaveAttribute('data-fullscreen');
});

test('closing the window with a dialog open asks first; "Tutup" closes it', async () => {
  await page.getByText('Maria Kogoya').click();
  await page.getByTestId('repair.desk.ticket.action.decidePrice').click();
  await expect(page.getByTestId('repair.desk.proposal')).toBeVisible();
  const closeWindow = (): Promise<void> =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());

  await closeWindow();
  await expect(page.getByTestId('desktop.closeGuard')).toContainText('Tutup Bolusi?');
  await page.getByTestId('desktop.closeGuard.cancel').click();
  await expect(page.getByTestId('repair.desk.proposal')).toBeVisible();

  await closeWindow();
  const closed = page.waitForEvent('close');
  // The window may be gone before Playwright hears its click was done; `closed` is the check.
  await page
    .getByTestId('desktop.closeGuard.confirm')
    .click()
    .catch((error: unknown) => {
      if (!page.isClosed()) throw error;
    });
  await closed;
});

test('closing the window with nothing open closes it at once', async () => {
  const closed = page.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
  await closed;
});

test('a stock opname counts from the keyboard, ends its counting, and is approved', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await openPlace(page, 'Barang');
  await navButton(page, 'Stok opname').first().click();
  const sheet = page.getByTestId('inventory.desk.opname.work.sheet');
  await expect(sheet).toBeVisible();

  // Typed in paper order: a count and Enter saves it and moves to the next part's box.
  await sheet.getByTestId('inventory.desk.opname.work.sheet.filter.uncounted').click();
  const boxes = sheet.locator('input[data-count-item]');
  const left = await boxes.count();
  await boxes.first().click();
  await page.keyboard.type('2');
  await page.keyboard.press('Enter');
  // A counted part leaves "Belum dihitung"; the box after it keeps the keyboard.
  await expect(boxes).toHaveCount(left - 1);
  await page.keyboard.type('0');
  await page.keyboard.press('Enter');
  await expect(
    sheet.getByTestId('inventory.desk.opname.work.sheet.filter.uncounted'),
  ).toContainText(String(left - 2));
  // "12+7" and an unknown barcode are refused as typed, not read as another number.
  for (const [typed, said] of [
    ['12+7', '12+7'],
    ['8991234567890', 'Ini barcode, bukan jumlah.'],
  ] as const) {
    await boxes.first().fill(typed);
    await page.keyboard.press('Enter');
    await expect(boxes.first()).toHaveValue(typed);
    await expect(sheet.getByTestId('inventory.desk.opname.work.sheet.notCount')).toContainText(
      said,
    );
  }
  await page.keyboard.press('Escape');
  await expect(
    sheet.getByTestId('inventory.desk.opname.work.sheet.filter.uncounted'),
  ).toContainText(String(left - 2));
  // Rusak pieces have a box of their own; counting them leaves the part's stock uncounted.
  const rusak = sheet.getByRole('textbox', { name: /^Jumlah rusak / }).first();
  await rusak.fill('1');
  await page.keyboard.press('Enter');
  await expect(rusak).toHaveValue('1');
  await expect(
    sheet.getByTestId('inventory.desk.opname.work.sheet.filter.uncounted'),
  ).toContainText(String(left - 2));

  // A paper sheet: printing records it (this PC has no printer, so it says so), and a printed sheet
  // is typed in from the same menu, its counts judged as of its printing.
  const paper = page.getByTestId('inventory.desk.opname.work.paper');
  await paper.click();
  await page.getByRole('menuitem', { name: 'Cetak lembar' }).click();
  const print = page.getByTestId('inventory.desk.opname.print');
  await print.getByTestId('inventory.desk.opname.print.submit').click();
  await expect(print.getByRole('alert')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(print).toBeHidden();
  await paper.click();
  // The seeded sheet and the one just recorded.
  await expect(page.getByRole('menuitem', { name: /^Lembar / })).toHaveCount(2);
  await page
    .getByRole('menuitem', { name: /^Lembar / })
    .first()
    .click();
  await expect(paper).not.toContainText('kertas');
  await expect(paper).toContainText('Lembar');
  await boxes.first().click();
  await page.keyboard.type('1');
  await page.keyboard.press('Enter');
  await expect(
    sheet.getByTestId('inventory.desk.opname.work.sheet.filter.uncounted'),
  ).toContainText(String(left - 3));
  await paper.click();
  await page.getByRole('menuitem', { name: 'Hitung langsung' }).click();
  await expect(paper).toContainText('Lembar kertas');

  // A part taken after its sheet was printed is counted again before the counting ends.
  const recountTab = sheet.getByTestId('inventory.desk.opname.work.sheet.filter.recount');
  await recountTab.click();
  const changed = sheet.locator('input[data-count-item]');
  const changedLeft = await changed.count();
  expect(changedLeft).toBeGreaterThan(0);
  // The number from before it moved is not offered again.
  await expect(changed.first()).toHaveValue('');
  await changed.first().click();
  await page.keyboard.type('2');
  await page.keyboard.press('Enter');
  await expect(changed).toHaveCount(changedLeft - 1);

  await page.getByTestId('inventory.desk.opname.work.submit').click();
  await page.getByTestId('inventory.desk.opname.submit.submit').click();
  await expect(page.getByTestId('inventory.desk.opname.work.stage')).toHaveText(
    'Menunggu persetujuan',
  );

  await page.getByTestId('inventory.desk.opname.work.approve').click();
  const approve = page.getByTestId('inventory.desk.opname.approve');
  await expect(approve.getByTestId('inventory.desk.opname.approve.adjust')).toContainText(
    'disesuaikan',
  );
  await approve.getByTestId('inventory.desk.opname.approve.submit').click();
  await expect(approve).toBeHidden();
  // Approved, it leaves the page for the history, and another can be started.
  await expect(page.getByTestId('inventory.desk.opname.start')).toBeVisible();
  await expect(page.getByTestId('inventory.desk.opname.history')).toContainText('Disetujui');
});

test('the price list fills the intake price, and a Rp 0 servisan picks its first price from it', async () => {
  const input = (id: string) =>
    page
      .locator(
        `input[data-testid="${id}"], [data-testid="${id}"] input, textarea[data-testid="${id}"], [data-testid="${id}"] textarea`,
      )
      .first();
  await page.setViewportSize({ width: 1366, height: 768 });
  // The owner, who may give a discount.
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await navButton(page, 'Servisan').first().click();
  await toBoard(page);
  await page.keyboard.press('F2');
  await page.getByTestId('repair.desk.intake').waitFor();
  await input('repair.desk.intake.name').fill('Ester Mandacan');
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
  await page.getByTestId('repair.desk.intake.restOk').click();
  await expect(input('repair.desk.intake.line.0.description')).toHaveValue(
    'Ganti layar (Original)',
  );
  await input('repair.desk.intake.line.0.amount').fill('400000');
  const listed = page.getByTestId('repair.desk.intake.line.0.listed');
  await expect(listed).toContainText('Di bawah daftar harga (Rp 450.000)');
  await page.getByTestId('repair.desk.intake.lines').scrollIntoViewIfNeeded();
  await shoot(page, { path: 'e2e/artifacts/intake-below-owner.png' });
  await listed.getByTestId('repair.desk.intake.line.0.listed.toDiscount').click();
  await expect(input('repair.desk.intake.line.0.amount')).toHaveValue('450.000');
  await expect(input('repair.desk.intake.line.1.amount')).toHaveValue('\u221250.000');
  await expect(page.getByTestId('repair.desk.intake.total')).toHaveText('Rp 400.000');
  await shoot(page, { path: 'e2e/artifacts/intake-discount-owner.png' });

  // The customer wants it checked first: the lines out, Rp 0 to start.
  const lines = page.getByTestId('repair.desk.intake.lines');
  await lines.getByRole('button', { name: 'Hapus: Diskon', exact: true }).click();
  await lines.getByRole('button', { name: 'Hapus: Ganti layar (Original)', exact: true }).click();
  await expect(input('repair.desk.intake.line.0.description')).toHaveValue('');
  await input('repair.desk.intake.line.0.description').fill('Cek dulu');
  await page.getByTestId('repair.desk.intake.photo.all').click();
  const camera = page.getByTestId('desktop.camera');
  for (let shot = 0; shot < 6; shot += 1) {
    await expect(camera.getByTestId('desktop.camera.shoot')).toBeEnabled();
    await camera.getByTestId('desktop.camera.shoot').click();
    await camera.getByTestId('desktop.camera.use').click();
  }
  await expect(camera).toBeHidden();
  await page.getByTestId('repair.desk.intake.save').click();
  // No printer on the test machine: the slip waits, the servisan is open behind it.
  await page.getByRole('dialog').getByRole('button', { name: 'Kembali' }).click();
  await page.getByRole('button', { name: 'Ubah harga' }).first().click();
  const dialog = page.getByTestId('repair.desk.price.change');
  await expect(dialog).toContainText('Dari daftar harga');
  await dialog.getByTestId('repair.desk.price.change.listed.screen|original').click();
  await expect(input('repair.desk.price.change.description')).toHaveValue('Ganti layar (Original)');
  await shoot(page, { path: 'e2e/artifacts/price-change-listed.png' });
  // Or two or three prices, one of which the customer picks.
  await input('repair.desk.price.change.description').fill('');
  await input('repair.desk.price.change.amount').fill('');
  await dialog.getByTestId('repair.desk.price.change.offer').click();
  await expect(input('repair.desk.offerPrices.original.amount')).toHaveValue('450.000');
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/choices-offer.png' });
  await input('repair.desk.offerPrices.oem.amount').fill('');
  await input('repair.desk.offerPrices.kw.amount').fill('250000');
  await page.getByTestId('repair.desk.offerPrices.submit').click();
  await expect(page.getByTestId('repair.desk.ticket.price')).toContainText(
    'Menunggu pilihan pelanggan',
  );
  await shoot(page, { path: 'e2e/artifacts/choices-waiting.png' });
  // No other price joins them before the pick.
  await expect(page.getByRole('button', { name: 'Ubah harga' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Catat pilihan' }).first().click();
  const pick = page.getByTestId('repair.desk.pickPrice');
  // Refusing them all is asked once more.
  await page.getByTestId('repair.desk.pickPrice.none').click();
  await expect(pick).toContainText('Tolak semua harga?');
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/choices-refuse.png' });
  await page.getByTestId('repair.desk.pickPrice.keep').click();
  await pick.getByText('Ganti layar (KW)').click();
  await shoot(page, { path: 'e2e/artifacts/choices-pick.png' });
  await page.getByTestId('repair.desk.pickPrice.agree').click();
  await expect(page.getByTestId('repair.desk.ticket.total')).toHaveText('Rp\u00A0250.000');
  await expect(page.getByText('Harga servisan: Rp\u00A0250.000.')).toBeVisible();
  await shoot(page, { path: 'e2e/artifacts/choices-picked.png' });
});

test('a price is added to the total, more DP is taken, and a lower DP names the wrong payment', async () => {
  const shots = join(import.meta.dirname, 'artifacts', 'down-payment');
  const input = (id: string) =>
    page.locator(
      `input[data-testid="${id}"], [data-testid="${id}"] input, textarea[data-testid="${id}"], [data-testid="${id}"] textarea`,
    );
  await page.getByText('Yohanis Wenda').first().click();
  await page.getByRole('button', { name: 'Ubah harga' }).first().click();
  const change = 'repair.desk.price.change';
  await expect(page.getByTestId(change)).toContainText('Tambah biaya');
  await input(`${change}.description`).fill('Ganti baterai');
  await input(`${change}.amount`).fill('150');
  await input(`${change}.reason`).fill('Baterai kembung');
  await page.getByTestId(`${change}.agreed`).click();
  // "150" for 150 ribu is asked about once.
  await expect(page.getByTestId(change)).toContainText('Yakin Rp\u00A0150, bukan Rp\u00A0150.000?');
  await expect(page.getByTestId(`${change}.small.keep`)).toHaveText('Ya, Rp\u00A0150');
  await expect(page.getByTestId(`${change}.unconfirmed`)).toHaveCount(0);
  await shoot(page, { path: join(shots, 'price-small.png') });
  await input(`${change}.amount`).fill('150000');
  await expect(page.getByTestId(`${change}.newTotal`)).toContainText('Total Rp');
  await shoot(page, { path: join(shots, 'price-added.png') });
  await page.getByTestId(`${change}.agreed`).click();
  await expect(page.getByTestId(change)).toBeHidden();

  const pay = async (mode: 'record' | 'add', amount: string, method: string): Promise<void> => {
    await page.getByTestId(`repair.desk.ticket.downPayment.${mode}`).click();
    const form = `repair.desk.downPayment.${mode}`;
    await input(`${form}.amount`).fill(amount);
    await page.getByTestId(`${form}.method`).getByText(method, { exact: true }).click();
    if (mode === 'add') {
      await expect(page.getByTestId(`${form}.change`)).toHaveText('DP menjadi Rp\u00A0150.000.');
      await shoot(page, { path: join(shots, 'add.png') });
    }
    await page.getByTestId(`${form}.submit`).click();
    await expect(page.getByTestId(form)).toBeHidden();
  };
  await pay('record', '100000', 'QRIS');
  await pay('add', '50000', 'Tunai');
  await page.getByTestId('repair.desk.ticket.downPayment.add').scrollIntoViewIfNeeded();
  await shoot(page, { path: join(shots, 'ticket.png') });
  await page.getByTestId('repair.desk.ticket.downPayment.correct').click();
  const fix = 'repair.desk.downPayment.correct';
  await input(`${fix}.amount`).fill('120000');
  await expect(page.getByTestId(`${fix}.submit`)).toBeDisabled();
  await page.getByTestId(`${fix}.wrongPayment`).getByText('Tunai').click();
  await expect(page.getByTestId(`${fix}.change`)).toHaveText(
    'Rp\u00A030.000 dikurangi dari Tunai.',
  );
  await shoot(page, { path: join(shots, 'wrong-payment.png') });
});

test('the owner raises the prices shown on the sheet, checks them, and saves', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await openPlace(page, 'Servisan');
  await page.getByTestId('nav.prices').click();
  await expect(page.getByTestId('repair.desk.prices.grid')).toBeVisible();
  const amount = page.getByTestId('repair.desk.prices.grid.cell.0.amount');
  await expect(amount).toContainText(/\d/);
  const before = Number((await amount.innerText()).replace(/\D/g, ''));
  const rupiah = (n: number): string => n.toLocaleString('id-ID');

  await page.getByTestId('repair.desk.prices.adjust').click();
  const dialog = page.getByTestId('repair.desk.prices.adjust');
  await dialog.getByRole('radio', { name: 'Rupiah' }).click();
  await page.getByTestId('repair.desk.prices.adjust.value').fill('10000');
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'prices', 'adjust.png') });
  await page.getByTestId('repair.desk.prices.adjust.apply').click();
  await expect(amount).toContainText(rupiah(before + 10_000));
  await expect(page.getByTestId('toast')).toContainText('harga diubah. Cek, lalu simpan.');
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'prices', 'adjusted.png') });

  // Batalkan puts the old prices back; applied again, they save with the sheet's Simpan.
  await page.getByTestId('toast.action').click();
  await expect(amount).toContainText(rupiah(before));
  await page.getByTestId('repair.desk.prices.adjust').click();
  await dialog.getByRole('radio', { name: 'Rupiah' }).click();
  await page.getByTestId('repair.desk.prices.adjust.value').fill('10000');
  await page.getByTestId('repair.desk.prices.adjust.apply').click();
  await page.getByTestId('repair.desk.prices.save').click();
  // Saved, nothing is left to save (the sheet may order the rows anew).
  await expect(page.getByTestId('repair.desk.prices.save')).toBeDisabled();
});

test('the counter reads a price by phone, a repair type a tab, its grades side by side', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openPlace(page, 'Servisan');
  await page.getByTestId('nav.prices').click();
  const table = page.getByTestId('repair.desk.prices.table');
  const types = page.getByTestId('repair.desk.prices.types');
  await expect(types.getByRole('tab', { name: 'Ganti layar' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // One line for the A12s, Original and KW beside each other.
  const a12 = table.getByRole('row').filter({ hasText: 'Samsung Galaxy A12, A12s, M12' });
  await expect(a12).toHaveCount(1);
  await expect(a12).toContainText('Rp 450.000');
  await expect(a12).toContainText('Rp 275.000');
  // Past the page's entrance.
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/prices-table.png' });

  await types.getByRole('tab', { name: 'Ganti baterai' }).click();
  await expect(table.getByRole('row').filter({ hasText: 'Apple iPhone 11, XR' })).toContainText(
    'Rp 375.000',
  );
  // A search shows what each type found; a model number the list has not is found nowhere.
  const search = page
    .locator(
      'input[data-testid="repair.desk.prices.search"], [data-testid="repair.desk.prices.search"] input',
    )
    .first();
  await search.fill('a12');
  await expect(types.getByRole('tab', { name: /Ganti layar/ })).toContainText('1');
  await shoot(page, { path: 'e2e/artifacts/prices-search.png' });
  await search.fill('a57');
  await expect(table.getByRole('row').filter({ hasText: 'Oppo' })).toHaveCount(0);
  await search.fill('');

  // The smallest window keeps the phones and their prices together.
  await page.setViewportSize({ width: 1024, height: 520 });
  await page.waitForTimeout(200);
  await shoot(page, { path: 'e2e/artifacts/prices-narrow.png' });
  await page.setViewportSize({ width: 1366, height: 768 });

  // A store owner opens one price of a line to set what the store charges.
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Yosua Wonda' }).click();
  await openPlace(page, 'Servisan');
  await page.getByTestId('nav.prices').click();
  await page.getByTestId('repair.desk.prices.price.p-10').hover();
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/prices-store-owner-list.png' });
  await page.getByTestId('repair.desk.prices.price.p-10').click();
  await expect(page.getByTestId('repair.desk.prices.storeDialog')).toContainText('Rp 1.250.000');
  // Past the dialog's entrance.
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/prices-store-owner.png' });
});

test('an owner checks a servisan whose first price came in below the list', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await page.getByTestId('nav.attention').click();
  // Its own tab in Perlu dicek; the row opens beside the table, with marking it checked there.
  const tab = await openAttentionKind(page, /Harga di bawah daftar/);
  // The count is a badge beside the label, never "(1)" in it.
  await expect(tab).toHaveText('Harga di bawah daftar1');
  const flagged = page.locator('[data-testid^="repair.desk.attention.belowLists.row."]');
  await expect(flagged).toContainText('K7Q-0010');
  await flagged.click();
  await expect(page.getByTestId('repair.desk.attention.flagged')).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/attention-below-list.png' });
  await page.getByTestId('repair.desk.attention.flagged.check').click();
  await expect(flagged).toHaveCount(0);
});

test('an owner sees a bill that was paid on a servisan already cancelled', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await page.getByTestId('nav.attention').click();
  await openAttentionKind(page, /Dibayar setelah batal/);
  const row = page.locator('[data-testid^="repair.desk.attention.paidAfterCancels.row."]');
  await expect(row).toContainText(/K7Q-\u2060?0007/);
  await row.click();
  await expect(page.getByTestId('repair.desk.attention.flagged')).toContainText(
    'kembalikan uangnya di servisan.',
  );
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/attention-paid-after-cancel.png' });
});

test('the owner answers a price whose part now costs too much for the margin', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await page.getByTestId('nav.attention').click();
  // Its own tab in Perlu dicek, drawn in the shared table like every section.
  const tab = await openAttentionKind(page, /Persen untung di bawah batas/);
  await expect(tab).toHaveText('Persen untung di bawah batas2');
  const a14 = page.getByTestId('repair.desk.attention.margins.row.margins.p-3');
  await expect(a14).toContainText('Untung\u00a017%, batas\u00a030%');
  await expect(a14).toContainText('LCD Samsung A14 Original · beli Rp 430.000');
  await a14.click();
  const pane = page.getByTestId('repair.desk.attention.margin');
  await expect(pane).toContainText('Dari 4 servisan');
  await expect(pane).toContainText('Rp 615.000');
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/attention-margins.png' });

  // The servisan learned the wrong LCD: the owner names the OLED one, which fits the A14.
  await page.getByTestId('repair.desk.attention.margin.change').click();
  const picker = page.getByTestId('repair.desk.attention.margin.part');
  await expect(picker).toContainText('Digunakan sekarang');
  await expect(picker.getByTestId('repair.desk.attention.margin.part.choice.d-2')).toContainText(
    'Harga beli Rp 520.000',
  );
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/attention-margin-part.png' });
  await picker.getByTestId('repair.desk.attention.margin.part.choice.d-2').click();
  await expect(picker).toHaveCount(0);
  await expect(page.getByText('Sparepart diganti ke LCD Samsung A14 OLED.')).toBeVisible();
  await expect(a14).toContainText('LCD Samsung A14 OLED · beli Rp 520.000');
  await expect(pane).toContainText('Sparepart dipilih');
  await expect(pane).toContainText('Rp 745.000');

  // Take the price that keeps the margin: the list's row changes.
  await page.getByTestId('repair.desk.attention.margin.use').click();
  await expect(a14).toHaveCount(0);
  // Keep the other as it is.
  await page.getByTestId('repair.desk.attention.margins.row.margins.p-14').click();
  await page.getByTestId('repair.desk.attention.margin.keep').click();
  await expect(tab).toHaveCount(0);

  // The minimum is set on the price list, behind Lainnya.
  await openPlace(page, 'Servisan');
  await page.getByTestId('nav.prices').click();
  const more = page.getByTestId('repair.desk.prices.more');
  await more.click();
  await page.getByRole('menuitem', { name: 'Batas persen untung 30%' }).click();
  const dialog = page.getByTestId('repair.desk.prices.marginDialog');
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/prices-margin.png' });
  await dialog.locator('input').fill('25');
  await page.getByTestId('repair.desk.prices.marginDialog.submit').click();
  await expect(dialog).toHaveCount(0);
  await more.click();
  await expect(page.getByRole('menuitem', { name: 'Batas persen untung 25%' })).toBeVisible();

  // The part each price watches, put right from the list beside it.
  await page.getByRole('menuitem', { name: 'Sparepart tiap harga' }).click();
  const parts = page.getByTestId('repair.desk.prices.parts');
  const priced = parts.getByTestId('repair.desk.prices.parts.row.p-3');
  await expect(priced).toContainText('LCD Samsung A14 OLED');
  await expect(priced).toContainText('Sparepart dipilih');
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/prices-margin-parts.png' });
  await priced.click();
  const choosing = page.getByTestId('repair.desk.prices.parts.part');
  await choosing.getByTestId('repair.desk.prices.parts.part.learn').click();
  await expect(priced).toContainText('LCD Samsung A14 Original');
  await expect(priced).toContainText('Dari 4 servisan');
  await page.keyboard.press('Escape');
  await expect(parts).toHaveCount(0);
});

test('an owner checks a store cost against its nota', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await page.getByTestId('nav.attention').click();
  await openAttentionKind(page, /Biaya tidak sesuai nota/);
  const flagged = page.locator('[data-testid^="repair.desk.attention.notaMismatchs.row."]');
  await expect(flagged).toContainText('Total nota');
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/attention-nota-list.png' });
  // It opens beside the table with the nota photo under its facts.
  await flagged.click();
  await expect(page.getByTestId('repair.desk.attention.flagged.photo')).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/attention-nota-open.png' });
  await page.getByTestId('repair.desk.attention.flagged.photo').click();
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/attention-nota-zoomed.png' });
  await page.keyboard.press('Escape');
  await page.getByTestId('repair.desk.attention.flagged.check').click();
  await expect(flagged).toHaveCount(0);
});

test('the owner fills the list from repairs it has no price for yet', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await openPlace(page, 'Servisan');
  await page.getByTestId('nav.prices').click();
  await expect(page.getByTestId('repair.desk.prices.gaps.banner')).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/prices-gaps-banner.png' });
  await page.getByTestId('repair.desk.prices.gaps.view').click();
  const dialog = page.getByTestId('repair.desk.prices.gaps');
  await expect(dialog.getByRole('heading', { name: 'Belum ada harga' })).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/prices-gaps.png' });
  const first = dialog.locator('li').first();
  const what = (await first.locator('p').first().textContent()) ?? '';
  await first.getByRole('button', { name: 'Tambahkan' }).click();
  // The dialog stays open for the next one; the added one is marked until the sheet is saved.
  await expect(first).toContainText('Ditambahkan');
  await shoot(page, { path: 'e2e/artifacts/prices-gaps-added-mark.png' });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // On the sheet as a new row, waiting for Simpan.
  await expect(page.getByTestId('repair.desk.prices.save')).toBeEnabled();
  await expect(page.getByTestId('repair.desk.prices.grid')).toContainText(what.split(' · ')[0]!);
  await shoot(page, { path: 'e2e/artifacts/prices-gap-added.png' });
});

test('a store owner lets go of a phone nobody collected (Lepas HP), with a reason and a photo', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Yosua Wonda' }).click();
  await page.getByTestId('nav.repair').click();
  await openView(page, 'uncollected');
  await page.getByText('Markus Yikwa').click();
  const release = page.getByTestId('repair.desk.ticket.action.release');
  await release.scrollIntoViewIfNeeded();
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'release', 'offered.png') });
  await release.click();
  const dialog = page.getByTestId('repair.desk.release');
  await expect(dialog).toContainText('belum diambil 72 hari');
  await page.getByTestId('repair.desk.release.reason').fill('Pelanggan tidak dapat dihubungi');
  await expect(page.getByTestId('repair.desk.release.submit')).toBeDisabled();
  await page.getByTestId('repair.desk.release.photo').click();
  const camera = page.getByTestId('desktop.camera');
  await expect(camera.getByTestId('desktop.camera.shoot')).toBeEnabled();
  await camera.getByTestId('desktop.camera.shoot').click();
  await camera.getByTestId('desktop.camera.use').click();
  await expect(page.getByTestId('repair.desk.release.submit')).toBeEnabled();
  await page.waitForTimeout(300);
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'release', 'dialog.png') });
  await page.getByTestId('repair.desk.release.submit').click();
  await expect(dialog).toHaveCount(0);
  await expect(release).toHaveCount(0);
  await expect(page.getByText('HP dilepas.').first()).toBeVisible();
  await shoot(page, {
    path: join(import.meta.dirname, 'artifacts', 'release', 'released.png'),
  });
});

test('a store owner reopens a cancelled servisan (Buka lagi) with why', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Yosua Wonda' }).click();
  await page.getByTestId('nav.repair').click();
  await page.getByTestId('repair.desk.board.views.pickup').click();
  await page.getByText('Daniel Tabuni').click();
  await page.getByTestId('repair.desk.ticket.more').click();
  await expect(page.getByRole('menuitem', { name: 'Buka lagi' })).toBeVisible();
  // The same moves as the phone's Lainnya: HP hilang last and in red.
  await expect(page.getByRole('menuitem').last()).toHaveText('Tandai HP hilang');
  await page.waitForTimeout(300);
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'reopen', 'offered.png') });
  await page.getByRole('menuitem', { name: 'Buka lagi' }).click();
  const dialog = page.getByTestId('repair.desk.reopenCancelled');
  await expect(dialog).toContainText(
    /Biaya pembatalan Rp.50\.000 dihapus dan status servisan menjadi Dikerjakan\./,
  );
  await page.waitForTimeout(300);
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'reopen', 'confirm.png') });
  await page.setViewportSize({ width: 1024, height: 520 });
  await shoot(page, {
    path: join(import.meta.dirname, 'artifacts', 'reopen', 'confirm-small.png'),
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(page.getByTestId('repair.desk.reopenCancelled.submit')).toBeDisabled();
  await expect(dialog).toContainText('Tulis alasan dulu.');
  await page.getByTestId('repair.desk.reopenCancelled.reason').fill('Pelanggan jadi servis');
  await expect(page.getByTestId('repair.desk.reopenCancelled.submit')).toBeEnabled();
  await page.waitForTimeout(300);
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'reopen', 'reason.png') });
  await page.getByTestId('repair.desk.reopenCancelled.submit').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Servisan dibuka lagi.').first()).toBeVisible();
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'reopen', 'reopened.png') });
});

test('a store owner closes a servisan whose phone is lost (HP hilang)', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Yosua Wonda' }).click();
  await page.getByTestId('nav.repair').click();
  await page.getByTestId('repair.desk.board.views.active').click();
  await page.getByText('Maria Kogoya').click();
  // One red link at the end of the page; HP hilang waits in the "⋯" menu, last and in red.
  await expect(page.getByTestId('repair.desk.ticket.action.markLost')).toHaveCount(0);
  await page.getByTestId('repair.desk.ticket.more').click();
  const lost = page.getByRole('menuitem', { name: 'Tandai HP hilang' });
  await expect(page.getByRole('menuitem').last()).toHaveText('Tandai HP hilang');
  await page.waitForTimeout(300);
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'lost', 'offered.png') });
  await lost.click();
  const dialog = page.getByTestId('repair.desk.lost');
  await expect(dialog).toContainText('Servisan ditutup tanpa biaya');
  // The DP it holds goes back once the loss is recorded.
  await expect(dialog).toContainText(/Ada DP Rp.50\.000\. Kembalikan setelah HP ditandai hilang\./);
  await expect(page.getByTestId('repair.desk.lost.submit')).toBeDisabled();
  await page.getByTestId('repair.desk.lost.reason').fill('Dicuri dari rak');
  await page
    .getByTestId('repair.desk.lost.settlement')
    .fill('Diganti HP bekas setara, DP dikembalikan lewat Kas');
  await expect(page.getByTestId('repair.desk.lost.submit')).toBeEnabled();
  await page.waitForTimeout(300);
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'lost', 'dialog.png') });
  await page.setViewportSize({ width: 1024, height: 520 });
  await shoot(page, {
    path: join(import.meta.dirname, 'artifacts', 'lost', 'dialog-small.png'),
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('repair.desk.lost.submit').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Servisan ditutup: HP hilang.').first()).toBeVisible();
  await expect(page.getByTestId('repair.desk.ticket')).toContainText('Hilang');
  // Giving the DP back is the one step left.
  await expect(page.getByTestId('repair.desk.ticket.refund')).toBeVisible();
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'lost', 'lost.png') });
  await page.setViewportSize({ width: 1024, height: 520 });
  await shoot(page, { path: join(import.meta.dirname, 'artifacts', 'lost', 'lost-small.png') });
});

test('an owner answers a request on its row under Persetujuan, without opening it', async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByTestId('desktop.person').click();
  await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
  await page.getByTestId('nav.attention').click();
  await openAttentionKind(page, /^Persetujuan/);
  await page.getByTestId('repair.desk.attention.requests').waitFor();
  const answers = page.locator(
    '[data-testid^="repair.desk.attention.answer."][data-testid$=".approve"]',
  );
  const before = await answers.count();
  expect(before).toBeGreaterThan(0);
  await page.waitForTimeout(400);
  await shoot(page, { path: 'e2e/artifacts/attention-answer-rows.png' });
  await answers.first().click();
  // Answered on the row: no dialog opens, the row leaves, and a toast says so.
  await expect(page.getByTestId('approvals.desk.dialog')).toHaveCount(0);
  await expect(page.getByText('Disetujui dan dicatat.')).toBeVisible();
  await expect(answers).toHaveCount(before - 1);
});
