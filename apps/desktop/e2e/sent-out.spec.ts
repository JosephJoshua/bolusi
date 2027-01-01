// A servisan sent to a technician outside the store on the PC, and taken back: on the servisan and on
// the board. Each step is checked against the layout rules at the counter sizes.
// Screenshots go to e2e/artifacts/sent-out/.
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
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'sent-out');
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
    await camera.getByTestId('desktop.camera.use').click();
  }
  await expect(camera).toBeHidden();
}

/** Opens the made-up store on the board, set up by `demo` (`stores=1`: its other stores send phones). */
async function start(width: number, height: number, demo = ''): Promise<void> {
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
  await page.evaluate((query) => {
    window.localStorage.clear();
    if (query !== '') window.localStorage.setItem('bolusi.demo.attention', query);
  }, demo);
  await page.reload();
  await toBoard(page);
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`sent out and taken back at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    await start(width, height);
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Budi Santoso' }).click();

    await page.getByTestId('nav.repair').click();
    await page.getByTestId('repair.desk.board.search').fill('K7Q-0011');
    await page.getByText('Maria Kogoya').click();
    await page.getByTestId('repair.desk.ticket.more').click();
    await check(`more-${size}`);
    await page.getByRole('menuitem', { name: 'Servis di luar' }).click();
    const submit = page.getByTestId('repair.desk.sendOut.submit');
    await expect(submit).toBeDisabled();
    await check(`empty-${size}`);
    await page.getByTestId('repair.desk.sendOut.name').fill('Pak Budi, Sinar Cell');
    await page.getByTestId('repair.desk.sendOut.phone').fill('0812-3456-7890');
    await expect(submit).toBeDisabled();
    await page.getByTestId('repair.desk.sendOut.photo').click();
    await snap(1);
    await page.getByTestId('repair.desk.sendOut.note').fill('Ganti IC, janji selesai Jumat');
    // Off the photo, whose "Foto ulang" fades in under the mouse.
    await page.mouse.move(0, 0);
    await check(`ready-${size}`);
    await submit.click();
    await expect(page.getByText('Pak Budi, Sinar Cell').first()).toBeVisible();
    await check(`ticket-${size}`);
    // The paper that goes along with it, among the ones "Cetak nota" prints.
    await page.getByTestId('repair.desk.ticket.action.print').click();
    await expect(
      page.getByTestId('repair.desk.print.slip').getByRole('radio', { name: 'Surat jalan' }),
    ).toBeChecked();
    await check(`travel-slip-${size}`);
    await page.keyboard.press('Escape');

    await page.getByTestId('repair.desk.board.search').fill('');
    await page.getByTestId('repair.desk.board.views.more').click();
    await page.getByTestId('repair.desk.board.views.outside').click();
    await expect(page.getByText('Pak Budi, Sinar Cell').first()).toBeVisible();
    await check(`board-${size}`);
    await page.getByText('Maria Kogoya').first().click();
    await page.getByRole('button', { name: 'HP sudah kembali' }).first().click();
    await check(`back-${size}`);
    await page.getByTestId('repair.desk.takeBack.note').fill('IC sudah diganti');
    const cost = page.getByTestId('repair.desk.takeBack.cost.choice');
    await expect(page.getByTestId('repair.desk.takeBack.submit')).toBeDisabled();
    await cost.getByText('Ada biaya').click();
    await page.getByTestId('repair.desk.takeBack.cost.amount').fill('250000');
    await check(`back-price-${size}`);
    await cost.getByText('Belum tahu').click();
    await page.getByTestId('repair.desk.takeBack.submit').click();
    await expect(page.getByTestId('repair.desk.takeBack.submit')).toHaveCount(0);
    const job = page.getByTestId('repair.desk.ticket.outsideJob.0');
    await expect(job).toContainText('Belum diisi');
    await job.scrollIntoViewIfNeeded();
    await check(`unpriced-${size}`);
    await page.getByTestId('repair.desk.ticket.outsideJob.0.price').click();
    await page.getByTestId('repair.desk.outsidePrice.cost.choice').getByText('Ada biaya').click();
    await page.getByTestId('repair.desk.outsidePrice.cost.amount').fill('250000');
    await check(`price-${size}`);
    await page.getByTestId('repair.desk.outsidePrice.submit').click();
    await expect(job).toContainText('250.000');
    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: 'Servis di luar' }).click();
    await page.getByTestId('repair.desk.sendOut.known').getByText('Pak Budi, Sinar Cell').click();
    await expect(page.getByTestId('repair.desk.sendOut.phone')).toHaveValue(/3456/);
    await check(`known-${size}`);
    await page.keyboard.press('Escape');
    const leave = page.getByRole('button', { name: 'Keluar', exact: true });
    if (await leave.isVisible()) await leave.click();

    // An owner takes one back at its price, sees it waiting in Perlu dicek and pays it from the drawer.
    // Each person of the demo has a store of their own.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.repair').click();
    await page.getByTestId('repair.desk.board.search').fill('K7Q-0011');
    await page.getByText('Maria Kogoya').click();
    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: 'Servis di luar' }).click();
    await page.getByTestId('repair.desk.sendOut.name').fill('Pak Budi, Sinar Cell');
    await page.getByTestId('repair.desk.sendOut.photo').click();
    await snap(1);
    await submit.click();
    await expect(submit).toHaveCount(0);
    await page.getByRole('button', { name: 'HP sudah kembali' }).first().click();
    await cost.getByText('Ada biaya').click();
    await page.getByTestId('repair.desk.takeBack.cost.amount').fill('250000');
    await page.getByTestId('repair.desk.takeBack.submit').click();
    await expect(job).toContainText('250.000');
    await page.getByTestId('nav.attention').click();
    await openAttentionKind(page, /[Ss]ervis di luar/);
    const row = page.locator('[data-testid^="repair.desk.attention.outsidePays.row."]').first();
    await expect(row).toContainText('Belum bayar Pak Budi');
    await check(`attention-${size}`);
    await row.click();
    await expect(job).toContainText('Belum dibayar');
    await job.scrollIntoViewIfNeeded();
    await check(`owed-${size}`);
    await page.getByTestId('repair.desk.ticket.outsideJob.0.pay').click();
    await expect(page.getByTestId('money.desk.move.reason')).toHaveValue(
      /^Servis luar K7Q-.*Pak Budi/,
    );
    await check(`pay-${size}`);
  });

  test(`repaired by another own store at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    await start(width, height, 'stores=1');
    const size = `${String(width)}x${String(height)}`;
    // A phone another store sent waits over the board; taking it in fills in the store and the phone.
    const sent = page.getByTestId('repair.desk.board.incoming.0');
    await expect(sent).toContainText('HP dari Toko Jayapura');
    await expect(page.getByTestId('repair.desk.board.incoming.1')).toContainText(
      'Klaim garansi servisan',
    );
    await check(`incoming-${size}`);
    // Searched for by the number its own store gave it, it still waits there.
    await page.getByTestId('repair.desk.board.search').fill('M4R-0087');
    await expect(sent).toContainText('Galaxy A54');
    await expect(page.getByText('Tidak ada servisan lain')).toBeVisible();
    await check(`incoming-search-${size}`);
    await sent.getByRole('button', { name: 'Terima HP' }).click();
    await expect(page.getByTestId('repair.desk.intake.name')).toHaveValue('Toko Jayapura');
    await expect(page.getByTestId('repair.desk.intake.model')).toHaveValue('Galaxy A54');
    await expect(page.getByTestId('repair.desk.intake.complaint')).toHaveValue(
      'Mati total setelah kena air',
    );
    await check(`incoming-intake-${size}`);
    await page.getByTestId('nav.repair').click();

    // One repaired here for another store goes back unpaid, with no owner asked.
    await page.getByTestId('repair.desk.board.search').fill('M2K-0031');
    await page.getByText('Toko Manokwari').first().click();
    await expect(page.getByTestId('repair.desk.ticket.forStore')).toContainText(/M2K-.?0031/);
    await expect(page.getByTestId('repair.desk.ticket.closedThere')).toBeVisible();
    await check(`theirs-${size}`);
    await page.getByTestId('repair.desk.ticket.action.handover').click();
    await expect(page.getByTestId('repair.desk.handover.unpaidReason')).toHaveValue(
      'Dibayar Toko Manokwari nanti',
    );
    await check(`theirs-handover-${size}`);
    await page
      .getByTestId('repair.desk.handover')
      .getByRole('button', { name: 'Kembali', exact: true })
      .click();

    // And one of this store's goes to another, whose bill is what it costs.
    await page.getByTestId('repair.desk.board.search').fill('K7Q-0011');
    await page.getByText('Maria Kogoya').click();
    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: 'Servis di luar' }).click();
    await page.getByRole('radio', { name: 'Toko lain' }).click();
    await check(`store-empty-${size}`);
    await page.getByTestId('repair.desk.sendOut.stores').getByText('Toko Manokwari').click();
    await page.getByTestId('repair.desk.sendOut.photo').click();
    await snap(1);
    await page.mouse.move(0, 0);
    await check(`store-ready-${size}`);
    await page.getByTestId('repair.desk.sendOut.submit').click();
    await expect(page.getByText('Toko Manokwari').first()).toBeVisible();
    await check(`store-ticket-${size}`);
    await page.getByRole('button', { name: 'HP sudah kembali' }).first().click();
    await expect(page.getByTestId('repair.desk.takeBack.bill')).toContainText('350.000');
    await check(`store-back-${size}`);
    await page.getByTestId('repair.desk.takeBack.submit').click();
    const job = page.getByTestId('repair.desk.ticket.outsideJob.0');
    await expect(job).toContainText('350.000');
    await job.scrollIntoViewIfNeeded();
    await check(`store-owed-${size}`);
  });

  test(`a phone the other store never took in at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    await start(width, height);
    const size = `${String(width)}x${String(height)}`;
    // Only an owner records a phone as lost.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.repair').click();
    await page.getByTestId('repair.desk.board.search').fill('K7Q-0011');
    await page.getByText('Maria Kogoya').click();
    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: 'Servis di luar' }).click();
    await page.getByRole('radio', { name: 'Toko lain' }).click();
    await page.getByTestId('repair.desk.sendOut.stores').getByText('Toko Manokwari').click();
    await page.getByTestId('repair.desk.sendOut.photo').click();
    await snap(1);
    await page.getByTestId('repair.desk.sendOut.submit').click();
    // HP hilang says which store has it; taken back, it costs nothing and says why.
    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: 'Tandai HP hilang' }).click();
    await expect(page.getByTestId('repair.desk.lost.outside')).toContainText('Toko Manokwari');
    await check(`lost-other-store-${size}`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'HP sudah kembali' }).first().click();
    await expect(page.getByTestId('repair.desk.takeBack.bill')).toContainText('Belum ada biaya');
    await check(`never-taken-${size}`);
    await page.getByTestId('repair.desk.takeBack.submit').click();
    await expect(page.getByTestId('repair.desk.ticket.outsideJob.0')).toContainText('Gratis');
  });

  test(`cancelled with a part still out at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    await start(width, height);
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.repair').click();
    await page.getByText('Maria Kogoya').first().click();
    await page.getByTestId('repair.desk.ticket.parts.take').click();
    await page.locator('[data-testid^="inventory.desk.take.choice."]').first().click();
    await page.getByTestId('inventory.desk.take.submit').click();
    await expect(page.getByTestId('inventory.desk.take.submit')).toHaveCount(0);
    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: /^Batalkan/ }).click();
    await expect(page.getByTestId('repair.desk.cancel.partsOut')).toBeVisible();
    await check(`cancel-parts-out-${String(width)}x${String(height)}`);
  });
}
