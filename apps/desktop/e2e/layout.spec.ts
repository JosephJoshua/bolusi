// Every main PC screen at the sizes counters use, checked against the design guide's layout rules
// (packages/test-support/src/layout-audit.ts): nothing cut off, overlapping or off the type scale,
// one filled primary in view. Screenshots go to e2e/artifacts/layout/.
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

import { storeDayOf } from '@bolusi/schemas';

// A fresh profile for this file, so a setting saved by an earlier run (the sidebar left expanded)
// never changes the layout these tests measure. Restarts within the file keep it.
const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));

import { expectCleanLayout, type LayoutRule } from '@bolusi/test-support/layout-audit';
import { desktopType, themeVariables } from '@bolusi/ui-web/theme';

import { openAttentionKind } from './attention-kind.js';
import { LAYOUT_WALK_SIZES, layoutWalkTitle } from './screen-sizes.js';
import { NOON_DEMO } from './noon.js';
import { pointerAway } from './pointer.js';
import { navButton, openPlace, toBoard, openFoundItem, openView } from './sidebar.js';
import { openSellWay } from './sell-way.js';
import { shoot } from './shoot.js';
import { openReport } from './report-tab.js';

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'layout');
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

async function check(name: string, allow: readonly LayoutRule[] = []): Promise<void> {
  await page.waitForTimeout(250);
  await shoot(page, { path: path.join(ARTIFACTS, `${name}.png`) });
  // The title bar's own controls end at the right, past room for the caption buttons only, on
  // every page and whatever the window's geometry says.
  const barEnd = await page.evaluate(() => {
    const person = document.querySelector('[data-testid="desktop.person"]');
    const bar = document.querySelector('[data-testid="desktop.titlebar"]');
    return person === null || bar === null
      ? null
      : bar.getBoundingClientRect().right - person.getBoundingClientRect().right;
  });
  if (barEnd !== null) expect(barEnd, `${name}: title bar controls at the right`).toBeLessThan(200);
  await expectCleanLayout(
    page,
    {
      ladder: LADDER,
      fontScale: 1,
      minTarget: 24,
      primaryFill: themeVariables()['--b-primary'] ?? '',
      skip: allow,
    },
    name,
  );
}

for (const [width, height] of LAYOUT_WALK_SIZES) {
  test(layoutWalkTitle(width, height), async () => {
    // One walk through every main screen, each checked and shot: longer than one screen's test.
    test.setTimeout(480_000);
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
    // A fake webcam, for the photos the screens take.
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
    // The installed app ignores BOLUSI_DESKTOP_DATA_DIR: wipe its page settings (the sidebar) too.
    await page.evaluate(() => window.localStorage.clear());
    await page.clock.install({ time: NOON_DEMO });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;

    await check(`board-${size}`);
    await page.getByText('Maria Kogoya').click();
    await expect(page.getByTestId('repair.desk.ticket.customer')).toBeVisible();
    await check(`ticket-${size}`);
    // A regular: his servisan lists the one he brought in months ago.
    await page.getByText('Yohanis Wenda').first().click();
    await page.getByTestId('repair.desk.ticket.pastRepairs').scrollIntoViewIfNeeded();
    await check(`ticket-past-repairs-${size}`);
    await page.keyboard.press('Escape');

    // Di toko and the check of the phones on the shelves.
    await page.getByTestId('repair.desk.board.views.more').click();
    await expect(page.getByTestId('repair.desk.board.views.inStore')).toBeVisible();
    await check(`more-lists-${size}`);
    await page.getByTestId('repair.desk.board.views.inStore').click();
    await expect(page.getByTestId('repair.desk.board.check.start')).toBeVisible();
    await check(`in-store-${size}`);
    await page.getByTestId('repair.desk.board.check.start').click();
    await expect(page.getByTestId('repair.desk.check.progress')).toBeVisible();
    await check(`phone-check-${size}`);
    await page.getByTestId('repair.desk.check').getByRole('button', { name: 'Kembali' }).click();
    // The customers due a reminder, and those due a review ask, each list on its own tab.
    await openView(page, 'remind');
    await expect(page.getByText('Agustina Rumbiak').first()).toBeVisible();
    // How long the phone waited and which reminder is due, even where the date column folds away.
    await expect(page.getByTestId('repair.desk.board.due').first()).toContainText(
      /Pengingat\spertama/,
    );
    // Its lines stay inside the row, never over the row under it.
    const due = await page.getByTestId('repair.desk.board.due').first().boundingBox();
    const dueRow = await page
      .getByTestId('repair.desk.board.due')
      .first()
      .locator('xpath=ancestor::*[@role="row"][1]')
      .boundingBox();
    expect(due!.y + due!.height).toBeLessThanOrEqual(dueRow!.y + dueRow!.height);
    await check(`board-remind-${size}`);
    // At handover the photo is compared with intake's at once: a clear difference warns the counter.
    await page.getByText('Agustina Rumbiak').first().click();
    await page.getByTestId('repair.desk.ticket.action.handover').click();
    await page.getByTestId('repair.desk.handover').waitFor();
    await page.getByTestId('repair.desk.handover.photo').click();
    const proofCamera = page.getByTestId('desktop.camera');
    await proofCamera.getByTestId('desktop.camera.shoot').click();
    await proofCamera.getByTestId('desktop.camera.use').click();
    await expect(proofCamera).toBeHidden();
    await expect(page.getByTestId('repair.desk.handover.photoWarning')).toContainText(
      'Tampak ada kerusakan baru',
    );
    await page.getByTestId('repair.desk.handover.photoWarning').scrollIntoViewIfNeeded();
    await check(`handover-photo-warning-${size}`);
    await page
      .getByTestId('repair.desk.handover')
      .getByRole('button', { name: 'Kembali', exact: true })
      .click();
    // Leaving with a photo taken asks first.
    await page.getByRole('button', { name: 'Keluar', exact: true }).click();
    await expect(page.getByTestId('repair.desk.handover')).toBeHidden();
    await page.keyboard.press('Escape');
    await page.getByTestId('repair.desk.board.views.late').click();
    await expect(page.getByText(/^Terlambat \d+ hari$/).first()).toBeVisible();
    await check(`board-late-${size}`);
    await openView(page, 'review');
    await expect(page.getByText('Yakob Tabuni').first()).toBeVisible();
    await check(`board-review-${size}`);
    await page.getByTestId('repair.desk.board.views.active').click();

    await page.keyboard.press('F2');
    await expect(page.getByTestId('repair.desk.intake')).toBeVisible();
    await check(`intake-${size}`);
    // A part repair picked: its grades, one picked, with the warranty beside it.
    await page
      .getByTestId('repair.desk.intake.repairTypes')
      .getByRole('button', { name: 'Ganti layar' })
      .click();
    await page
      .getByTestId('repair.desk.intake.grade.screen')
      .getByRole('radio', { name: 'Original' })
      .click();
    await page.getByTestId('repair.desk.intake.grade').scrollIntoViewIfNeeded();
    await check(`intake-grade-${size}`);
    // A phone the list prices: its line fills in; typed lower, the list's price shows under it.
    const input = (id: string) =>
      page.locator(`input[data-testid="${id}"], [data-testid="${id}"] input`).first();
    await input('repair.desk.intake.brand').fill('Samsung');
    await input('repair.desk.intake.model').fill('Galaxy A12');
    await expect(input('repair.desk.intake.line.0.description')).toHaveValue(
      'Ganti layar (Original)',
    );
    // The store's past servisan of this phone with a like complaint, as a suggestion.
    await page
      .locator(
        'textarea[data-testid="repair.desk.intake.complaint"], [data-testid="repair.desk.intake.complaint"] textarea',
      )
      .first()
      .fill('Layar retak');
    await expect(page.getByTestId('repair.desk.intake.hint.screen')).toContainText(
      '9 servisan · biasanya Rp 450.000',
    );
    await page.getByTestId('repair.desk.intake.hints').scrollIntoViewIfNeeded();
    await check(`intake-hints-${size}`);
    await input('repair.desk.intake.line.0.amount').fill('400000');
    await expect(page.getByTestId('repair.desk.intake.line.0.listed')).toContainText('Rp 450.000');
    await page.getByTestId('repair.desk.intake.lines').scrollIntoViewIfNeeded();
    await check(`intake-listed-${size}`);
    await page.keyboard.press('Escape');
    // Leaving an intake with something typed asks first.
    const discard = page.getByRole('alertdialog');
    if (await discard.isVisible().catch(() => false)) {
      await discard.getByRole('button').last().click();
    }

    for (const [place, name] of [
      ['Daftar harga', 'prices'],
      ['Kas', 'kas'],
      // Barang folds into one row until it is open; the row opens its stock.
      ['Barang', 'barang'],
      ['Pengaturan', 'pengaturan'],
    ] as const) {
      await navButton(page, place).first().click();
      await check(`${name}-${size}`);
      if (place === 'Kas') {
        // The counter's store cost above the drawer's limit goes to the owner instead of saving.
        await page.getByTestId('money.desk.kas.move').click();
        await page.getByTestId('money.desk.move.kind.expense').click();
        await page.getByTestId('money.desk.move.category.upkeep').click();
        await page.getByTestId('money.desk.move.reason').fill('Ganti kaca etalase');
        // Within the limit, a store cost waits for its receipt photo.
        await page.getByTestId('money.desk.move.amount').fill('35000');
        await expect(page.getByTestId('money.desk.move.receipt')).toBeVisible();
        await check(`kas-receipt-${size}`);
        await page.getByTestId('money.desk.move.amount').fill('800000');
        await expect(page.getByTestId('money.desk.move.receipt')).toBeHidden();
        await expect(page.getByTestId('money.desk.move.askHint')).toContainText('500.000');
        // Picking a category scrolled the dialog down: back to the amount, which leads it.
        await page
          .getByTestId('money.desk.move')
          .getByText('Jumlah', { exact: true })
          .evaluate((label) => label.scrollIntoView({ block: 'nearest' }));
        await check(`kas-ask-${size}`);
        // Leaving it typed in asks first.
        await page.getByRole('button', { name: 'Kembali', exact: true }).click();
        await page.getByRole('button', { name: 'Keluar', exact: true }).click();
        await expect(page.getByTestId('money.desk.move')).toBeHidden();
        // A bank deposit above it asks nobody: Cocokkan mutasi checks it on the statement.
        await page.getByTestId('money.desk.kas.move').click();
        await page.getByTestId('money.desk.move.kind.deposit').click();
        await page.getByTestId('money.desk.move.reason').fill('Setor hasil minggu ini');
        await page.getByTestId('money.desk.move.amount').fill('1500000');
        await expect(page.getByTestId('money.desk.move.askHint')).toHaveCount(0);
        await check(`kas-deposit-no-ask-${size}`);
        await page.getByRole('button', { name: 'Kembali', exact: true }).click();
        await page.getByRole('button', { name: 'Keluar', exact: true }).click();
        await expect(page.getByTestId('money.desk.move')).toBeHidden();
        await page.getByTestId('money.desk.kas.count').click();
        await expect(page.getByTestId('money.desk.count')).toContainText('belum ditutup');
        await check(`kas-count-cards-${size}`);
        await page.keyboard.press('Escape');
        await expect(page.getByTestId('money.desk.count')).toHaveCount(0);
        // Settlement EDC: the slip's photo and total, then only that Bolusi has something else.
        await page.getByTestId('money.desk.kas.cards').click();
        await expect(page.getByTestId('money.desk.card.waiting')).toBeVisible();
        await check(`card-settlement-${size}`);
        await page.getByTestId('money.desk.card.slip').click();
        await page.getByTestId('desktop.camera.shoot').click();
        await page.getByTestId('desktop.camera.use').click();
        await expect(page.getByTestId('desktop.camera')).toBeHidden();
        await page.getByTestId('money.desk.card.total').fill('1000');
        await check(`card-settlement-filled-${size}`);
        await page.getByRole('button', { name: 'Simpan', exact: true }).click();
        await expect(page.getByTestId('money.desk.card.differs')).toBeVisible();
        await expect(page.getByTestId('money.desk.card.differs')).not.toContainText(/Kurang|Lebih/);
        await check(`card-settlement-differs-${size}`);
        await page.getByRole('button', { name: 'Sudah benar', exact: true }).click();
        await expect(page.getByTestId('money.desk.card.differs')).toHaveCount(0);
        await page.getByTestId('money.desk.kas.cards').click();
        await expect(page.getByTestId('money.desk.card.settled')).toBeVisible();
        await check(`card-settlement-settled-${size}`);
        await page.getByRole('button', { name: 'Selesai', exact: true }).click();
        // The counter counts blind: a count checked is saved, so left and opened again it shows
        // the same figure, said to be kept, to count again or explain.
        if (size === '1024x520') {
          await page.getByTestId('money.desk.kas.count').click();
          await page.getByTestId('money.desk.count.counted').fill('0');
          await page.getByRole('button', { name: 'Cek hitungan', exact: true }).click();
          await expect(page.getByTestId('money.desk.count.recount')).toBeVisible();
          // Counting again or saving are the footer; the ✕ leaves.
          await expect(
            page.getByTestId('money.desk.count').getByRole('button', { name: 'Kembali' }),
          ).toHaveCount(0);
          await page.getByTestId('money.desk.count').getByRole('button', { name: 'Tutup' }).click();
          await expect(page.getByTestId('money.desk.count')).toHaveCount(0);
          await page.getByTestId('money.desk.kas.count').click();
          // While counting again is offered, the saved figure says only when it was counted.
          await expect(page.getByTestId('money.desk.count.keptAt')).toHaveText(
            /^Dihitung \d{2}\.\d{2}$/,
          );
          await check(`kas-count-kept-${size}`);
          await page.getByTestId('money.desk.count').getByRole('button', { name: 'Tutup' }).click();
          await expect(page.getByTestId('money.desk.count')).toHaveCount(0);
        }
      }
    }

    // Jual: a lone item clicked twice, a case colour, then cash with change.
    await navButton(page, 'Jual').first().click();
    await page.getByTestId('sales.desk.sell.table').waitFor();
    await check(`jual-${size}`);
    await page.getByTestId('sales.desk.sell.search').fill('tempered a14');
    const glass = page.getByTestId('sales.desk.sell.table').getByRole('row').nth(1);
    await expect(glass).toContainText('Tempered glass');
    await glass.click();
    await glass.click();
    await page.getByTestId('sales.desk.sell.search').fill('softcase 13');
    await page
      .getByTestId('sales.desk.sell.row.prod-case-ip13.options')
      .getByText('Hitam', { exact: true })
      .click();
    await check(`jual-cart-${size}`);
    // A new customer from the pick: the name typed in the search comes along.
    await page.getByTestId('sales.desk.sell.cart.customer').click();
    await page.getByTestId('sales.desk.sell.customers.search').fill('Yakobus');
    await page.getByTestId('sales.desk.sell.customers.add').click();
    await expect(page.getByTestId('sales.desk.sell.customers.new.name')).toHaveValue('Yakobus');
    await page.getByTestId('sales.desk.sell.customers.new.phone').fill('081299887766');
    await expect(page.getByTestId('sales.desk.sell.customers.new.sameNumber')).toBeVisible();
    await check(`jual-customer-same-number-${size}`);
    await page.getByTestId('sales.desk.sell.customers.new.phone').fill('081234567890');
    await check(`jual-customer-new-${size}`);
    await page.getByTestId('sales.desk.sell.customers.new.save').click();
    await expect(page.getByTestId('sales.desk.sell.cart.customer')).toContainText('Yakobus');
    // A discount with its reason: the counter gives none of its own, so it asks first. Not
    // approved yet, the discount is taken off again and the sale goes on at its prices.
    await page.getByTestId('sales.desk.sell.cart.discount.open').click();
    await page.getByTestId('sales.desk.sell.cart.discount.amount').fill('20000');
    await page.getByTestId('sales.desk.sell.cart.discount.reason').fill('Pelanggan tetap');
    await expect(page.getByTestId('sales.desk.sell.cart.hint')).toContainText(
      /perlu\s(disetujui|persetujuan)/i,
    );
    await check(`jual-discount-ask-${size}`);
    await page.getByTestId('sales.desk.sell.cart.save').click();
    await expect(page.getByTestId('sales.desk.sell.cart.hint')).toHaveText(
      'Menunggu persetujuan diskon.',
    );
    await expect(page.getByTestId('sales.desk.sell.cart.locked')).toContainText('menunggu');
    await check(`jual-discount-waiting-${size}`);
    await page.getByTestId('sales.desk.sell.cart.discount.remove').click();
    await expect(page.getByTestId('sales.desk.sell.cart.discount')).toHaveCount(0);
    const pay = page.getByTestId('sales.desk.sell.cart.pay');
    await pay.getByText('Tunai', { exact: true }).click();
    await page.getByTestId('sales.desk.sell.cart.pay.line0.tendered').fill('2000000');
    await check(`jual-pay-${size}`);
    await page.getByTestId('sales.desk.sell.cart.save').click();
    // Change of Rp 100.000 or more is checked before the sale is saved.
    await page.getByTestId('sales.desk.sell.cart.changeCheck.confirm').click();
    await expect(page.getByTestId('sales.desk.sell.cart.done')).toBeVisible();
    await check(`jual-done-${size}`);
    // No receipt printer is picked on this PC yet: the receipt says where to pick one.
    await page.getByTestId('sales.desk.sell.cart.print').click();
    await expect(page.getByTestId('sales.desk.sell.cart.receiptProblem')).toContainText(
      'Printer struk belum dipilih',
    );
    await expect(page.getByTestId('sales.desk.sell.cart.openSettings')).toBeVisible();
    await check(`jual-receipt-problem-${size}`);
    // Picked over the sale, which is still there to print from.
    await page.getByTestId('sales.desk.sell.cart.openSettings').click();
    await expect(page.getByTestId('sales.desk.receiptPrinter')).toBeVisible();
    await check(`jual-printers-${size}`);
    await page.getByTestId('desktop.printers.close').click();
    await expect(page.getByTestId('sales.desk.sell.cart.done')).toBeVisible();
    await page.getByTestId('sales.desk.sell.cart.new').click();
    // A cart held for later, then carried on with and emptied.
    await page.getByTestId('sales.desk.sell.search').fill('tempered a14');
    const heldGlass = page.getByTestId('sales.desk.sell.table').getByRole('row').nth(1);
    await expect(heldGlass).toContainText('Tempered glass');
    await heldGlass.click();
    await page.getByTestId('sales.desk.sell.cart.hold').click();
    await page.getByTestId('sales.desk.sell.search').fill('softcase 13');
    await page
      .getByTestId('sales.desk.sell.row.prod-case-ip13.options')
      .getByText('Biru', { exact: true })
      .click();
    await page.getByTestId('sales.desk.sell.cart.hold').click();
    await page.getByTestId('sales.desk.sell.search').fill('tempered a14');
    await expect(heldGlass).toContainText('Tempered glass');
    await heldGlass.click();
    await page.getByTestId('sales.desk.sell.heldOpen').click();
    await expect(page.getByTestId(/^sales\.desk\.sell\.held\.held-[^.]+$/)).toHaveCount(2);
    await check(`jual-held-${size}`);
    await page
      .getByTestId(/^sales\.desk\.sell\.held\.held-/)
      .first()
      .click();
    // The cart in hand was held in its place: two are held again.
    await expect(page.getByTestId('sales.desk.sell.heldOpen')).toHaveAttribute(
      'aria-label',
      '2 keranjang ditahan',
    );
    await page.getByTestId('sales.desk.sell.cart.clear').click();
    await page.getByTestId('sales.desk.sell.cart.clearConfirm.confirm').click();
    // A Reseller takes goods on bon: part paid in cash, the rest owed under their name.
    await page.getByTestId('sales.desk.sell.search').fill('tempered a14');
    await expect(heldGlass).toContainText('Tempered glass');
    await heldGlass.click();
    await heldGlass.click();
    await page.getByTestId('sales.desk.sell.cart.customer').click();
    await page
      .getByTestId('sales.desk.sell.customers')
      .getByText('Reseller', { exact: true })
      .first()
      .click();
    await page.getByTestId('sales.desk.sell.cart.bon.toggle').click();
    await page.getByTestId('sales.desk.sell.cart.bon.amount').fill('20000');
    await page.getByTestId('sales.desk.sell.cart.pay').getByText('Tunai', { exact: true }).click();
    await check(`jual-bon-${size}`);
    await page.getByTestId('sales.desk.sell.cart.save').click();
    await expect(page.getByTestId('sales.desk.sell.cart.bon')).toContainText('Rp 20.000');
    await check(`jual-bon-done-${size}`);
    await page.getByTestId('sales.desk.sell.cart.new').click();
    // Riwayat penjualan: Yakobus's sale, opened beside the table with its receipt again.
    await navButton(page, 'Riwayat penjualan').first().click();
    const sold = page
      .getByTestId('sales.desk.history.table')
      .getByRole('row')
      .filter({ hasText: 'Softcase' })
      .first();
    await expect(sold).toContainText('Tempered glass');
    await check(`jual-history-${size}`);
    await sold.click();
    await expect(page.getByTestId('sales.desk.history.sale.total')).toContainText('Rp');
    await expect(page.getByTestId('sales.desk.history.sale.send')).toBeEnabled();
    // Sold to Yakobus: the sale also prints as an invoice on this PC's document printer.
    await page.getByTestId('sales.desk.history.sale.more').click();
    await expect(page.getByTestId('sales.desk.history.sale.invoice')).toBeVisible();
    await check(`jual-history-sale-${size}`);
    // Retur barang: the counter picks a piece that came back damaged and asks for it.
    await page.getByRole('menuitem', { name: 'Retur barang' }).click();
    await page
      .getByTestId(/^sales\.desk\.history\.sale\.return\.line\.[^.]+\.qty\.increase$/)
      .first()
      .click();
    await page
      .getByTestId(/^sales\.desk\.history\.sale\.return\.line\.[^.]+\.damaged$/)
      .first()
      .click();
    await page
      .getByTestId(/^sales\.desk\.history\.sale\.return\.line\.[^.]+\.cause\.store$/)
      .first()
      .click();
    // The button is off until a reason is written, and the dialog says so.
    await expect(page.getByTestId('sales.desk.history.sale.return')).toContainText(
      /Tulis alasan\sretur\./,
    );
    await page.getByTestId('sales.desk.history.sale.return.reason').fill('Retak di sudut');
    await check(`jual-return-ask-${size}`);
    await page.getByTestId('sales.desk.history.sale.return.primary').click();
    await expect(page.getByTestId('sales.desk.history.sale.return.status')).toContainText(
      'Menunggu',
    );
    // While it waits, the dialog says what was asked, nothing to change, and the asker may take
    // it back.
    await expect(page.getByTestId('sales.desk.history.sale.return.lines')).toContainText(', rusak');
    await expect(page.getByTestId('sales.desk.history.sale.return.reason')).toHaveCount(1);
    await expect(page.getByTestId('sales.desk.history.sale.return.status.withdraw')).toBeVisible();
    await check(`jual-return-waiting-${size}`, ['stranded-action']);
    await page.getByTestId('sales.desk.history.sale.return.close').click();
    await expect(page.getByTestId('sales.desk.history.sale.returnStatus')).toContainText(
      'Menunggu',
    );
    await expect(page.getByTestId('sales.desk.history.sale.returnStatus.withdraw')).toBeVisible();
    // Taking it back is a danger text button set apart under the banner's words (design guide §2,
    // destructive actions), as a kasbon's is in Gaji.
    await check(`jual-return-waiting-sale-${size}`, ['stranded-action']);
    await page.getByTestId('sales.desk.history.sale.returnStatus.withdraw').click();
    await expect(
      page.getByTestId('sales.desk.history.sale.returnStatus.withdrawConfirm'),
    ).toContainText('Batalkan permintaan');
    await page.getByTestId('sales.desk.history.sale.returnStatus.withdrawConfirm.confirm').click();
    await expect(page.getByTestId('sales.desk.history.sale.returnStatus')).toHaveCount(0);
    await expect(page.getByTestId('sales.desk.history.sale.more')).toBeVisible();
    // Klaim garansi: the tempered glass cracked by itself, swapped for the same one at once.
    await page.getByTestId('sales.desk.history.sale.more').click();
    await page.getByRole('menuitem', { name: 'Klaim garansi' }).click();
    await expect(page.getByTestId('sales.desk.history.sale.claim')).toContainText(
      /Pilih\spenyebab/,
    );
    await page.getByTestId('sales.desk.history.sale.claim.cause.supplier').click();
    await expect(page.getByTestId('sales.desk.history.sale.claim')).toContainText(
      /Tulis\skerusakannya\./,
    );
    await page.getByTestId('sales.desk.history.sale.claim.reason').fill('Retak sendiri');
    await check(`jual-claim-${size}`);
    await page.getByTestId('sales.desk.history.sale.claim.primary').click();
    await expect(page.getByTestId('sales.desk.history.sale.claims')).toContainText('Retak sendiri');
    await check(`jual-claimed-${size}`);
    // Batalkan penjualan: the counter gives a reason and asks an owner or Manajer.
    await page.getByTestId('sales.desk.history.sale.more').click();
    await page.getByRole('menuitem', { name: 'Batalkan penjualan' }).click();
    await expect(page.getByTestId('sales.desk.history.sale.cancel')).toContainText(
      /Tulis alasan\spembatalan\./,
    );
    await page.getByTestId('sales.desk.history.sale.cancel.reason').fill('Salah ukuran');
    await check(`jual-cancel-ask-${size}`);
    await page.getByTestId('sales.desk.history.sale.cancel.primary').click();
    // Asked: the dialog closes, and the sale says it is waiting in place of the cancel button;
    // nothing is returned from it meanwhile.
    await expect(page.getByTestId('sales.desk.history.sale.cancel')).toHaveCount(0);
    await expect(page.getByTestId('sales.desk.history.sale.cancelStatus')).toContainText(
      'Menunggu',
    );
    await page.getByTestId('sales.desk.history.sale.more').click();
    await expect(page.getByTestId('sales.desk.history.sale.invoice')).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Retur barang' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    // The asker may take it back: a danger text button set apart under the banner's words.
    await expect(page.getByTestId('sales.desk.history.sale.cancelStatus.withdraw')).toBeVisible();
    await check(`jual-cancel-waiting-sale-${size}`, ['stranded-action']);
    await page.getByTestId('sales.desk.history.sale.close').click();
    // Today's sale by its number from yesterday: the search looks through every day.
    // The number column (J-<device code>-<counter>) runs into the items column's first word.
    // It is back once the pane has given its room back.
    await expect(sold).toContainText(/J-[A-Z0-9]+-\d+/);
    const number =
      /J-[A-Z0-9]+-\d+(?=[A-Z][a-z])/.exec((await sold.textContent()) ?? '')?.[0] ?? '';
    expect(number).not.toBe('');
    await page.getByTestId('sales.desk.history.previous').click();
    await page.getByTestId('sales.desk.history.search').fill(number);
    await expect(page.getByTestId('sales.desk.history.allDays')).toBeVisible();
    // Found in the same table, alone, its row opening the sale beside it.
    await expect(page.getByTestId('sales.desk.history.table')).toContainText(number);
    await expect(page.getByTestId('sales.desk.history.table')).toContainText('Rp');
    await check(`jual-by-number-${size}`);
    await page.getByTestId('sales.desk.history.search').fill('');
    await page.getByTestId('sales.desk.history.today').click();
    // The Reseller's sale on bon: a return lowers the bon first, and only the rest goes back.
    await expect(page.getByTestId('toast')).toHaveCount(0, { timeout: 15_000 });
    await page
      .getByTestId('sales.desk.history.table')
      .getByRole('row')
      .filter({ hasText: 'Bon Rp 20.000' })
      .first()
      .click();
    await page.getByTestId('sales.desk.history.sale.more').click();
    await page.getByRole('menuitem', { name: 'Retur barang' }).click();
    await page
      .getByTestId(/^sales\.desk\.history\.sale\.return\.line\.[^.]+\.qty\.increase$/)
      .first()
      .click();
    await expect(page.getByTestId('sales.desk.history.sale.return.reduces')).toContainText(
      'Rp 20.000',
    );
    // Behind the dialog the narrow sale pane wraps "Pelanggan: Benny Kambu", its name a link in
    // the sentence, not an action left on its own.
    await check(`jual-return-bon-${size}`, ['stranded-action']);
    await page.getByTestId('sales.desk.history.sale.return.close').click();
    await page.getByTestId('sales.desk.history.sale.close').click();

    // Pelanggan: Yakobus, just added, leads the list with what he bought; a Kasir reads his
    // price category and bon limit but does not change them.
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    const customers = page.getByTestId('sales.desk.customers.table');
    await customers.waitFor();
    await check(`pelanggan-${size}`);
    await page.getByTestId('sales.desk.customers.search').fill('yakobus');
    await customers.getByRole('row').nth(1).click();
    const customerPane = page.getByTestId('sales.desk.customers.pane');
    await expect(customerPane.getByTestId('sales.desk.customers.pane.sales')).toContainText(
      'Tempered glass',
    );
    await expect(page.getByTestId('sales.desk.customers.pane.category.change')).toHaveCount(0);
    await check(`pelanggan-customer-${size}`);
    await customerPane.getByTestId('sales.desk.customers.pane.close').click();

    // The glass's stock history names the sale it left with, and opens it in Riwayat penjualan.
    await openPlace(page, 'Barang');
    await navButton(page, 'Stok').first().click();
    await openFoundItem(page, 'tempered a14', /Tempered glass/);
    // What the other stores hold now; the counter sees it without asking (no Minta here).
    await expect(
      page
        .getByTestId('inventory.desk.part.elsewhere')
        .locator('[data-testid^="inventory.desk.part.elsewhere.store."]')
        .first(),
    ).toContainText(/\d/);
    await page.getByTestId('inventory.desk.part.elsewhere').scrollIntoViewIfNeeded();
    await check(`part-elsewhere-${size}`);
    const soldLine = page
      .locator('[data-testid^="inventory.desk.part.timeline.entry."][data-testid$=".open"]')
      .filter({ hasText: 'Terjual' })
      .first();
    await soldLine.scrollIntoViewIfNeeded();
    await check(`part-history-links-${size}`);
    await soldLine.click();
    await expect(page.getByTestId('sales.desk.history.sale.total')).toContainText('Rp');

    // The counter counts a delivery in: no new order, no prices, no nota reading.
    await openPlace(page, 'Barang');
    await navButton(page, 'Belanja').first().click();
    await expect(page.getByTestId('purchasing.desk.table')).toBeVisible();
    await expect(page.getByTestId('purchasing.desk.new')).toHaveCount(0);
    await page
      .getByTestId('purchasing.desk.table')
      .getByRole('row')
      .filter({ hasText: 'Dipesan' })
      .first()
      .click();
    await check(`belanja-counter-${size}`);
    await page.getByTestId('purchasing.desk.order.receive').click();
    await expect(page.getByTestId('purchasing.desk.receive')).toBeVisible();
    await expect(page.getByTestId('purchasing.desk.receive.nota.take')).toHaveCount(0);
    await check(`receive-counter-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('purchasing.desk.receive')).toHaveCount(0);

    // The owner's pages under Barang: Belanja and Kiriman, each with its first row open.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    // An owner opens on Perlu dicek, Beranda's first section; the cards are under Ringkasan.
    await openPlace(page, 'Beranda');
    await page.getByTestId('nav.beranda').click();
    await expect(page.getByTestId('desktop.beranda.card.payments')).toBeVisible();
    // The owner sets a customer's price category and own bon limit on Pelanggan.
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.customers').click();
    await page.getByTestId('sales.desk.customers.search').fill('yakobus');
    await page.getByTestId('sales.desk.customers.table').getByRole('row').nth(1).click();
    await page.getByTestId('sales.desk.customers.pane.category.change').click();
    await expect(page.getByTestId('sales.desk.customers.category')).toBeVisible();
    await check(`pelanggan-category-${size}`);
    await page
      .getByTestId('sales.desk.customers.category.options')
      .getByText('Grosir', { exact: true })
      .click();
    await page.getByTestId('sales.desk.customers.category.submit').click();
    await expect(page.getByTestId('sales.desk.customers.pane.category')).toContainText('Grosir');
    await page.getByTestId('sales.desk.customers.pane.bon.change').click();
    await page.getByTestId('sales.desk.customers.bon.mode.own').click();
    await page.getByTestId('sales.desk.customers.bon.amount').fill('750000');
    await check(`pelanggan-bon-${size}`);
    await page.getByTestId('sales.desk.customers.bon.submit').click();
    await expect(page.getByTestId('sales.desk.customers.pane.bon')).toContainText('750.000');
    // What they still owe on bon sits under their limit.
    await expect(page.getByTestId('sales.desk.customers.pane.owes')).toHaveCount(0);
    await check(`pelanggan-owner-${size}`);
    await page.getByTestId('sales.desk.customers.pane.more').click();
    await page.getByTestId('sales.desk.customers.pane.edit').click();
    await page.getByTestId('sales.desk.customers.edit.name').fill('Yakobus Mandowen Rumbiak');
    await check(`pelanggan-edit-${size}`);
    await page.getByTestId('sales.desk.customers.edit.submit').click();
    await expect(page.getByTestId('sales.desk.customers.pane')).toContainText(
      'Yakobus Mandowen Rumbiak',
    );
    // A demo reseller owes Rp 350.000 on bon; a limit set below it shows in the list and pane.
    await page.getByTestId('sales.desk.customers.search').fill('elias');
    await page.getByTestId('sales.desk.customers.table').getByRole('row').nth(1).click();
    await page.getByTestId('sales.desk.customers.pane.bon.change').click();
    await page.getByTestId('sales.desk.customers.bon.mode.own').click();
    await page.getByTestId('sales.desk.customers.bon.amount').fill('300000');
    await page.getByTestId('sales.desk.customers.bon.submit').click();
    await expect(page.getByTestId('sales.desk.customers.pane.owes')).toContainText(
      'Lewat Rp\u00a050.000 dari batas bon.',
    );
    await check(`pelanggan-over-${size}`);
    // Each bon says when it falls due, and the bill goes to them on WhatsApp.
    await expect(page.getByTestId('sales.desk.customers.pane.owed')).toContainText(/jatuh tempo/i);
    await expect(page.getByTestId('sales.desk.customers.pane.sendBill')).toBeVisible();
    // Everything they owe here, paid at once from their page.
    await page.getByTestId('sales.desk.customers.pane.pay').click();
    await expect(page.getByTestId('money.desk.receive.owed')).toContainText('350.000');
    await page.getByRole('radio', { name: 'Tunai' }).first().click();
    await check(`pelanggan-pay-${size}`);
    await page.getByTestId('money.desk.receive.submit').click();
    // The proof of it, to print or send.
    await expect(page.getByTestId('sales.desk.proof')).toContainText('350.000');
    await check(`pelanggan-proof-${size}`);
    await page.getByTestId('sales.desk.proof.done').click();
    await expect(page.getByTestId('sales.desk.customers.pane.owed')).toHaveCount(0);
    // A purchase opens its sale in Riwayat penjualan, and the sale opens its buyer again.
    await page
      .getByTestId(/^sales\.desk\.customers\.pane\.sales\.row\./)
      .first()
      .click();
    await expect(page.getByTestId('sales.desk.history.sale.facts')).toContainText('Pelanggan');
    await check(`pelanggan-sale-${size}`);
    await page.getByTestId('sales.desk.history.sale.customer').click();
    await expect(page.getByTestId('sales.desk.customers.pane')).toBeVisible();
    // Laporan beside Beranda: each store beside the period before, then money by method and age.
    await openPlace(page, 'Beranda');
    await page.getByTestId('nav.reports').click();
    await page.getByTestId('desktop.reports.table.stores').waitFor();
    await expect(page.getByTestId('desktop.reports.table.stores.download')).toBeVisible();
    await check(`reports-stores-${size}`);
    await openReport(page, 'Penjualan');
    await page.getByTestId('desktop.reports.table.categories').waitFor();
    await check(`reports-sales-${size}`);
    // The same sales by who bought, who sold and at what hour, further down.
    await page.getByTestId('desktop.reports.table.hours').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('desktop.reports.table.hours')).toContainText('08.00');
    await check(`reports-sales-hours-${size}`);
    await openReport(page, 'Servisan');
    await page.getByTestId('desktop.reports.table.repairTypes').waitFor();
    await check(`reports-repairs-${size}`);
    await openReport(page, 'Klaim garansi');
    await page.getByTestId('desktop.reports.table.returnTypes').waitFor();
    await check(`reports-returns-${size}`);
    await page.getByTestId('desktop.reports.table.returnTechnicians').scrollIntoViewIfNeeded();
    await check(`reports-returns-technicians-${size}`);
    await page.getByTestId('desktop.reports.open.returnTypes.lcd.blamed').click();
    await expect(page.getByTestId('desktop.reports.records')).toContainText('K-01290');
    await check(`reports-returns-records-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('desktop.reports.records')).toHaveCount(0);
    await openReport(page, 'Cek karyawan');
    await page.getByTestId('desktop.reports.table.staff').waitFor();
    await check(`reports-staff-${size}`);
    // A figure opens the records it counts.
    await page.getByTestId('desktop.reports.open.staff.t1.discounts').click();
    await expect(page.getByTestId('desktop.reports.records')).toContainText('K-01290');
    await check(`reports-records-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('desktop.reports.records')).toHaveCount(0);
    await page.getByTestId('desktop.reports.open.staff.s1.emptiedCarts').click();
    await expect(page.getByTestId('desktop.reports.records')).toContainText('LCD Oppo A3s');
    await check(`reports-emptied-carts-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('desktop.reports.records')).toHaveCount(0);
    // Laba rugi: each line beside the period before, the profit under them; a line opens its records.
    await openReport(page, 'Untung rugi');
    await page.getByTestId('desktop.reports.table.profit').waitFor();
    await check(`reports-profit-${size}`);
    await page.getByTestId('desktop.reports.open.profit.parts.amount').click();
    await expect(page.getByTestId('desktop.reports.records')).toContainText('LCD Samsung A10 OLED');
    await check(`reports-profit-records-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId('desktop.reports.open.profit.stock.amount').click();
    await expect(page.getByTestId('desktop.reports.records')).toContainText('Selisih harga beli');
    await check(`reports-profit-stock-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId('desktop.reports.table.costs').scrollIntoViewIfNeeded();
    await check(`reports-costs-${size}`);
    await openReport(page, 'Untung per bulan');
    await page.getByTestId('desktop.reports.table.months').waitFor();
    await check(`reports-months-${size}`);
    await openReport(page, 'Harta & utang');
    await page.getByTestId('desktop.reports.table.equity').waitFor();
    await check(`reports-balance-${size}`);
    await openReport(page, 'Uang masuk & keluar');
    await page.getByTestId('desktop.reports.table.cashflow').waitFor();
    await check(`reports-cashflow-${size}`);
    await openReport(page, 'Untuk akuntan');
    await page.getByTestId('desktop.reports.table.trial').waitFor();
    // Its jurnal and buku besar, one Excel file under the table.
    await expect(page.getByTestId('desktop.reports.journal.download')).toBeVisible();
    await check(`reports-accountant-${size}`);
    await page.getByTestId('desktop.reports.journal').scrollIntoViewIfNeeded();
    await check(`reports-journal-${size}`);
    await openReport(page, 'Stok');
    await page.getByTestId('desktop.reports.table.slowItems').waitFor();
    await check(`reports-stock-${size}`);
    // Kartu stok: one store's parts over any days picked, searched, and a figure's own records.
    const card = page.getByTestId('desktop.reports.table.stockCard');
    await expect(card).toContainText('Pilih satu toko');
    await page.getByTestId('desktop.reports.store').getByText('Toko Abepura').click();
    await expect(card).toContainText('20 dari 64');
    await page.getByTestId('desktop.reports.month').click();
    await page.getByRole('menuitem', { name: 'Pilih tanggal' }).click();
    const daysDialog = page.getByTestId('desktop.reports.days');
    await daysDialog.waitFor();
    await daysDialog.getByTestId('desktop.reports.days.from').click();
    await check(`reports-days-${size}`);
    // Last month, so both days are past on any day this runs.
    await daysDialog.getByTestId('desktop.reports.days.from.month.previous').click();
    await daysDialog.locator('[role="grid"] button').filter({ hasText: /^3$/ }).first().click();
    await daysDialog.getByTestId('desktop.reports.days.to').click();
    await daysDialog.getByTestId('desktop.reports.days.to.month.previous').click();
    await daysDialog.locator('[role="grid"] button').filter({ hasText: /^10$/ }).first().click();
    await check(`reports-days-picked-${size}`);
    await daysDialog.getByTestId('desktop.reports.days.show').click();
    await expect(daysDialog).toHaveCount(0);
    await expect(page.getByTestId('desktop.reports.range')).toContainText(/^3\u2060–\u206010\s/);
    await card.getByText('Speaker Samsung A15').scrollIntoViewIfNeeded();
    await expect(card.locator('thead')).toBeInViewport();
    await check(`reports-stock-card-${size}`);
    await card.getByTestId('desktop.reports.table.stockCard.more').click();
    await expect(card).not.toContainText('dari 64');
    await card.getByTestId('desktop.reports.table.stockCard.search').fill('lcd samsung');
    await expect(card).toContainText('LCD Samsung A55 OLED');
    await expect(card).not.toContainText('Kabel data');
    await check(`reports-stock-card-search-${size}`);
    await page.getByTestId('desktop.reports.open.stockCard.c1.wentOut').click();
    await expect(page.getByTestId('desktop.reports.records')).toContainText('Terjual');
    await check(`reports-stock-card-records-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId('desktop.reports.store').getByText('Semua toko').click();
    // The search over the parts leaves with them: the stores' total is there.
    await expect(card).toContainText('Pilih satu toko');
    await expect(card.locator('tfoot')).toContainText('Total');
    await page
      .getByTestId('desktop.reports.period')
      .getByText('Bulan ini', { exact: true })
      .click();
    await openReport(page, 'Cara bayar');
    await page.getByTestId('desktop.reports.table.suppliers').waitFor();
    // Cara bayar: each store by payment method, and where its cash went.
    await page.getByTestId('desktop.reports.table.methodStores').scrollIntoViewIfNeeded();
    await check(`reports-method-stores-${size}`);
    await page.getByTestId('desktop.reports.table.storeCash').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('desktop.reports.table.storeCash')).toContainText('Sisa di laci');
    await check(`reports-store-cash-${size}`);
    await page.getByTestId('desktop.reports.table.storeCredit').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('desktop.reports.table.storeCredit')).toContainText(
      'Belum lunas',
    );
    await check(`reports-store-credit-${size}`);
    await check(`reports-money-${size}`);
    await page.getByTestId('desktop.reports.month').click();
    await page.getByRole('menuitem', { name: 'Oktober 2026' }).click();
    await expect(page.getByTestId('desktop.reports.range')).toContainText('Oktober');
    await check(`reports-month-${size}`);
    // Tutup bulan: October, the first open month, closes as shown, and opens again with a reason.
    await openReport(page, 'Untung rugi');
    await expect(page.getByTestId('desktop.reports.monthBar')).toContainText('Belum ditutup');
    await expect(page.getByTestId('desktop.reports.table.profit')).toContainText(
      'Koreksi bulan lalu',
    );
    await check(`reports-month-open-${size}`);
    await page.getByText('Koreksi bulan lalu').scrollIntoViewIfNeeded();
    await check(`reports-month-correction-${size}`);
    await page.getByTestId('desktop.reports.monthBar.close').click();
    await page.getByTestId('desktop.reports.monthDialog').waitFor();
    await check(`reports-month-close-${size}`);
    await page.getByTestId('desktop.reports.monthDialog.submit').click();
    await expect(page.getByText('Oktober 2026 ditutup.', { exact: true })).toBeVisible();
    await check(`reports-month-closed-${size}`);
    await page.getByTestId('desktop.reports.monthBar.reopen').click();
    await expect(page.getByText('Oktober 2026 ditutup.', { exact: true })).toBeHidden();
    await page.getByTestId('desktop.reports.monthDialog.reason').fill('Nota supplier datang telat');
    await check(`reports-month-reopen-${size}`);
    await page.getByTestId('desktop.reports.monthDialog.submit').click();
    await expect(page.getByTestId('desktop.reports.monthBar')).toContainText('Belum ditutup');
    // Perkiraan uang: the card on Ringkasan opens it; the payday and Batas aman are changed in place.
    await page.getByTestId('nav.beranda').click();
    await expect(page.getByTestId('desktop.beranda.ahead')).toContainText('kurang');
    await page.getByTestId('desktop.beranda.ahead.open').click();
    await expect(page.getByTestId('desktop.ahead.steps')).toBeVisible();
    await check(`ahead-short-${size}`);
    await page.getByTestId('desktop.ahead.settings').scrollIntoViewIfNeeded();
    await check(`ahead-lower-${size}`);
    await page.getByTestId('desktop.ahead.settings.change').click();
    await expect(page.getByTestId('desktop.ahead.form')).toBeVisible();
    await check(`ahead-settings-${size}`);
    await page.getByTestId('desktop.ahead.form.save').click();
    await expect(page.getByTestId('desktop.ahead.form')).toBeHidden();
    await page.getByTestId('nav.reports').click();
    // Pajak: off until the owner turns it on, then each month's omzet and PPh final for the year.
    await openReport(page, 'Pajak');
    await page.getByTestId('desktop.reports.tax').waitFor();
    await check(`reports-tax-off-${size}`);
    await page.getByTestId('desktop.reports.tax.on').click();
    await page.getByTestId('desktop.reports.tax.form.cv').click();
    await page.getByTestId('desktop.reports.tax.finalUntil').waitFor();
    await check(`reports-tax-form-${size}`);
    await page.getByTestId('desktop.reports.tax.form.person').click();
    await page.getByTestId('desktop.reports.tax.save').click();
    await expect(page.getByTestId('desktop.reports.tax')).toContainText('Perorangan');
    await expect(page.getByRole('table').first()).toContainText('PPh final');
    await check(`reports-tax-${size}`);
    await page.getByText(/tanggal 15 bulan berikutnya/).scrollIntoViewIfNeeded();
    await check(`reports-tax-note-${size}`);
    await page.getByTestId('desktop.reports.taxYear.lastYear').click();
    // Last year's figures, not this year's still dimmed while they load.
    await expect(page.getByRole('table').first()).toContainText(
      `Desember ${String(Number(storeDayOf(NOON_DEMO).slice(0, 4)) - 1)}`,
    );
    await check(`reports-tax-last-year-${size}`);
    // The owner's toolbars carry "Unduh Excel" too: the board's, the busiest, and Barang's.
    await page.getByTestId('nav.repair').click();
    await toBoard(page);
    await check(`board-owner-${size}`);
    await page.getByTestId('nav.parts').click();
    await page.getByTestId('inventory.desk.table').waitFor();
    await check(`barang-owner-${size}`);
    // Perlu dipesan says which parts this store already asked another store for.
    await page
      .getByTestId('inventory.desk.views')
      .getByRole('tab', { name: 'Perlu dipesan' })
      .click();
    await page.locator('[data-testid^="inventory.desk.table.requested."]').first().waitFor();
    await check(`barang-low-${size}`);
    await page.getByTestId('nav.attention').click();
    await page.getByTestId('repair.desk.attention').waitFor();
    // With the demo's cash record that came in after the count it predates, and its count that
    // lowered stock.
    // Everything ranked in one list, as on the phone; each kind is a tab over the same table.
    await page.getByTestId('repair.desk.attention.all').waitFor();
    await check(`perlu-dicek-${size}`);
    await openAttentionKind(page, /Catatan kas terlambat masuk/);
    await page.getByTestId('repair.desk.attention.countChanges').waitFor();
    await check(`perlu-dicek-cash-${size}`);
    // A flagged record opens beside the table, with marking it checked as the step there.
    await page.locator('[data-testid^="repair.desk.attention.countChanges.row."]').first().click();
    await page.getByTestId('repair.desk.attention.flagged').waitFor();
    await check(`perlu-dicek-cash-open-${size}`);
    await page.getByTestId('repair.desk.attention.flagged.close').click();
    await openAttentionKind(page, /Stok berkurang saat dihitung/);
    await page.getByTestId('repair.desk.attention.loweredCounts').waitFor();
    await check(`perlu-dicek-stock-${size}`);
    // Stock opened beside the table: the count against what it should have been.
    await page.locator('[data-testid^="repair.desk.attention.loweredCounts.row."]').first().click();
    await page.getByTestId('repair.desk.attention.flagged').waitFor();
    await check(`perlu-dicek-stock-open-${size}`);
    await page.getByTestId('repair.desk.attention.flagged.close').click();
    // Masuk rusak: each part put into Rusak, with what was wrong, for the owner to check.
    await openAttentionKind(page, /Barang rusak/);
    await page.getByTestId('repair.desk.attention.intoRusaks').waitFor();
    // The chosen tab stays in sight, though its table is drawn anew.
    await expect(page.getByRole('tab', { name: /Barang rusak/ })).toBeInViewport({ ratio: 1 });
    await check(`perlu-dicek-rusak-${size}`);
    await page.locator('[data-testid^="repair.desk.attention.intoRusaks.row."]').first().click();
    await page.getByTestId('repair.desk.attention.flagged').waitFor();
    await expect(page.getByTestId('repair.desk.attention.flagged')).toContainText('Layar bergaris');
    await check(`perlu-dicek-rusak-open-${size}`);
    await page.getByTestId('repair.desk.attention.flagged.close').click();
    // A delivery the bill repriced: both prices, and its order a click away.
    await openAttentionKind(page, /Harga disesuaikan tagihan/);
    await page.getByTestId('repair.desk.attention.billRepriceds').waitFor();
    await check(`perlu-dicek-bill-repriced-${size}`);
    await page.locator('[data-testid^="repair.desk.attention.billRepriceds.row."]').first().click();
    await page.getByTestId('repair.desk.attention.flagged').waitFor();
    await expect(page.getByTestId('repair.desk.attention.flagged')).toContainText('tagihan Rp');
    await check(`perlu-dicek-bill-repriced-open-${size}`);
    await page.getByTestId('repair.desk.attention.flagged.close').click();
    // A handover whose photo the server's look found unlike intake's: both photos side by side.
    await openAttentionKind(page, /Foto serah terima berbeda/);
    await page.getByTestId('repair.desk.attention.handoverPhotos').waitFor();
    await check(`perlu-dicek-handover-photo-${size}`);
    await page
      .locator('[data-testid^="repair.desk.attention.handoverPhotos.row."]')
      .first()
      .click();
    await page.getByTestId('repair.desk.attention.flagged').waitFor();
    await expect(page.getByTestId('repair.desk.attention.flagged.compare')).toContainText(
      'Saat diserahkan',
    );
    await check(`perlu-dicek-handover-photo-open-${size}`);
    await page.getByTestId('repair.desk.attention.flagged.close').click();
    // A return made while the internet was down that reached the server after its days ran out.
    await openAttentionKind(page, /Masuk lewat batas waktu/);
    await page.getByTestId('repair.desk.attention.arrivedLates').waitFor();
    await check(`perlu-dicek-arrived-late-${size}`);
    await page.locator('[data-testid^="repair.desk.attention.arrivedLates.row."]').first().click();
    await page.getByTestId('repair.desk.attention.flagged').waitFor();
    await expect(page.getByTestId('repair.desk.attention.flagged')).toContainText(
      'Sinkron terakhir',
    );
    await check(`perlu-dicek-arrived-late-open-${size}`);
    await page.getByTestId('repair.desk.attention.flagged.close').click();
    // Kasbon paid back after it was written off: how much more than owed, and what to do.
    await openAttentionKind(page, /Lebih bayar kasbon/);
    await page.getByTestId('repair.desk.attention.kasbonOverpaids').waitFor();
    await check(`perlu-dicek-kasbon-overpaid-${size}`);
    await page
      .locator('[data-testid^="repair.desk.attention.kasbonOverpaids.row."]')
      .first()
      .click();
    await page.getByTestId('repair.desk.attention.flagged').waitFor();
    await expect(page.getByTestId('repair.desk.attention.flagged')).toContainText(
      'Kembalikan kelebihannya',
    );
    await check(`perlu-dicek-kasbon-overpaid-open-${size}`);
    await page.getByTestId('repair.desk.attention.flagged.close').click();
    // A month's pay that paid more commission than was owed: whose, which month, and the payer.
    await openAttentionKind(page, /Lebih bayar komisi/);
    await page.getByTestId('repair.desk.attention.commissionOverpaids').waitFor();
    await check(`perlu-dicek-commission-overpaid-${size}`);
    await page
      .locator('[data-testid^="repair.desk.attention.commissionOverpaids.row."]')
      .first()
      .click();
    await page.getByTestId('repair.desk.attention.flagged').waitFor();
    await expect(page.getByTestId('repair.desk.attention.flagged')).toContainText('Yosua Wonda');
    await check(`perlu-dicek-commission-overpaid-open-${size}`);
    await page.getByTestId('repair.desk.attention.flagged.close').click();
    // Pay and kasbon recorded offline over what another device changed: whose, how much and why.
    await openAttentionKind(page, /Gaji dan kasbon perlu dicek/);
    await page.getByTestId('repair.desk.attention.payOfflines').waitFor();
    await check(`perlu-dicek-pay-offline-${size}`);
    await page
      .getByTestId('repair.desk.attention.payOfflines')
      .getByText(/^Lebih/)
      .first()
      .click();
    await page.getByTestId('repair.desk.attention.flagged').waitFor();
    await expect(page.getByTestId('repair.desk.attention.flagged')).toContainText('bayar ulang');
    await check(`perlu-dicek-pay-offline-open-${size}`);
    // It is put right in Gaji, which opens on them.
    await page.getByTestId('repair.desk.attention.flagged.openPay').click();
    await page.getByTestId('pay.desk.person').waitFor();
    await check(`perlu-dicek-pay-offline-gaji-${size}`);
    await page.getByTestId('nav.attention').click();
    // Money recorded offline through an account turned off meanwhile.
    await openAttentionKind(page, /Metode atau laci kas nonaktif/);
    await page.getByTestId('repair.desk.attention.accountCloseds').waitFor();
    await check(`perlu-dicek-account-closed-${size}`);
    // A DP given back before the counter heard of a new fee.
    await openAttentionKind(page, /Belum dipotong biaya/);
    await page.getByTestId('repair.desk.attention.refundedUnheards').waitFor();
    await check(`perlu-dicek-refunded-unheard-${size}`);
    // A DP given back for a cancel the server refused.
    await openAttentionKind(page, /Uang kembali, belum selesai/);
    await page.getByTestId('repair.desk.attention.refundedForRefuseds').waitFor();
    await check(`perlu-dicek-refunded-for-refused-${size}`);
    // A month of a monthly cost waits: "Catat" opens Kas's store-cost form filled in.
    await openAttentionKind(page, /Biaya rutin belum dicatat/);
    await page.getByTestId('repair.desk.attention.recurringCosts').waitFor();
    await check(`perlu-dicek-recurring-${size}`);
    await page
      .locator('[data-testid^="repair.desk.attention.recurringCosts.row."]')
      .first()
      .click();
    await page.getByTestId('repair.desk.attention.recurringCost.open').waitFor();
    await check(`perlu-dicek-recurring-open-${size}`);
    await page.getByTestId('repair.desk.attention.recurringCost.open.record').click();
    await expect(page.getByTestId('money.desk.move.reason')).toHaveValue(/ 20\d\d$/);
    await check(`perlu-dicek-recurring-cost-${size}`);
    await page.keyboard.press('Escape');
    const leaveCost = page.getByRole('button', { name: 'Keluar', exact: true });
    if (await leaveCost.isVisible()) await leaveCost.click();
    await expect(page.getByTestId('money.desk.move')).toBeHidden();
    // Another store opened from here (a store visit): every place to read, a banner with the way
    // back, its requests answered in their dialog, and nothing of its own counter's work.
    await page.getByTestId('desktop.stores').click();
    await check(`stores-menu-${size}`);
    await page.getByRole('menuitem', { name: 'Servis Ponsel Maju Abepura Kotaraja' }).click();
    await page.getByTestId('desktop.stores.banner').waitFor();
    await page.getByTestId('repair.desk.attention').waitFor();
    await expect(page.getByTestId('repair.desk.attention.atStore')).toContainText(
      'Diselesaikan di perangkat toko',
    );
    await check(`perlu-dicek-visit-${size}`);
    await page.getByTestId('nav.repair').click();
    await toBoard(page);
    await expect(page.getByTestId('repair.desk.board.newIntake')).toHaveCount(0);
    await check(`servisan-visit-${size}`);
    // A servisan opens to read: its price and its cancel are that store's own devices'.
    await page.getByTestId('repair.desk.board').getByText('Yohanis Wenda').first().click();
    await expect(page.getByTestId('repair.desk.ticket.price')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ubah harga', exact: true })).toHaveCount(0);
    await expect(page.getByTestId('repair.desk.ticket').getByText('Batalkan')).toHaveCount(0);
    await check(`servisan-visit-ticket-${size}`);
    await page.getByTestId('nav.parts').first().click();
    await page.getByTestId('inventory.desk.parts').waitFor();
    await expect(page.getByTestId('inventory.desk.add')).toHaveCount(0);
    await check(`stok-visit-${size}`);
    await expect(page.getByTestId('nav.sell')).toHaveCount(0);
    await openPlace(page, 'Jual');
    await page.getByTestId('nav.salesHistory').click();
    await page.getByTestId('sales.desk.history.table').waitFor();
    await check(`riwayat-visit-${size}`);
    await expect(page.getByTestId('nav.settings')).toHaveCount(0);
    await page.getByTestId('nav.attention').click();
    await page.getByTestId('repair.desk.attention').waitFor();
    await page.locator('[data-testid^="repair.desk.attention.all.row."]').first().click();
    await check(`perlu-dicek-visit-answer-${size}`);
    await page.keyboard.press('Escape');
    await navButton(page, 'Kas').first().click();
    await page.getByTestId('money.desk.kas').waitFor();
    await expect(page.getByTestId('money.desk.kas.count')).toHaveCount(0);
    await check(`kas-visit-${size}`);
    // Its records stay open on a visit: a cash move is cancelled from there.
    await page.getByRole('tab', { name: 'Riwayat' }).click();
    await check(`kas-visit-history-${size}`);
    await page.getByTestId('desktop.stores.back').click();
    await expect(page.getByTestId('desktop.stores.banner')).toHaveCount(0);
    // Posisi kas: every drawer and account, as an owner reads it.
    await navButton(page, 'Kas').first().click();
    // An owner's store cost filled from its receipt photo, read by AI.
    await page.getByTestId('money.desk.kas.move').click();
    await page.getByTestId('money.desk.move.kind.expense').click();
    await page.getByTestId('money.desk.move.receipt').click();
    const camera = page.getByTestId('desktop.camera');
    await camera.getByTestId('desktop.camera.shoot').click();
    await camera.getByTestId('desktop.camera.use').click();
    await expect(camera).toBeHidden();
    await expect(page.getByTestId('money.desk.move.receiptNote')).toContainText('Terisi dari nota');
    await expect(page.getByTestId('money.desk.move.reason')).toHaveValue('Bensin motor');
    await check(`kas-receipt-read-${size}`);
    await page.getByTestId('money.desk.move.amount').fill('45000');
    await expect(page.getByTestId('money.desk.move.amountNote')).toContainText('Total di nota');
    await check(`kas-receipt-other-${size}`);
    await page.getByRole('button', { name: 'Kembali', exact: true }).click();
    await page.getByRole('button', { name: 'Keluar', exact: true }).click();
    await expect(page.getByTestId('money.desk.move')).toBeHidden();
    await page.getByTestId('money.desk.kas.tabs.positions').click();
    await page.getByTestId('money.desk.positions.drawers').waitFor();
    await check(`positions-${size}`);
    // "Isi dari pesan": a buyer's WhatsApp order read into the cart, one line changed by hand.
    await navButton(page, 'Jual').first().click();
    await openSellWay(page, 'Isi dari pesan');
    await page
      .getByTestId('sales.desk.sell.order.text')
      .fill(
        'Kak pesan ya\ntg a14 2\nsoftcase ip 13 biru 3\ncas xiaomi 33w type c 1\nkabel lightning 1m 2',
      );
    // "Baca pesan" turns on with the text: checked once its colour has settled, not mid-change.
    await expect(page.getByTestId('sales.desk.sell.order.read')).toBeEnabled();
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((motion) => motion.effect?.getTiming().iterations !== Infinity)
          .map((motion) => motion.finished),
      ),
    );
    await check(`jual-order-pasted-${size}`);
    await page.getByTestId('sales.desk.sell.order.read').click();
    const orderLines = page.getByTestId(/^sales\.desk\.sell\.order\.line\.[^.]+$/);
    await expect(orderLines).toHaveCount(4);
    // The lines to look at lead: which glass is not said, nothing found, then more than stock.
    await expect(orderLines.first()).toContainText('Barang belum pasti');
    await expect(orderLines.nth(1)).toContainText('kabel lightning');
    await expect(orderLines.nth(2)).toContainText('kurang');
    await expect(page.getByTestId('sales.desk.sell.order.note')).toHaveText(
      /^Tidak\sikut\smasuk: .*kabel\slightning/,
    );
    await expect(page.getByTestId('sales.desk.sell.order.apply')).not.toContainText('lewati');
    await check(`jual-order-read-${size}`);
    await orderLines
      .nth(2)
      .getByTestId(/\.change$/)
      .click();
    await expect(page.getByTestId(/^sales\.desk\.sell\.order\.line\..+\.pick$/)).toBeVisible();
    await check(`jual-order-pick-${size}`);
    await page
      .getByTestId(/^sales\.desk\.sell\.order\.line\..+\.pick\.item\./)
      .filter({ hasText: 'Hitam' })
      .first()
      .click();
    await expect(page.getByTestId('sales.desk.sell.order.note')).toHaveText(
      /^Tidak\sikut\smasuk: .*kabel\slightning/,
    );
    await page.getByTestId('sales.desk.sell.order.apply').click();
    await expect(page.getByTestId('sales.desk.sell.order')).toBeHidden();
    await check(`jual-order-filled-${size}`);
    await navButton(page, 'Kas').first().click();
    // Riwayat narrowed by method: the drawers first, then each account.
    await page.getByTestId('money.desk.kas.tabs.history').click();
    await page.getByTestId('money.desk.history.filter.method').click();
    await expect(page.getByRole('checkbox', { name: /QRIS BCA/ })).toBeVisible();
    await check(`history-method-${size}`);
    await page.keyboard.press('Escape');
    // An owner's cost may be paid from a bank account instead of the drawer.
    await page.getByTestId('money.desk.kas.tabs.today').click();
    await page.getByTestId('money.desk.kas.move').click();
    await page.getByTestId('money.desk.move.kind.expense').click();
    await expect(page.getByTestId('money.desk.move.through')).toBeVisible();
    await page.getByTestId('money.desk.move.through').getByText('Transfer BRI').click();
    await check(`move-bank-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('money.desk.move')).toHaveCount(0);
    // A bank deposit names its bank, and every deposit waits in Cocokkan mutasi.
    await page.getByTestId('money.desk.kas.move').click();
    await page.getByTestId('money.desk.move.kind.deposit').click();
    await page.getByTestId('money.desk.move.reason').fill('Setor hasil minggu ini');
    await page.getByTestId('money.desk.move.amount').fill('1000000');
    await check(`move-deposit-${size}`);
    await page.getByTestId('money.desk.move').getByRole('button', { name: 'Kembali' }).click();
    // Kembali on a filled form asks before throwing it away.
    await page.getByRole('button', { name: 'Keluar', exact: true }).click();
    await expect(page.getByTestId('money.desk.move')).toHaveCount(0);
    await page.getByTestId('money.desk.kas.tabs.checks').click();
    await expect(page.getByTestId('money.desk.checks')).toContainText('Setor ke bank');
    await check(`checks-deposit-${size}`);
    await page.getByTestId('money.desk.kas.tabs.today').click();
    // A count counted again: the owner sees its first figure beside the difference and in settling.
    const differences = page.getByTestId('money.desk.kas.differences');
    await expect(differences).toContainText('Hitungan pertama Rp\u00a0170.000');
    await differences.scrollIntoViewIfNeeded();
    await check(`kas-first-count-${size}`);
    await page.getByTestId('money.desk.kas.settle').click();
    await expect(page.getByTestId('money.desk.settle.firstCounted')).toContainText('170.000');
    await check(`settle-first-count-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('money.desk.settle.firstCounted')).toHaveCount(0);
    // The owner's price list is a sheet to type or paste into.
    await openPlace(page, 'Servisan');
    await navButton(page, 'Daftar harga').first().click();
    await expect(page.getByTestId('repair.desk.prices.grid')).toBeVisible();
    await check(`prices-sheet-${size}`);
    // "Isi dari foto": the shop's own list read from a photo lands as new rows to check.
    await page.getByTestId('repair.desk.prices.more').click();
    await page.getByRole('menuitem', { name: 'Isi dari foto' }).click();
    const listCamera = page.getByTestId('desktop.camera');
    await listCamera.getByTestId('desktop.camera.shoot').click();
    await listCamera.getByTestId('desktop.camera.use').click();
    await expect(listCamera).toBeHidden();
    await expect(page.getByTestId('repair.desk.prices.read.added')).toContainText(
      '6 harga ditambahkan',
    );
    await expect(page.getByTestId('repair.desk.prices.grid')).toContainText('Samsung Galaxy A55');
    // The read rows follow the list directly; the sheet's empty last line stays last.
    await expect(page.getByTestId('repair.desk.prices.grid.cell.29.models')).toContainText(
      'Samsung Galaxy A55',
    );
    // The pointer rests off the sheet, so no row shows its hover controls.
    await page.mouse.move(0, 0);
    await check(`prices-read-${size}`);
    await page.getByTestId('repair.desk.prices.discard').click();
    await page.getByTestId('repair.desk.prices.discardConfirm.confirm').click();
    await expect(page.getByTestId('repair.desk.prices.read.added')).toHaveCount(0);
    await expect(page.getByTestId('repair.desk.prices.discardConfirm')).toBeHidden();
    for (const [place, row] of [
      ['Belanja', 'purchasing.desk.table'],
      ['Kiriman', 'inventory.desk.transfers.table'],
    ] as const) {
      await openPlace(page, 'Barang');
      await navButton(page, place).first().click();
      await page.getByTestId(row).getByRole('row').nth(1).click();
      await check(`${place.toLowerCase()}-${size}`);
    }

    // Terima barang from a two-page nota: the page beside every line read off it.
    await openPlace(page, 'Barang');
    await navButton(page, 'Belanja').first().click();
    // A part not on the list yet is added from the order itself, under the search.
    await page.keyboard.press('F2');
    await page.getByTestId('purchasing.desk.form.part.search').fill('Flexible volume Oppo A78');
    await expect(page.getByTestId('purchasing.desk.form.part.addNew')).toContainText(
      'Tambah barang baru',
    );
    await check(`order-add-new-${size}`);
    await page.getByTestId('purchasing.desk.form.part.search').fill('');

    // Goods bought on the spot: the nota's photo fills the order, then Terima barang opens on it.
    await page.getByTestId('purchasing.desk.form.fromNota').click();
    // The camera opens at once; the demo's hands back a page.
    const notaLines = page.locator(
      '[data-testid^="purchasing.desk.notaOrder.line."][data-testid$=".name"]',
    );
    await expect(notaLines).toHaveCount(4);
    // The line that is no part of Barang yet leads, to pick or leave out.
    await expect(notaLines.first()).toHaveText('kabel data type c 1m');
    await expect(page.getByTestId('purchasing.desk.notaOrder.skipped')).toContainText(
      '1 baris nota tidak ikut dipesan.',
    );
    await expect(page.getByTestId('purchasing.desk.notaOrder.supplier')).toContainText(
      'Sumber Jaya Sparepart',
    );
    await check(`nota-order-lines-${size}`);
    await page
      .locator('[data-testid^="purchasing.desk.notaOrder.line."][data-testid$=".change"]')
      .first()
      .click();
    const notaPick = page.locator('[data-testid$=".pick.search"]');
    await notaPick.fill('charger');
    await expect(page.locator('[data-testid*=".pick.item."]').first()).toBeVisible();
    await check(`nota-order-pick-${size}`);
    await page.locator('[data-testid*=".pick.item."]').first().click();
    await expect(notaLines.first()).not.toHaveText('kabel data type c 1m');
    await page.getByTestId('purchasing.desk.notaOrder.apply').click();
    await expect(page.getByTestId('purchasing.desk.form.notaKept')).toContainText(
      'Foto nota: 1 halaman',
    );
    await expect(page.getByTestId('purchasing.desk.form.saveDraft')).toHaveCount(0);
    await check(`nota-order-form-${size}`);
    await page.getByRole('button', { name: 'Pesan dan terima barang', exact: true }).click();
    // The same page, read once, with the line matched by hand already its part.
    await expect(page.getByTestId('purchasing.desk.receive.nota.filter')).toContainText(
      'Semua (4)',
    );
    await check(`nota-order-receive-${size}`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Keluar', exact: true }).click();
    await expect(page.getByTestId('purchasing.desk.receive')).toHaveCount(0);
    // Its bill comes with the number and date printed on the page, and says so.
    await page.getByTestId('purchasing.desk.order.bills.new').click();
    await expect(page.getByTestId('purchasing.desk.billForm')).toContainText(
      'Dari foto nota. Cek lagi.',
    );
    await check(`nota-order-bill-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('purchasing.desk.billForm')).toHaveCount(0);
    await page
      .getByTestId('purchasing.desk.table')
      .getByRole('row')
      .filter({ hasText: 'Mitra Ponsel' })
      .filter({ hasText: 'Dipesan' })
      .first()
      .click();
    await page.getByTestId('purchasing.desk.order.receive').click();
    await page.getByTestId('purchasing.desk.receive.nota.take').click();
    const filter = page.getByTestId('purchasing.desk.receive.nota.filter');
    // The page's 12 lines, and the 11 ordered parts not on a page yet.
    await expect(filter).toContainText('Semua (23)');
    await page.getByTestId('purchasing.desk.receive.nota.add').click();
    await expect(filter).toContainText('Semua (24)');
    await expect(filter).toContainText('Perlu dicek (3)');
    await expect(page.getByTestId('purchasing.desk.receive.nota.totals')).toContainText(
      'Sesuai jumlah baris',
    );
    await check(`receive-nota-${size}`);
    // The lines to look at, alone: the first is shown banded on its page, with why it is marked.
    await filter.getByText(/^Perlu dicek/).click();
    await expect(page.getByTestId('purchasing.desk.receive.nota.photo.mark')).toBeVisible();
    await expect(page.getByTestId('purchasing.desk.receive.nota.row.2')).toContainText(
      'Kurang jelas di foto',
    );
    await check(`receive-nota-check-${size}`);
    // The supplier's own code matched no part: the person picks the part it is.
    await page.getByTestId('purchasing.desk.receive.nota.row.2.part').click();
    await page
      .getByTestId('purchasing.desk.receive.nota.row.2.part.popover')
      .locator('input')
      .fill('baterai apple');
    await check(`receive-nota-pick-${size}`);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('purchasing.desk.receive.nota.row.2.qty')).toBeVisible();
    // The part is no longer missing; the line keeps its mark until its reading is said right.
    await expect(filter).toContainText('Perlu dicek (2)');
    await page.getByTestId('purchasing.desk.receive.nota.row.2.confirm').click();
    // Settled, it leaves the list and the next line to look at is shown.
    await expect(filter).toContainText('Perlu dicek (1)');
    await expect(page.getByTestId('purchasing.desk.receive.nota.row.23')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // The part picker gives focus back to its button once its closing fade ends, on a slow PC
    // after the line was already settled: that keeps the next line shown.
    await page
      .getByTestId('purchasing.desk.receive.nota.row.2.part')
      .evaluate((button) => (button as HTMLElement).focus());
    await expect(page.getByTestId('purchasing.desk.receive.nota.row.23')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await check(`receive-nota-picked-${size}`);
    await page.keyboard.press('Escape');
    // Leaving the filled form asks first.
    await page.getByRole('button', { name: 'Keluar', exact: true }).click();
    await expect(page.getByTestId('purchasing.desk.receive')).toHaveCount(0);

    // The owner's supplier bills: the Tagihan list, and one bill open beside it.
    await openPlace(page, 'Barang');
    await navButton(page, 'Belanja').first().click();
    await page.getByTestId('purchasing.desk.views.bills').click();
    await expect(page.getByTestId('purchasing.desk.bills')).toBeVisible();
    await check(`bills-${size}`);
    await page
      .getByTestId('purchasing.desk.bills')
      .getByText(/SJ-\u2060?0912/)
      .first()
      .click();
    await expect(page.getByTestId('purchasing.desk.bill.check')).toBeVisible();
    await pointerAway(page);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await check(`bill-${size}`);
    // An overdue bill, partly paid, and the dialog that pays the rest.
    await page.getByTestId('purchasing.desk.billFilter.overdue').click();
    await page
      .getByTestId('purchasing.desk.bills')
      .getByText(/INV\/\u2060?MP\/\u2060?2611(?!-)/)
      .first()
      .click();
    await expect(page.getByTestId('purchasing.desk.bill.payments')).toBeVisible();
    // The click lands on the row's nota line, which ends in "…" where the fonts run wide: its
    // tooltip would sit over the row in the shot. The pointer leaves the table first.
    await pointerAway(page);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await check(`bill-paid-part-${size}`);
    // Its end: the payments and who recorded it.
    await page.getByTestId('purchasing.desk.bill.payments').scrollIntoViewIfNeeded();
    await check(`bill-paid-part-end-${size}`);
    await page.getByTestId('purchasing.desk.bill.pay').click();
    await expect(page.getByTestId('purchasing.desk.pay')).toBeVisible();
    await page.getByTestId('purchasing.desk.pay').getByText('Transfer BRI').click();
    await check(`pay-${size}`);
    // Back to the drawer it opened with, so the dialog closes without asking to discard.
    await page.getByTestId('purchasing.desk.pay').getByText('Laci kas').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('purchasing.desk.pay')).toHaveCount(0);
    // One entered twice and voided, with why.
    await page.getByTestId('purchasing.desk.billFilter.all').click();
    await page
      .getByTestId('purchasing.desk.bills')
      .getByText(/INV\/\u2060?MP\/\u2060?2611-/)
      .first()
      .click();
    await expect(page.getByTestId('purchasing.desk.bill')).toContainText('Nota dicatat dua kali');
    await expect(page.getByTestId('purchasing.desk.bill')).not.toContainText('belum datang');
    await pointerAway(page);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await check(`bill-void-${size}`);

    // A new bill: seven suppliers, so a field opens a search that finds one, typos and all.
    await page.getByTestId('purchasing.desk.newBill').click();
    await expect(page.getByTestId('purchasing.desk.billForm.supplier.open')).toBeVisible();
    await check(`bill-form-${size}`);
    await page.getByTestId('purchasing.desk.billForm.supplier.open').click();
    await check(`bill-form-suppliers-${size}`);
    await page.getByTestId('purchasing.desk.billForm.supplier.search').fill('toko abdi');
    await page.getByRole('option', { name: /Toko Abadi/ }).click();
    await check(`bill-form-search-${size}`);
    // The end of the form: the ongkir and the nota's discount side by side, the total under them.
    await page.getByTestId('purchasing.desk.billForm.discount').fill('5000');
    await page.getByTestId('purchasing.desk.billForm.total').scrollIntoViewIfNeeded();
    await check(`bill-form-totals-${size}`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Keluar', exact: true }).click();
    await expect(page.getByTestId('purchasing.desk.billForm')).toHaveCount(0);

    // The owner's Gaji in Tim: the people, a technician's pay open beside them, and paying him.
    await openPlace(page, 'Tim');
    await navButton(page, 'Gaji').first().click();
    await expect(page.getByTestId('pay.desk.table')).toBeVisible();
    await check(`gaji-${size}`);
    await page.getByTestId('pay.desk.giveKasbon').click();
    await expect(page.getByTestId('pay.desk.kasbon')).toBeVisible();
    await check(`gaji-kasbon-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pay.desk.kasbon')).toHaveCount(0);
    await page.getByTestId('pay.desk.table').getByText('Budi Santoso').first().click();
    await expect(page.getByTestId('pay.desk.person.servisan')).toBeVisible();
    await expect(page.getByTestId('pay.desk.person.kasbon.balance')).toContainText('Lebih bayar');
    await check(`gaji-person-${size}`);
    await page.getByTestId('pay.desk.person.more').click();
    await expect(page.getByRole('menuitem').first()).toBeVisible();
    await check(`gaji-more-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId('pay.desk.person.pay').click();
    await expect(page.getByTestId('pay.desk.payout')).toBeVisible();
    await check(`gaji-payout-${size}`);
    await page.getByTestId('pay.desk.payout.submit').click();
    await expect(page.getByTestId('pay.desk.payout')).toHaveCount(0);
    await expect(page.getByTestId('pay.desk.person.paidOn')).toBeVisible();
    await check(`gaji-paid-${size}`);
    await page.getByTestId('pay.desk.person.setTerms').click();
    await expect(page.getByTestId('pay.desk.terms')).toBeVisible();
    await check(`gaji-terms-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pay.desk.terms')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByTestId('pay.desk.more').click();
    await page.getByRole('menuitem', { name: 'Atur komisi toko' }).click();
    await expect(page.getByTestId('pay.desk.storeCommission')).toBeVisible();
    await check(`gaji-store-commission-${size}`);
    // Commission on sales: its own switch.
    await page.getByTestId('pay.desk.storeCommission.salesOn').click();
    await page.getByTestId('pay.desk.storeCommission.salesPercent').fill('5');
    await check(`gaji-store-commission-sales-${size}`);
    await page.getByTestId('pay.desk.storeCommission.submit').click();
    await expect(page.getByTestId('pay.desk.storeCommission')).toHaveCount(0);
    await page.getByTestId('pay.desk.table').getByText('Siti Rahayu').first().click();
    // BPJS: the main owner turns it on for the business, then Siti's month holds her share back.
    await page.getByTestId('pay.desk.more').click();
    await page.getByRole('menuitem', { name: 'Atur BPJS dan PPh 21' }).click();
    await expect(page.getByTestId('pay.desk.bpjs')).toBeVisible();
    await page.getByTestId('pay.desk.bpjs.on').click();
    await page.getByTestId('pay.desk.bpjs.taxOn').click();
    await check(`gaji-bpjs-${size}`);
    await page.getByTestId('pay.desk.bpjs.submit').click();
    await expect(page.getByTestId('pay.desk.bpjs')).toHaveCount(0);
    await expect(page.getByTestId('pay.desk.person.bpjs')).toBeVisible();
    await page.getByTestId('pay.desk.person.bpjs').scrollIntoViewIfNeeded();
    await check(`gaji-person-bpjs-${size}`);
    await page.getByTestId('pay.desk.person.setTerms').click();
    await expect(page.getByTestId('pay.desk.terms.bpjs')).toBeVisible();
    await check(`gaji-terms-bpjs-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pay.desk.terms')).toHaveCount(0);
    // PPh 21 in December: the year is settled, so Maria (Rp 6.500.000, no status set: TK/0) owes
    // nothing under her PTKP, and her year for the A1 slip shows once she is paid.
    await page.getByTestId('pay.desk.table').getByText('Maria Kogoya').first().click();
    await page.getByTestId('pay.desk.person.pay').click();
    await expect(page.getByTestId('pay.desk.payout')).toBeVisible();
    await check(`gaji-payout-tax-${size}`);
    // A month's salary is more than the drawer holds: the dialog points to the bank or the owner's
    // own money, and the bank pays it.
    await expect(page.getByTestId('pay.desk.payout')).toContainText(
      'Uang di laci kas tidak cukup. Pilih sumber lain.',
    );
    await expect(page.getByTestId('pay.desk.payout.accounts')).toContainText(
      'Uang pribadi pemilik',
    );
    await page.getByTestId('pay.desk.payout.accounts').getByText('Transfer BRI').click();
    await page.getByTestId('pay.desk.payout.submit').click();
    await expect(page.getByTestId('pay.desk.payout')).toHaveCount(0);
    await page.getByTestId('pay.desk.person.taxYear').scrollIntoViewIfNeeded();
    await check(`gaji-tax-year-${size}`);
    await page.getByTestId('pay.desk.person.setTerms').click();
    await page.getByTestId('pay.desk.terms.ptkp').scrollIntoViewIfNeeded();
    await check(`gaji-terms-ptkp-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pay.desk.terms')).toHaveCount(0);
    // Someone who left: marked beside their name in the table and the open pane, terms not set.
    await expect(page.getByTestId('pay.desk.table.former.u-yohan')).toBeVisible();
    await page.getByTestId('pay.desk.table').getByText('Yohan Tabuni').first().click();
    await expect(page.getByTestId('pay.desk.person.former')).toBeVisible();
    await expect(page.getByTestId('pay.desk.person.setTerms')).toHaveCount(0);
    // A leaver's kasbon is settled from the Kasbon section's title.
    await expect(page.getByTestId('pay.desk.person.kasbon.repay')).toBeVisible();
    await check(`gaji-former-${size}`);

    // An owner reads their own pay in Gaji itself, so the person menu has no "Gaji saya".
    await page.getByTestId('desktop.person').click();
    await expect(page.getByRole('menuitem').first()).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Gaji saya' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Absensi in Tim: who came late this month, each day's clocks, one day opened, the setting.
    await openPlace(page, 'Tim');
    await navButton(page, 'Absensi').first().click();
    await expect(page.getByTestId('pay.attendance.desk.table')).toBeVisible();
    await expect(page.getByTestId('pay.attendance.desk.late')).toBeVisible();
    await check(`attendance-${size}`);
    // The flagged clocks still to check: opened, looked at, and marked checked, so the list empties.
    await page
      .getByTestId('pay.attendance.desk.filter')
      .getByText(/Belum dicek/)
      .click();
    await expect(
      page
        .getByTestId('pay.attendance.desk.table')
        .getByText(/jauh dari toko/)
        .first(),
    ).toBeVisible();
    await check(`attendance-notes-${size}`);
    await page
      .getByTestId('pay.attendance.desk.table')
      .getByText(/jauh dari toko/)
      .first()
      .click();
    await expect(page.getByTestId('pay.attendance.desk.day')).toBeVisible();
    await expect(page.getByTestId('pay.attendance.desk.day.check')).toBeVisible();
    await check(`attendance-day-${size}`);
    await page.getByTestId('pay.attendance.desk.day.check').click();
    await expect(page.getByTestId('pay.attendance.desk.day')).toHaveCount(0);
    await expect(page.getByTestId('toast')).toContainText('sudah dicek');
    // The far clock left the list; the demo's other flag (a clock stamped long before it arrived)
    // still waits.
    await expect(
      page.getByTestId('pay.attendance.desk.table').getByText(/jauh dari toko/),
    ).toHaveCount(0);
    await expect(page.getByTestId('pay.attendance.desk.table')).toContainText('perlu dicek');
    await check(`attendance-checked-${size}`);
    // Its day says why, as Perlu dicek does.
    await page
      .getByTestId('pay.attendance.desk.table')
      .getByText(/perlu dicek/)
      .first()
      .click();
    await expect(page.getByTestId('pay.attendance.desk.day')).toContainText(
      'Jam di HP berbeda dengan waktu diterima',
    );
    await check(`attendance-time-day-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pay.attendance.desk.day')).toHaveCount(0);
    await page.getByTestId('pay.attendance.desk.filter').getByText('Semua').click();
    await page.getByTestId('pay.attendance.desk.more').click();
    await page.getByRole('menuitem', { name: 'Aturan absen' }).click();
    await expect(page.getByTestId('pay.attendance.desk.setting')).toBeVisible();
    await expect(page.getByTestId('pay.attendance.desk.setting.grace')).toHaveValue('10');
    await expect(page.getByTestId('pay.attendance.desk.setting.map')).toBeVisible();
    await check(`attendance-setting-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pay.attendance.desk.setting')).toHaveCount(0);
    // Away days: Maria's missing day opened and given leave from it; then the form from the header.
    await page
      .getByTestId('pay.attendance.desk.filter')
      .getByText(/Tidak masuk/)
      .click();
    await page.keyboard.press('Escape');
    const table = page.getByTestId('pay.attendance.desk.table');
    await expect(table.getByText('Sakit · Demam, ada surat dokter').first()).toBeVisible();
    await check(`attendance-away-${size}`);
    // Maria's own row: which other days read "Tidak masuk" depends on today's date.
    await table
      .getByRole('row')
      .filter({ hasText: 'Maria' })
      .getByText('Tidak masuk', { exact: true })
      .first()
      .click();
    await expect(page.getByTestId('pay.attendance.desk.day.recordLeave')).toBeVisible();
    await check(`attendance-missing-day-${size}`);
    await page.getByTestId('pay.attendance.desk.day.recordLeave').click();
    await expect(page.getByTestId('pay.attendance.desk.leaveForm')).toBeVisible();
    await page.getByTestId('pay.attendance.desk.leaveForm.kind').getByText('Izin').click();
    await check(`attendance-leave-form-${size}`);
    await page.getByTestId('pay.attendance.desk.leaveForm.submit').click();
    await expect(page.getByTestId('toast')).toContainText('Izin Maria');
    await expect(page.getByTestId('pay.attendance.desk.tally.u-maria')).toContainText(
      'Izin 1 hari',
    );
    await page.getByTestId('pay.attendance.desk.leave').click();
    await expect(page.getByTestId('pay.attendance.desk.leaveForm.people')).toBeVisible();
    await check(`attendance-leave-new-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pay.attendance.desk.leaveForm')).toHaveCount(0);

    // Absen from the person menu: today at the store, and the button that clocks in.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Absen' }).click();
    await expect(page.getByTestId('pay.desk.clock.today')).toBeVisible();
    await check(`clock-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pay.desk.clock')).toHaveCount(0);

    // The owner's repair types, each part repair with its grades and each grade's warranty.
    await navButton(page, 'Pengaturan').first().click();
    await page.getByRole('button', { name: 'Jenis servisan', exact: true }).first().click();
    await expect(page.getByTestId('repair.desk.options.repairTypes.rows')).toBeVisible();
    await check(`repair-types-${size}`);
    await page.getByRole('button', { name: 'Kualitas sparepart', exact: true }).first().click();
    await expect(page.getByTestId('repair.desk.options.grades.rows')).toBeVisible();
    await check(`grades-${size}`);
    // When work is late, customers are reminded, and a phone counts as not collected.
    await page.getByRole('button', { name: 'Batas waktu', exact: true }).first().click();
    await expect(page.getByTestId('repair.desk.uncollected.lateDays')).toBeVisible();
    await check(`time-limits-${size}`);
    // The owners' equipment, loans and bank balances sit in Kas under Posisi kas, not in Settings:
    // a loan's detail and a new piece of equipment.
    await expect(
      page.getByRole('button', { name: 'Peralatan dan pinjaman', exact: true }),
    ).toHaveCount(0);
    await page.getByTestId('nav.kas').click();
    await page.getByTestId('money.desk.kas.tabs.positions').click();
    await page.getByTestId('money.desk.books.equipment').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('money.desk.books.equipment')).toBeVisible();
    await check(`books-${size}`);
    await page.getByTestId('money.desk.books.loans').getByText('KUR BRI').first().click();
    await expect(page.getByTestId('money.desk.bookDetail.payments')).toBeVisible();
    await check(`books-loan-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId('money.desk.books.equipment.add').click();
    await expect(page.getByTestId('money.desk.bookForm')).toBeVisible();
    await check(`books-form-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId('nav.settings').click();
    // The store's monthly costs, and the form that lists one.
    await page.getByTestId('desktop.settings.nav.moneyRecurring').click();
    await page.getByTestId('money.desk.recurring.row.rc-1').waitFor();
    await check(`recurring-costs-${size}`);
    await page.getByTestId('money.desk.recurring.row.rc-1').click();
    await expect(page.getByTestId('money.desk.recurringForm')).toBeVisible();
    await check(`recurring-cost-form-${size}`);
    await page.keyboard.press('Escape');
    // One paid once a year names the month it is next paid in.
    await page.getByTestId('money.desk.recurring.row.rc-4').click();
    await page.getByTestId('money.desk.recurringForm.nextMonth').scrollIntoViewIfNeeded();
    await check(`recurring-cost-yearly-${size}`);
    await page.keyboard.press('Escape');
    // This PC: the slip printer, then the receipt printer and its roll.
    await page.getByTestId('desktop.settings.nav.computer').click();
    await page.getByTestId('sales.desk.receiptPrinter').scrollIntoViewIfNeeded();
    await check(`receipt-printer-${size}`);

    // The main owner's stores, and a pure Gudang added beside them.
    await page.getByRole('button', { name: 'Toko & Gudang', exact: true }).first().click();
    await expect(page.getByTestId('desktop.settings.stores.list')).toBeVisible();
    await check(`stores-${size}`);
    await page.getByTestId('desktop.settings.stores.add').click();
    await page.getByTestId('desktop.stores.edit.name').fill('Gudang Surabaya');
    await page.getByText('Stok saja, tanpa penjualan dan Kas', { exact: true }).click();
    await check(`store-add-${size}`);
    await page.getByTestId('desktop.stores.edit.save').click();
    await expect(page.getByTestId('desktop.settings.stores.list')).toContainText('Gudang Surabaya');
    // Closing a store: what is left there first, then one with nothing left, then opened again.
    const stores = page.getByTestId('desktop.settings.stores.list');
    await stores.getByText('Toko Jayapura Abepura', { exact: true }).click();
    await page.getByTestId('desktop.stores.edit.close').click();
    await expect(page.getByTestId('desktop.stores.close.steps')).toBeVisible();
    await check(`store-close-left-${size}`);
    await page
      .getByTestId('desktop.stores.close')
      .getByRole('button', { name: 'Kembali', exact: true })
      .click();
    await page.keyboard.press('Escape');
    await stores.getByText('Toko Manokwari', { exact: true }).click();
    await check(`store-edit-${size}`);
    await page.getByTestId('desktop.stores.edit.close').click();
    await expect(page.getByTestId('desktop.stores.close.confirm')).toBeVisible();
    await check(`store-close-${size}`);
    await page.getByTestId('desktop.stores.close.confirm').click();
    await expect(stores).toContainText('Ditutup');
    await check(`store-closed-${size}`);
    await stores.getByText('Toko Manokwari', { exact: true }).click();
    await check(`store-reopen-${size}`);
    await page.getByTestId('desktop.stores.reopen').click();
    await expect(stores).not.toContainText('Ditutup');

    // Kunci layar otomatis: a click saves the time, and says so.
    await page.getByRole('button', { name: 'Kunci layar otomatis', exact: true }).first().click();
    await page.getByRole('radio', { name: '15 menit' }).click();
    await expect(page.getByText('Layar terkunci setelah 15 menit tidak digunakan.')).toBeVisible();
    await check(`idle-lock-${size}`);

    // Kategori harga: one row per category; a row opens its own edit, saved at once.
    await page.getByRole('button', { name: 'Kategori harga', exact: true }).first().click();
    await expect(page.getByTestId('sales.desk.categories.rows')).toContainText('Tidak boleh bon');
    await check(`price-categories-${size}`);
    await page
      .getByTestId('sales.desk.categories.rows')
      .getByText('Reseller', { exact: true })
      .click();
    await expect(page.getByTestId('sales.desk.categories.edit.remove')).toBeVisible();
    // With a bon limit, how many days a bon may stay unpaid.
    await expect(page.getByTestId('sales.desk.categories.edit.days')).toBeVisible();
    await check(`price-category-edit-${size}`);
    await page
      .getByTestId('sales.desk.categories.edit')
      .getByRole('button', { name: 'Kembali', exact: true })
      .click();
    // Potongan dari harga Umum: a percent per item category, one filling them all.
    await page.getByTestId('sales.desk.categories.rules.c-reseller').click();
    await page.getByTestId('sales.desk.rules.all').fill('15');
    await expect(page.getByTestId('sales.desk.rules.submit')).toBeDisabled();
    await page.getByTestId('sales.desk.rules.apply').click();
    await expect(page.getByTestId('sales.desk.rules')).toContainText('di bawah modal');
    await check(`price-rules-${size}`);
    await page.getByTestId('sales.desk.rules.submit').click();
    await expect(page.getByText('Potongan harga Reseller disimpan.').first()).toBeVisible();
    await check(`price-rules-saved-${size}`);
    // Garansi: each item category's days, saved together.
    await page.getByRole('button', { name: 'Garansi', exact: true }).first().click();
    await page.getByTestId('sales.desk.warranties.days.cat-case').fill('14');
    await check(`warranties-${size}`);
    await page.getByTestId('sales.desk.warranties.save').click();
    await expect(page.getByText('Garansi disimpan.').first()).toBeVisible();
    // Pembulatan tunai: the step this store rounds a sale paid all in cash to.
    await page.getByRole('button', { name: 'Pembulatan tunai', exact: true }).first().click();
    await expect(page.getByTestId('sales.desk.rounding.save')).toBeDisabled();
    await page.getByTestId('sales.desk.rounding.step.500').click();
    await check(`cash-rounding-${size}`);
    await page.getByTestId('sales.desk.rounding.save').click();
    await expect(page.getByText('Pembulatan tunai disimpan.').first()).toBeVisible();

    // Beranda holds the charts kept before; Tanya AI opens from it, with a way back.
    await openPlace(page, 'Beranda');
    await navButton(page, 'Ringkasan').first().click();
    await expect(page.getByTestId('desktop.beranda.chart')).toHaveCount(2);
    await page.getByTestId('desktop.beranda.ask').click();
    // Tanya AI: a conversation. An example asks at once, answered beside the figures it came from,
    // with earlier conversations listed beside it.
    await expect(page.getByTestId('desktop.assistant')).toBeVisible();
    await expect(page.getByTestId('desktop.assistant.conversation')).toHaveCount(3);
    // It speaks first: what needs a look now, each a tap from its question.
    await expect(page.getByTestId('desktop.assistant.point')).toHaveCount(3);
    await expect(
      page.getByTestId('desktop.assistant.proposals').getByTestId('desktop.assistant.share'),
    ).toHaveCount(1);
    await expect(
      page.getByTestId('desktop.assistant.learned').getByTestId('desktop.assistant.remembered'),
    ).toHaveCount(1);
    await check(`assistant-empty-${size}`);
    await page.getByTestId('desktop.assistant.historySearch').fill('sparepart');
    await expect(page.getByTestId('desktop.assistant.conversation')).toHaveCount(1);
    await page.getByTestId('desktop.assistant.example').last().scrollIntoViewIfNeeded();
    await check(`assistant-empty-end-${size}`);
    await page.getByTestId('desktop.assistant.historySearch').fill('');
    await expect(page.getByTestId('desktop.assistant.conversation')).toHaveCount(3);
    const lastTurn = () => page.getByTestId('desktop.assistant.turn').last();
    await page.getByTestId('desktop.assistant.example').first().click();
    await expect(lastTurn().getByTestId('desktop.assistant.answer')).toContainText(
      'Rp\u00A05.185.000',
    );
    // The chart stands where the answer names it; the other figure waits behind its name.
    await expect(lastTurn().getByTestId('desktop.assistant.figure')).toHaveCount(1);
    await lastTurn().getByTestId('desktop.assistant.otherSources').click();
    await expect(lastTurn().getByTestId('desktop.assistant.figure')).toHaveCount(2);
    await expect(page.getByTestId('desktop.assistant.followUp')).toHaveCount(3);
    // The conversation is kept, at the top of the history.
    await expect(page.getByTestId('desktop.assistant.conversation')).toHaveCount(4);
    await check(`assistant-${size}`);
    // A month's costs by category, and the parts used most, each one figure with its rows, asked
    // on in the same conversation.
    for (const [question, name, said] of [
      ['Berapa pembayaran masuk bulan ini?', 'month', '27 November'],
      ['Biaya toko bulan ini untuk apa saja?', 'costs', 'listrik'],
      // Stock on hand of one part, the card saying what it was narrowed to.
      ['Berapa stok LCD iPhone 11 di tiap toko?', 'stock', '14 LCD iPhone 11'],
      ['Sparepart apa yang paling banyak terpakai bulan ini?', 'parts', 'Baterai Samsung A55'],
    ] as const) {
      const field = page.getByTestId('desktop.assistant.composer.field');
      await field.locator('textarea').or(field).first().fill(question);
      await page.getByTestId('desktop.assistant.composer.send').click();
      await expect(lastTurn().getByTestId('desktop.assistant.answer')).toContainText(said);
      await expect(lastTurn().getByTestId('desktop.assistant.figure')).toHaveCount(1);
      await check(`assistant-${name}-${size}`);
      if (name === 'month') {
        // Hovering the chart reads the day under the mouse, with a crosshair and a readout.
        const plot = lastTurn().getByTestId('desktop.assistant.days-plot');
        await plot.scrollIntoViewIfNeeded();
        const box = await plot.boundingBox();
        if (box === null) throw new Error('the month chart is not drawn');
        await page.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2);
        await expect(lastTurn().getByTestId('desktop.assistant.days-tip')).toContainText(
          'November 2026',
        );
        await check(`assistant-month-hover-${size}`);
        await pointerAway(page);
        // The days' own rows open under the chart.
        await lastTurn().getByTestId('desktop.assistant.dayRows').click();
        await expect(lastTurn().getByText('27 Nov', { exact: true }).last()).toBeVisible();
        await check(`assistant-month-rows-${size}`);
      }
    }
    await expect(page.getByTestId('desktop.assistant.turn')).toHaveCount(5);
    // Thumbs up on the last answer, thanked once.
    await lastTurn().getByTestId('desktop.assistant.helpful').click();
    await expect(lastTurn()).toContainText('Terima kasih.');
    // The last answer's figure kept on Beranda, which holds it beside the ones kept before.
    await lastTurn().getByTestId('desktop.assistant.save').first().click();
    await expect(page.getByTestId('desktop.assistant.saved')).toContainText('Tersimpan di Beranda');
    await check(`assistant-saved-${size}`);
    // Records are listed in the answer, the first few of them until all are asked for; a report
    // reads the same way, and what the answer does not name waits under it.
    await page.getByTestId('desktop.assistant.new').click();
    const listAsk = page.getByTestId('desktop.assistant.composer.field');
    for (const [question, name, rows] of [
      ['Servisan mana yang terlambat?', 'records', 7],
      ['Bagaimana usaha saya bulan ini?', 'report', 3],
    ] as const) {
      await listAsk.locator('textarea').or(listAsk).first().fill(question);
      await page.getByTestId('desktop.assistant.composer.send').click();
      await expect(lastTurn().getByTestId('desktop.assistant.list')).toBeVisible();
      await check(`assistant-${name}-${size}`);
      const more = lastTurn().getByTestId('desktop.assistant.listMore');
      if (name === 'records') await more.click();
      else await lastTurn().getByTestId('desktop.assistant.otherSources').click();
      await expect(
        lastTurn().getByTestId('desktop.assistant.list').first().locator('li'),
      ).toHaveCount(rows);
      await check(`assistant-${name}-open-${size}`);
    }
    // A servisan this PC holds opens from the answer; Tanya AI then goes on where it was left.
    await page.getByTestId('desktop.assistant.listOpen').first().click();
    await expect(page.getByTestId('repair.desk.ticket.customer')).toContainText('Yohanis Wenda');
    await openPlace(page, 'Beranda');
    await page.getByTestId('nav.beranda').click();
    await page.getByTestId('desktop.beranda.ask').click();
    await expect(page.getByTestId('desktop.assistant.turn')).toHaveCount(2);
    await expect(lastTurn().getByTestId('desktop.assistant.answer')).toContainText('naik 12%');
    // Pay, attendance, goods on their way and changes are listed the same way.
    for (const [question, name, lists] of [
      ['Gaji karyawan bulan ini?', 'pay', 1],
      ['Siapa yang terlambat absen?', 'attendance', 2],
      ['Kiriman mana yang belum sampai?', 'goods', 3],
      ['Siapa yang mengubah harga LCD?', 'changes', 2],
      ['Siapa yang belum dibalas di WhatsApp?', 'whatsapp', 2],
      ['Apa kata chat soal LCD?', 'chat', 2],
    ] as const) {
      await listAsk.locator('textarea').or(listAsk).first().fill(question);
      await page.getByTestId('desktop.assistant.composer.send').click();
      await expect(lastTurn().getByTestId('desktop.assistant.list')).toHaveCount(lists);
      await lastTurn().getByTestId('desktop.assistant.list').last().scrollIntoViewIfNeeded();
      await check(`assistant-${name}-${size}`);
    }
    // A message opens in Chat at its place: one another two people wrote, in Semua percakapan.
    await lastTurn()
      .getByTestId('desktop.assistant.listOpen')
      .filter({ hasText: 'Masih 2.' })
      .click();
    await expect(page.getByTestId('desktop.chat.all.room')).toContainText('310 ribu');
    await check(`assistant-chat-all-${size}`);
    await page.getByTestId('desktop.chat.all.back').click();
    await lastTurn()
      .getByTestId('desktop.assistant.listOpen')
      .filter({ hasText: 'Masih dua.' })
      .click();
    await expect(page.getByTestId('desktop.chat')).toContainText('Masih dua.');
    await check(`assistant-chat-own-${size}`);
    await page.getByTestId('desktop.chat.back').click();
    // A reminder is switched on under its answer, told as news, and switched off in its list.
    await page.getByTestId('desktop.assistant.new').click();
    await expect(page.getByTestId('desktop.assistant.news')).toContainText('Pengembalian dana');
    await check(`assistant-reminder-news-${size}`);
    await page.getByTestId('desktop.assistant.newsItem').click();
    await expect(page.getByTestId('desktop.assistant.reminded')).toContainText('Pengingat');
    await check(`assistant-reminder-told-${size}`);
    await page.getByTestId('desktop.assistant.new').click();
    await listAsk
      .locator('textarea')
      .or(listAsk)
      .first()
      .fill('Setiap Senin pagi, kirim pembayaran masuk minggu lalu');
    await page.getByTestId('desktop.assistant.composer.send').click();
    await expect(page.getByTestId('desktop.assistant.reminderCard.primary')).toBeVisible();
    await page.waitForTimeout(400);
    await check(`assistant-reminder-card-${size}`);
    await page.getByTestId('desktop.assistant.reminderCard.primary').click();
    await expect(page.getByTestId('desktop.assistant.reminderCard.outcome')).toContainText('Aktif');
    await check(`assistant-reminder-on-${size}`);
    await page.getByTestId('desktop.assistant.reminderCard.open').click();
    await expect(page.getByTestId('desktop.assistant.reminder')).toHaveCount(4);
    await check(`assistant-reminders-${size}`);
    await page.getByTestId('desktop.assistant.reminderSwitch').first().click();
    for (let left = 3; left >= 0; left -= 1) {
      await page.getByTestId('desktop.assistant.reminderDelete').first().click();
      if (left === 3) await check(`assistant-reminder-delete-${size}`);
      await page
        .getByTestId('desktop.assistant.confirmReminder')
        .getByRole('button', { name: 'Hapus' })
        .click();
      await expect(page.getByTestId('desktop.assistant.reminder')).toHaveCount(left);
    }
    await expect(page.getByTestId('desktop.assistant.remindersEmpty')).toBeVisible();
    await check(`assistant-reminders-empty-${size}`);
    // A nota pasted from another program goes with the question, and opens whole from it.
    await page.getByTestId('desktop.assistant.new').click();
    const pasteNota = (): Promise<void> =>
      listAsk
        .locator('textarea')
        .or(listAsk)
        .first()
        .evaluate(async (element) => {
          const canvas = document.createElement('canvas');
          canvas.width = 600;
          canvas.height = 800;
          const paper = canvas.getContext('2d');
          if (paper === null) throw new Error('no canvas to draw the nota on');
          paper.fillStyle = '#f7f4ec';
          paper.fillRect(0, 0, 600, 800);
          paper.fillStyle = '#2f3136';
          paper.font = 'bold 30px monospace';
          paper.fillText('Sumber Jaya Sparepart', 90, 120);
          paper.font = '24px monospace';
          paper.fillText('5  LCD Samsung A14    950.000', 60, 260);
          paper.fillText('3  Baterai Vivo Y12   300.000', 60, 310);
          paper.font = 'bold 28px monospace';
          paper.fillText('TOTAL     1.250.000', 60, 400);
          const png = await new Promise<Blob | null>((done) => canvas.toBlob(done));
          if (png === null) throw new Error('the nota was not drawn');
          const clipboardData = new DataTransfer();
          clipboardData.items.add(new File([png], 'nota.png', { type: 'image/png' }));
          element.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
          );
        });
    const staged = page.getByTestId('desktop.assistant.staged').locator('img');
    await pasteNota();
    await expect(staged).toHaveCount(1);
    await pasteNota();
    await expect(staged).toHaveCount(2);
    await check(`assistant-photo-staged-${size}`);
    await pasteNota();
    await expect(staged).toHaveCount(3);
    await check(`assistant-photo-most-${size}`);
    await page.getByTestId('desktop.assistant.staged.open').nth(1).click();
    await expect(page.getByRole('dialog')).toContainText('2 dari 3');
    await page.keyboard.press('Escape');
    await page.getByTestId('desktop.assistant.staged.remove').last().click();
    await page.getByTestId('desktop.assistant.staged.remove').last().click();
    await expect(staged).toHaveCount(1);
    await page.getByTestId('desktop.assistant.composer.send').click();
    await expect(lastTurn().getByTestId('desktop.assistant.answer')).toBeVisible();
    await expect(page.getByTestId('desktop.assistant.staged')).toHaveCount(0);
    await check(`assistant-photo-answer-${size}`);
    await lastTurn().getByTestId('desktop.assistant.askedPhoto').click();
    await expect(page.getByRole('dialog').locator('img')).toBeVisible();
    // The shared viewer draws over a see-through backdrop, which the layout rules cannot measure.
    await page.waitForTimeout(250);
    await shoot(page, { path: path.join(ARTIFACTS, `assistant-photo-open-${size}.png`) });
    await page.keyboard.press('Escape');
    // A price list dropped on the page goes with the question; one that needs a password says so.
    await page.getByTestId('desktop.assistant.new').click();
    const dropFile = (name: string, only?: 'dragover'): Promise<void> =>
      listAsk.evaluate(
        (element, { name, only }) => {
          const dataTransfer = new DataTransfer();
          const bytes = new Uint8Array(84_000);
          bytes.set(name.endsWith('.pdf') ? [0x25, 0x50, 0x44, 0x46] : [0x50, 0x4b]);
          dataTransfer.items.add(new File([bytes], name));
          for (const type of only === undefined ? ['dragover', 'drop'] : [only]) {
            element.dispatchEvent(
              new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }),
            );
          }
        },
        { name, only },
      );
    await dropFile('Daftar harga LCD Desember.xlsx', 'dragover');
    await expect(page.getByTestId('desktop.assistant.drop')).toBeVisible();
    await shoot(page, { path: path.join(ARTIFACTS, `assistant-file-drop-${size}.png`) });
    await dropFile('Daftar harga LCD Desember.xlsx');
    await expect(page.getByTestId('desktop.assistant.stagedFiles')).toBeVisible();
    await check(`assistant-file-staged-${size}`);
    await page.getByTestId('desktop.assistant.photo.add').click();
    await check(`assistant-file-sources-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId('desktop.assistant.composer.send').click();
    await expect(lastTurn().getByTestId('desktop.assistant.answer')).toBeVisible();
    // The menu just closed gives the focus back only where nothing else has taken it, so the
    // button's name tag does not come back over the answer.
    await page.mouse.move(700, 300);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await check(`assistant-file-answer-${size}`);
    await expect(lastTurn()).toContainText('jika barangnya sama');
    await lastTurn().getByText('jika barangnya sama').scrollIntoViewIfNeeded();
    await check(`assistant-file-doubt-${size}`);
    for (const name of ['Daftar harga.xlsx', 'Nota November.pdf', 'Mutasi rekening toko pusat.csv'])
      await dropFile(name);
    await check(`assistant-file-most-${size}`);
    await dropFile('Daftar harga lagi.xlsx', 'dragover');
    await shoot(page, { path: path.join(ARTIFACTS, `assistant-file-drop-full-${size}.png`) });
    await dropFile('Daftar harga lagi.xlsx');
    while ((await page.getByTestId('desktop.assistant.stagedFile.remove').count()) > 0)
      await page.getByTestId('desktop.assistant.stagedFile.remove').first().click();
    await dropFile('Daftar harga terkunci.xlsx');
    await page.getByTestId('desktop.assistant.composer.send').click();
    await expect(lastTurn()).toContainText('kata sandi');
    await check(`assistant-file-locked-${size}`);
    // What it is told to remember shows under the answer and in its list, and is forgotten there.
    await page.getByTestId('desktop.assistant.new').click();
    await listAsk
      .locator('textarea')
      .or(listAsk)
      .first()
      .fill('Ingat, toko pusat berarti Toko Sorong Kota');
    await page.getByTestId('desktop.assistant.composer.send').click();
    await expect(lastTurn().getByTestId('desktop.assistant.remembered')).toContainText(
      'Toko pusat berarti Toko Sorong Kota.',
    );
    await check(`assistant-remembered-${size}`);
    await page.getByTestId('desktop.assistant.memoriesOpen').click();
    await expect(page.getByTestId('desktop.assistant.memory')).toHaveCount(5);
    await check(`assistant-memories-${size}`);
    await page.getByTestId('desktop.assistant.forget').first().click();
    await expect(page.getByTestId('desktop.assistant.confirmForget')).toBeVisible();
    await check(`assistant-memory-forget-${size}`);
    await page
      .getByTestId('desktop.assistant.confirmForget')
      .getByRole('button', { name: 'Kembali' })
      .click();
    // A note for everyone waits for the owner's yes, and learning can be switched off.
    await page.getByTestId('desktop.assistant.share').click();
    await expect(page.getByTestId('desktop.assistant.share')).toHaveCount(0);
    await page.getByTestId('desktop.assistant.learns').click();
    await check(`assistant-memories-agreed-${size}`);
    for (let left = 4; left >= 0; left -= 1) {
      await page.getByTestId('desktop.assistant.forget').first().click();
      await page
        .getByTestId('desktop.assistant.confirmForget')
        .getByRole('button', { name: 'Lupakan' })
        .click();
      await expect(page.getByTestId('desktop.assistant.memory')).toHaveCount(left);
    }
    await expect(page.getByTestId('desktop.assistant.memoriesEmpty')).toBeVisible();
    await check(`assistant-memories-empty-${size}`);
    await page.getByTestId('desktop.assistant.conversation').first().click();
    await expect(lastTurn()).toContainText('Baik, saya ingat');
    await expect(lastTurn().getByTestId('desktop.assistant.remembered')).toHaveCount(0);
    // A question that could be read several ways is asked back, its choices to tap.
    await page.getByTestId('desktop.assistant.new').click();
    await expect(page.getByTestId('desktop.assistant.examples')).toBeVisible();
    const field = page.getByTestId('desktop.assistant.composer.field');
    await field.locator('textarea').or(field).first().fill('Servisan?');
    await page.getByTestId('desktop.assistant.composer.send').click();
    await expect(lastTurn().getByTestId('desktop.assistant.answer')).toContainText('Servisan mana');
    await expect(page.getByTestId('desktop.assistant.choice')).toHaveCount(3);
    await check(`assistant-clarify-${size}`);
    // A question stopped before its answer never gets one.
    await page.getByTestId('desktop.assistant.choice').first().click();
    // Stop listens a second after sending, once a click on it cannot be the end of a double click.
    await expect(async () => {
      await page.getByTestId('desktop.assistant.composer.stop').click({ timeout: 200 });
      await expect(lastTurn().getByTestId('desktop.assistant.stopped')).toBeVisible({
        timeout: 100,
      });
    }).toPass({ intervals: [50], timeout: 5_000 });
    await page.waitForTimeout(800);
    await expect(lastTurn().getByTestId('desktop.assistant.answer')).toHaveCount(0);
    // A question asked out loud: listening, then its words land in the field to check, not asked.
    await page.getByTestId('desktop.assistant.composer.speak').click();
    await expect(page.getByTestId('desktop.assistant.voice')).toHaveAttribute(
      'data-state',
      'recording',
    );
    await page.waitForTimeout(1_300);
    await check(`assistant-voice-${size}`);
    await page.getByTestId('desktop.assistant.voiceDone').click();
    await expect(page.getByTestId('desktop.assistant.voice')).toHaveAttribute(
      'data-state',
      'writing',
    );
    await check(`assistant-voice-writing-${size}`);
    await expect(field.locator('textarea').or(field).first()).toHaveValue(
      'Berapa servisan masuk minggu ini?',
    );
    await check(`assistant-voice-written-${size}`);
    await field.locator('textarea').or(field).first().fill('');
    // A tap is not a question.
    await page.getByTestId('desktop.assistant.composer.speak').click();
    await page.getByTestId('desktop.assistant.voiceDone').click();
    await expect(page.getByText('Rekaman terlalu pendek.')).toBeVisible();
    await check(`assistant-voice-short-${size}`);
    // Today's summary opens as a conversation, what needs a look first.
    await page.getByRole('button', { name: 'Tutup' }).last().click();
    await page.getByTestId('desktop.assistant.summaryOpen').click();
    await expect(page.getByTestId('desktop.assistant.summary')).toContainText('Pengembalian dana');
    await page
      .getByTestId('desktop.assistant.summary')
      .evaluate((card) => card.scrollIntoView({ block: 'start' }));
    await expect(page.getByTestId('desktop.assistant.summaryLook')).toHaveCount(4);
    // The weekly check first: each finding opens the records it was found in.
    const week = page.getByTestId('desktop.assistant.week');
    await expect(week.getByTestId('desktop.assistant.finding')).toHaveCount(5);
    await week.getByTestId('desktop.assistant.findingRecords').first().click();
    await expect(week.getByTestId('desktop.assistant.list')).toHaveCount(2);
    await check(`assistant-week-records-${size}`);
    await week.getByTestId('desktop.assistant.findingRecords').first().click();
    // The five most important stand in view; the others open with a press, and close again.
    const more = week.getByTestId('desktop.assistant.weekMore');
    await expect(more).toHaveText('Lihat 3 lainnya');
    await more.evaluate((button) => button.scrollIntoView({ block: 'center' }));
    await check(`assistant-week-more-${size}`);
    await more.click();
    await expect(week.getByTestId('desktop.assistant.finding')).toHaveCount(8);
    await more.evaluate((button) => button.scrollIntoView({ block: 'center' }));
    await check(`assistant-week-all-${size}`);
    await more.click();
    await expect(week.getByTestId('desktop.assistant.finding')).toHaveCount(5);
    const findings = page.getByTestId('desktop.assistant.findings');
    await expect(findings.getByTestId('desktop.assistant.finding')).toHaveCount(2);
    await findings.getByTestId('desktop.assistant.findingUseful').first().click();
    await expect(findings.getByTestId('desktop.assistant.findingUseful').first()).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await check(`assistant-summary-${size}`);
    await page
      .getByTestId('desktop.assistant.findings')
      .evaluate((part) => part.scrollIntoView({ block: 'start' }));
    await check(`assistant-findings-${size}`);
    // An earlier conversation opens with its questions and answers, to ask on in.
    await page.getByTestId('desktop.assistant.conversation').last().click();
    await expect(page.getByTestId('desktop.assistant.turn')).toHaveCount(2);
    await expect(lastTurn().getByTestId('desktop.assistant.answer')).toContainText(
      'Baterai Samsung A55',
    );
    await check(`assistant-history-${size}`);
    // Deleting one asks first.
    await page.getByTestId('desktop.assistant.conversation').last().hover();
    await page.getByTestId('desktop.assistant.delete').last().click();
    await expect(page.getByTestId('desktop.assistant.confirmDelete')).toBeVisible();
    await check(`assistant-delete-${size}`);
    await page.getByRole('button', { name: 'Hapus', exact: true }).last().click();
    await expect(page.getByTestId('desktop.assistant.examples')).toBeVisible();
    // A store cost asked for is drafted, and changed, photographed and saved on its card.
    await field.locator('textarea').or(field).first().fill('Catat biaya token listrik 350 ribu');
    await page.getByTestId('desktop.assistant.composer.send').click();
    await expect(page.getByTestId('desktop.assistant.draft')).toContainText('Rp\u00a0350.000');
    await check(`assistant-draft-${size}`);
    await page.getByTestId('money.desk.draft.edit').click();
    const amount = page.getByTestId('money.desk.draft.amount');
    await expect(amount.locator('input').or(amount).first()).toHaveValue('350.000');
    await check(`assistant-draft-edit-${size}`);
    // The one button is the next step: the receipt's photo, then saving.
    await page.getByTestId('money.desk.draft.primary').click();
    await page.getByTestId('desktop.camera.shoot').click();
    await page.getByTestId('desktop.camera.use').click();
    await expect(page.getByTestId('money.desk.draft.receipt').locator('img')).toBeVisible();
    await check(`assistant-draft-photo-${size}`);
    await page.getByTestId('money.desk.draft.primary').click();
    await expect(page.getByTestId('money.desk.draft.outcome')).toContainText('Tersimpan');
    await check(`assistant-draft-saved-${size}`);
    // Corrected after it was saved: the new amount waits until the first is cancelled in Kas.
    await field.locator('textarea').or(field).first().fill('Jadi 400 ribu');
    await page.getByTestId('desktop.assistant.composer.send').click();
    await expect(page.getByTestId('desktop.assistant.draft')).toHaveCount(2);
    await expect(page.getByTestId('desktop.assistant.draft').last()).toContainText('sudah di Kas');
    await check(`assistant-draft-earlier-${size}`);
    await openPlace(page, 'Beranda');
    await page.getByTestId('nav.beranda').click();
    // A supplier order asked for is drafted, and changed and placed on its card.
    // Tanya AI opens on a fresh conversation.
    await page.getByTestId('desktop.beranda.ask').click();
    const orderField = page.getByTestId('desktop.assistant.composer.field');
    await orderField
      .locator('textarea')
      .or(orderField)
      .first()
      .fill('Pesan 5 LCD A14, 2 LCD iPhone 11 dan 3 baterai Vivo Y12 ke Sumber Jaya');
    await page.getByTestId('desktop.assistant.composer.send').click();
    await expect(page.getByTestId('desktop.assistant.draft')).toContainText('tidak ikut dipesan');
    await check(`assistant-draft-order-${size}`);
    await page.getByTestId('purchasing.desk.draft.edit').click();
    await check(`assistant-draft-order-edit-${size}`);
    await page.getByTestId('purchasing.desk.draft.primary').click();
    await expect(page.getByTestId('purchasing.desk.draft.outcome')).toContainText('Tercatat');
    await check(`assistant-draft-order-saved-${size}`);
    // The order it became says Tanya AI drafted it.
    await page.getByTestId('purchasing.desk.draft.open').click();
    await expect(page.getByText('Diisi Tanya AI').first()).toBeVisible();
    await check(`assistant-draft-order-placed-${size}`);
    await page.keyboard.press('Escape');
    const leave = page.getByRole('button', { name: 'Keluar', exact: true });
    if (await leave.last().isVisible()) await leave.last().click();
    await openPlace(page, 'Beranda');
    await page.getByTestId('nav.beranda').click();
    // A message to a customer is written, and opens in WhatsApp on their number to send there.
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as { opened?: string[] }).opened = opened;
      shell.openExternal = (url: string) => {
        opened.push(url);
        return Promise.resolve();
      };
    });
    // Opened again, Tanya AI goes on in that conversation, and its card says what was done with it.
    await page.getByTestId('desktop.beranda.ask').click();
    await expect(page.getByTestId('purchasing.desk.draft.outcome')).toContainText('Tercatat');
    const messageField = page.getByTestId('desktop.assistant.composer.field');
    await messageField
      .locator('textarea')
      .or(messageField)
      .first()
      .fill('Kabari pelanggan servisan 12, LCD masih dikirim supplier');
    await page.getByTestId('desktop.assistant.composer.send').click();
    await expect(page.getByTestId('desktop.assistant.draft').last()).toContainText('Yohanis Wenda');
    await check(`assistant-draft-message-${size}`);
    await page.getByTestId('repair.desk.messageDraft.primary').click();
    await expect
      .poll(() => app.evaluate(() => (globalThis as { opened?: string[] }).opened ?? []))
      .toEqual([expect.stringMatching(/^https:\/\/wa\.me\/6281244556677\?text=Halo%20Yohanis/)]);
    // New prices stand beside the old ones, and are saved in the chat.
    const askNow = async (question: string): Promise<void> => {
      await messageField.locator('textarea').or(messageField).first().fill(question);
      await page.getByTestId('desktop.assistant.composer.send').click();
    };
    await askNow('Naikkan harga semua ganti layar 10%');
    await page.getByTestId('repair.desk.aiPrices.all').click();
    await expect(page.getByTestId('repair.desk.aiPrices')).toContainText('Galaxy A14');
    await check(`assistant-draft-prices-${size}`);
    await page.getByTestId('repair.desk.aiPrices.primary').scrollIntoViewIfNeeded();
    await check(`assistant-draft-prices-end-${size}`);
    await askNow('Harga reseller kabel data Vivan naik 5 ribu');
    await page.getByTestId('sales.desk.aiPrices.primary').click();
    await expect(page.getByTestId('sales.desk.aiPrices.outcome')).toContainText('Harga disimpan');
    await check(`assistant-draft-prices-saved-${size}`, ['stranded-action']);
    // Goods for another store are checked and sent in the chat.
    await askNow('Kirim 2 LCD A14, 2 LCD A57 dan 1 baterai Vivo Y12 ke Manokwari');
    await expect(page.getByTestId('inventory.desk.aiTransfer')).toContainText('Ke Toko Manokwari');
    await check(`assistant-draft-transfer-${size}`);
    await page.getByTestId('inventory.desk.aiTransfer.edit').click();
    await check(`assistant-draft-transfer-edit-${size}`);
    await page.getByTestId('inventory.desk.aiTransfer.line.item-1.remove').click();
    await page.getByTestId('inventory.desk.aiTransfer.primary').click();
    await expect(page.getByTestId('inventory.desk.aiTransfer.outcome')).toContainText(
      'Sudah dikirim',
    );
    await check(`assistant-draft-transfer-sent-${size}`);
    // A task for a colleague is checked and sent to their chat.
    await askNow('Suruh Ani hitung stok LCD besok');
    await expect(page.getByTestId('desktop.assistant.task')).toContainText('Paling lambat besok');
    await check(`assistant-draft-task-${size}`);
    await page.getByTestId('desktop.assistant.task.edit').click();
    await check(`assistant-draft-task-edit-${size}`);
    await page.getByTestId('desktop.assistant.task.primary').click();
    await expect(page.getByTestId('desktop.assistant.task.outcome')).toContainText('dikirim');
    await check(`assistant-draft-task-sent-${size}`);
    // How something is done: the way, the steps, and a button that opens the screen.
    await askNow('Bagaimana cara retur barang ke supplier?');
    await expect(page.getByTestId('desktop.assistant.open.supplierReturns')).toContainText(
      'Buka Retur',
    );
    await check(`assistant-app-help-${size}`);
    await page.getByTestId('desktop.assistant.open.supplierReturns').click();
    await expect(page.getByTestId('desktop.assistant.composer.send')).toHaveCount(0);
    await check(`assistant-app-help-opened-${size}`);
    await page.getByTestId('desktop.assistant.backTo').click();
    await expect(page.getByTestId('desktop.assistant.open.supplierReturns')).toBeVisible();
    // A new servisan told in a sentence is finished on the usual form.
    await messageField
      .locator('textarea')
      .or(messageField)
      .first()
      .fill(
        'Servisan baru: Yohana Rumbiak 0812 3456 7890, Samsung A14 hitam, layar retak, sentuhan tidak merespons, ganti layar original 450rb, DP 100rb',
      );
    await page.getByTestId('desktop.assistant.composer.send').click();
    await expect(page.getByTestId('desktop.assistant.draft').last()).toContainText('Yohana');
    await check(`assistant-draft-intake-${size}`);
    await page.getByTestId('repair.desk.newServisan.primary').click();
    // An intake left unsaved earlier in this walk is replaced only once the person agrees.
    const replace = page.getByRole('button', { name: 'Hapus dan mulai', exact: true });
    const told = page.locator('input[value="Yohana Rumbiak"]').first();
    await expect(replace.or(told).first()).toBeVisible();
    if (await replace.isVisible()) {
      await check(`assistant-draft-intake-replace-${size}`);
      await replace.click();
    }
    await expect(told).toBeVisible();
    await check(`assistant-draft-intake-form-${size}`);
    await openPlace(page, 'Beranda');
    await page.getByTestId('nav.beranda').click();
    // Today's cards lead, each said against the same weekday last week.
    await expect(page.getByTestId('desktop.beranda.card.payments')).toContainText('Senin');
    await check(`beranda-today-${size}`);
    await page.getByTestId('desktop.beranda.card.payments.total').getByRole('button').click();
    await expect(page.getByTestId('desktop.beranda.records')).toContainText('3 catatan');
    await check(`beranda-records-${size}`);
    await page
      .getByTestId('desktop.beranda.records')
      .getByRole('button', { name: 'Tutup' })
      .click();
    // The month day by day with last month in grey, then one store's cards.
    await page.getByTestId('desktop.beranda.period').getByText('Bulan ini').click();
    await expect(page.getByTestId('desktop.beranda.card.payments')).toContainText('bulan');
    await check(`beranda-month-${size}`);
    // Laba rugi: each store's month, beside the whole of last month.
    await page.getByTestId('desktop.beranda.card.profit').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('desktop.beranda.card.profit')).toContainText('Rugi Rp');
    // Every store shown: the parts are named, with the store to choose to price them.
    await expect(page.getByTestId('desktop.beranda.unpriced')).toContainText(
      'Pilih Toko Sorong Kota',
    );
    await check(`beranda-profit-${size}`);
    await page.getByTestId('desktop.beranda.store').getByText('Toko Sorong Kota').click();
    await expect(page.getByTestId('desktop.beranda.card.cash')).not.toContainText('Abepura');
    await check(`beranda-store-${size}`);
    // One store's month line by line.
    await page.getByTestId('desktop.beranda.card.profit').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('desktop.beranda.card.profit')).toContainText('Modal sparepart');
    await check(`beranda-profit-store-${size}`);
    await expect(page.getByTestId('desktop.beranda.chart')).toHaveCount(3);
    await page.getByTestId('desktop.beranda.chart').first().scrollIntoViewIfNeeded();
    await check(`beranda-${size}`);
    await page.getByTestId('desktop.beranda.chartMore').last().click();
    await page.getByTestId('desktop.beranda.remove').click();
    await expect(page.getByTestId('desktop.beranda.removeConfirm')).toBeVisible();
    await check(`beranda-remove-${size}`);
    await page.getByRole('button', { name: 'Hapus', exact: true }).last().click();
    await expect(page.getByTestId('desktop.beranda.chart')).toHaveCount(2);
    // A card of this PC's own store opens the list it counts: the late servisan on the board.
    await expect(page.getByTestId('desktop.beranda.card.open.open')).toHaveText('Buka Servisan');
    await page.getByTestId('desktop.beranda.card.open.open').click();
    await expect(page.getByTestId('repair.desk.board')).toBeVisible();
    await check(`beranda-opened-${size}`);
    // Laba rugi waits on a buy price: its card opens that part in Stok, where the price is filled in.
    await openPlace(page, 'Beranda');
    await navButton(page, 'Ringkasan').first().click();
    await page.getByTestId('desktop.beranda.store').getByText('Toko Sorong Kota').click();
    // Every part without a buy price is named under the warning, each opening on its own.
    await expect(page.getByTestId('desktop.beranda.unpriced.part')).toHaveText([
      'LCD iPhone 11',
      'Konektor cas Type-C',
    ]);
    await page.getByTestId('desktop.beranda.unpriced').scrollIntoViewIfNeeded();
    await check(`beranda-price-${size}`);
    await page.getByTestId('desktop.beranda.unpriced.part').first().click();
    // The demo's figures name parts this PC's demo stock does not hold, so the pane says so.
    await expect(page.getByTestId('inventory.desk.part.missing')).toBeVisible();
    // Another store's Kas card opens that store's Kas as a visit; its other lists stay closed.
    await openPlace(page, 'Beranda');
    await navButton(page, 'Ringkasan').first().click();
    await page.getByTestId('desktop.beranda.store').getByText('Toko Abepura').click();
    await expect(page.getByTestId('desktop.beranda.card.open.open')).toHaveCount(0);
    await expect(page.getByTestId('desktop.beranda.card.cash.open')).toHaveText(
      'Buka Kas Toko Abepura',
    );
    await page.getByTestId('desktop.beranda.card.cash.open').click();
    // A money card lands on where the money sits.
    await expect(page.getByRole('tab', { name: 'Uang saat ini' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.getByTestId('desktop.stores.banner').waitFor();
    await page.getByTestId('money.desk.kas').waitFor();
    await expect(page.getByTestId('desktop.stores.banner')).toContainText('Toko Abepura');
    await check(`beranda-visit-kas-${size}`);
    await page.getByTestId('desktop.stores.back').click();
    await expect(page.getByTestId('desktop.stores.banner')).toHaveCount(0);
    // The latest evening summary on Beranda opens in Tanya AI.
    await openPlace(page, 'Beranda');
    await navButton(page, 'Ringkasan').first().click();
    await expect(page.getByTestId('desktop.beranda.summaryLook')).toHaveCount(3);
    await expect(page.getByTestId('desktop.beranda.summaryWeek')).toHaveCount(1);
    await page.getByTestId('desktop.beranda.summary').scrollIntoViewIfNeeded();
    await check(`beranda-summary-${size}`);
    await page.getByTestId('desktop.beranda.summaryOpen').click();
    await expect(page.getByTestId('desktop.assistant.summary')).toContainText('Pengembalian dana');
    await check(`beranda-summary-opened-${size}`);

    // The owner's stock opname: the open one's count sheet, then its review.
    await openPlace(page, 'Barang');
    await navButton(page, 'Stok opname').first().click();
    await expect(page.getByTestId('inventory.desk.opname.work.sheet')).toBeVisible();
    await check(`opname-sheet-${size}`);
    // Typing in the printed sheet from a photo of it: the page beside every row read.
    await page.getByTestId('inventory.desk.opname.work.paper').click();
    await page
      .getByRole('menuitem', { name: /^Lembar / })
      .first()
      .click();
    await page.getByTestId('inventory.desk.opname.work.scan').click();
    await expect(page.getByTestId('inventory.desk.scan.review.row.10')).toBeVisible();
    // The row read unclearly, picked: banded on its page, with why it is marked.
    await page
      .getByTestId('inventory.desk.scan.review.row.5')
      .getByText(/^(Baterai|LCD) /)
      .click();
    await check(`opname-scan-${size}`);
    await page.getByTestId('inventory.desk.scan.review.row.5.confirm').click();
    await page.getByTestId('inventory.desk.scan.submit').click();
    await expect(page.getByTestId('inventory.desk.scan')).toBeHidden();
    await page.getByTestId('inventory.desk.opname.work.tabs.review').click();
    await page.getByTestId('inventory.desk.opname.work.review.filter.all').click();
    await expect(page.getByTestId('inventory.desk.opname.work.review.table')).toBeVisible();
    await check(`opname-review-${size}`);
    // The filled sheet it was typed in from waits behind "Lainnya".
    await expect(page.getByTestId('toast')).toHaveCount(0, { timeout: 15_000 });
    await page.getByTestId('inventory.desk.opname.work.more').click();
    await page.getByRole('menuitem', { name: 'Lihat foto lembar hitung' }).click();
    await expect(page.getByTestId('photoViewer')).toContainText('Difoto');
    await check(`opname-sheet-photo-${size}`);
    await page.keyboard.press('Escape');
    // Cancelling it waits behind "Lainnya", away from the next step, and asks first.
    await page.getByTestId('inventory.desk.opname.work.more').click();
    await expect(page.getByRole('menuitem', { name: 'Batalkan opname' })).toBeVisible();
    await check(`opname-more-${size}`);
    await page.getByRole('menuitem', { name: 'Batalkan opname' }).click();
    await expect(page.getByTestId('inventory.desk.opname.reject')).toBeVisible();
    await check(`opname-reject-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId('inventory.desk.opname.history.open').click();
    await expect(page.getByTestId('inventory.desk.opname.history')).toBeVisible();
    await check(`opname-history-${size}`);

    // A part with a damaged piece in Rusak, and the owner setting another aside.
    await openPlace(page, 'Barang');
    await navButton(page, 'Stok').first().click();
    await openFoundItem(page, 'A14 KW', /A14 KW/);
    await expect(page.getByTestId('inventory.desk.part.rusak')).toBeVisible();
    await check(`part-rusak-${size}`);
    await page.getByTestId('inventory.desk.part.more').click();
    await page.getByTestId('inventory.desk.part.toRusak').click();
    await expect(page.getByTestId('inventory.desk.toRusak')).toBeVisible();
    await check(`to-rusak-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('inventory.desk.toRusak')).toHaveCount(0);
    // On a narrow window the part covers the list, so it is closed before another view.
    await page.getByTestId('inventory.desk.part.close').click();

    // A part used fast is to order: what to order, how long it lasts, and the owner's number.
    await page.getByTestId('inventory.desk.search').fill('');
    await page.getByTestId('inventory.desk.views').getByText('Perlu dipesan').click();
    await expect(page.locator('[data-testid^="inventory.desk.table.fact."]').first()).toContainText(
      /Pesan\W+\d+/u,
    );
    await page
      .getByTestId('inventory.desk.parts')
      .getByRole('row', { name: /iPhone 11/ })
      .first()
      .click();
    await expect(page.getByTestId('inventory.desk.part.low')).toBeVisible();
    await expect(page.getByTestId('inventory.desk.part.reorder')).toContainText(/Pesan\W+\d+/u);
    await check(`part-low-${size}`);
    await page.getByTestId('inventory.desk.part.reorder.edit').click();
    await expect(page.getByTestId('inventory.desk.reorder')).toBeVisible();
    await check(`reorder-${size}`);
    // Below: where the part is ordered from, how long that takes, and the store's "Pesan tiap".
    await page.getByTestId('inventory.desk.reorder.every').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('inventory.desk.reorder.arrival')).toBeVisible();
    await check(`reorder-settings-${size}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('inventory.desk.reorder')).toHaveCount(0);
    // The part stays open behind the dialog; a second Escape closes it too.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('inventory.desk.part.name')).toHaveCount(0);
    // "Pesan semua": Belanja's step that drafts the orders and asks Toko Jayapura.
    await page.getByTestId('inventory.desk.orderLow').click();
    await expect(page.getByTestId('purchasing.desk.restock.ask.store-jayapura')).toBeVisible();
    await check(`restock-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId('nav.parts').click();
    await page.getByTestId('inventory.desk.table').waitFor();

    // Parts sitting still: how long each has sat, and "Jangan dipesan lagi" for the ticked ones.
    await openView(page, 'slow', 'inventory.desk.views');
    await expect(page.locator('[data-testid^="inventory.desk.table.fact."]').first()).toHaveText(
      /Belum\Wpernah\Wkeluar|Tidak\Wkeluar\Wsejak/u,
    );
    await page.getByTestId('inventory.desk.table').getByRole('checkbox').nth(1).check();
    await expect(page.getByTestId('inventory.desk.many.never')).toBeVisible();
    await check(`slow-${size}`);
    await page.getByTestId('inventory.desk.many.never').click();
    await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
      '1 barang tidak dipesan lagi.',
    );
    await openView(page, 'notOrdered', 'inventory.desk.views');
    await expect(page.locator('[data-testid^="inventory.desk.table.fact."]')).toHaveCount(1);
    await check(`not-ordered-${size}`);

    // Counted stock with no buy price: the owner gives it its opening cost (Modal awal).
    await page.getByTestId('inventory.desk.views').getByText('Semua').first().click();
    await openFoundItem(page, 'Kaca kamera belakang', /Kaca kamera belakang/);
    await page.getByTestId('inventory.desk.part.cost.setOpening').scrollIntoViewIfNeeded();
    await check(`part-opening-${size}`);
    await page.getByTestId('inventory.desk.part.cost.setOpening').click();
    await expect(page.getByTestId('inventory.desk.opening')).toBeVisible();
    await check(`opening-cost-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId('inventory.desk.search').fill('');

    // A delivery recorded by mistake: the owner voids one still standing (each is offered), with why,
    // from "Lainnya" beside close, where cancelling the order stands last.
    await openPlace(page, 'Barang');
    await navButton(page, 'Belanja').first().click();
    await page
      .getByTestId('purchasing.desk.table')
      .getByRole('row')
      .filter({ hasText: 'Diterima sebagian' })
      .first()
      .click();
    await expect(page.getByTestId('purchasing.desk.order.voidReceipt')).toHaveCount(0);
    await check(`order-partial-${size}`);
    // One "Batalkan penerimaan"; with a single delivery it opens that delivery's dialog.
    await page.getByTestId('purchasing.desk.order.more').click();
    await expect(page.getByRole('menuitem', { name: /^Batalkan penerimaan/ })).toHaveCount(1);
    await check(`void-receipt-more-${size}`);
    await page.getByRole('menuitem', { name: 'Batalkan penerimaan', exact: true }).click();
    await expect(page.getByTestId('purchasing.desk.voidReceipt.choice')).toHaveCount(0);
    await page.getByTestId('purchasing.desk.voidReceipt.reason').fill('Salah pesanan');
    await check(`void-receipt-${size}`);
    await page.getByTestId('purchasing.desk.voidReceipt.reason').fill('');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('purchasing.desk.voidReceipt')).toHaveCount(0);

    // A draft is placed or changed from its header.
    await page
      .getByTestId('purchasing.desk.table')
      .getByRole('row')
      .filter({ hasText: 'Draf' })
      .first()
      .click();
    await expect(page.getByTestId('purchasing.desk.order.place')).toBeVisible();
    await check(`order-draft-${size}`);

    // Two deliveries standing (one came over the order): the dialog asks which, by when and size.
    await page.getByTestId('purchasing.desk.orderFilter.done').click();
    await page
      .getByTestId('purchasing.desk.table')
      .getByRole('row')
      .filter({ hasText: 'Diterima lebih' })
      .first()
      .click();
    // All of it came: the price still to fill in leads.
    await expect(page.getByTestId('purchasing.desk.order.fillPrice')).toBeVisible();
    await check(`order-over-${size}`);
    await page.getByTestId('purchasing.desk.order.costs').scrollIntoViewIfNeeded();
    await check(`order-over-costs-${size}`);
    await page.getByTestId('purchasing.desk.order.more').click();
    await page.getByRole('menuitem', { name: 'Batalkan penerimaan', exact: true }).click();
    const choice = page.getByTestId('purchasing.desk.voidReceipt.choice');
    await expect(choice.getByRole('radio')).toHaveCount(2);
    await expect(choice).toContainText(/\s· 1\u00a0barang/);
    await expect(choice).toContainText(/\s· 2\u00a0barang/);
    await expect(page.getByText('Pilih penerimaan dulu.')).toBeVisible();
    await check(`void-receipt-choice-${size}`);
    await choice.getByRole('radio').nth(1).click();
    await page.getByTestId('purchasing.desk.voidReceipt.reason').fill('Salah catat');
    await check(`void-receipt-chosen-${size}`);
    await page.getByTestId('purchasing.desk.voidReceipt.reason').fill('');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('purchasing.desk.voidReceipt')).toHaveCount(0);
    await page.getByTestId('purchasing.desk.orderFilter.open').click();

    // A Kiriman counted in here by mistake: received, then its arrival voided.
    await openPlace(page, 'Barang');
    await navButton(page, 'Kiriman').first().click();
    await page
      .getByTestId('inventory.desk.transfers.table')
      .getByRole('row')
      .filter({ hasText: 'TR-M2X-0018' })
      .first()
      .click();
    await page.getByTestId('inventory.desk.transfer.receive').click();
    await page.getByTestId('inventory.desk.receiveTransfer.submit').click();
    const toast = page.getByTestId('toast');
    await expect(toast).toContainText('Barang masuk ke stok.');
    await page.getByTestId('inventory.desk.transfer.history').scrollIntoViewIfNeeded();
    await check(`void-arrival-offered-${size}`);
    await page.getByTestId('inventory.desk.transfer.more').click();
    await page.getByRole('menuitem', { name: 'Batalkan penerimaan terakhir' }).click();
    // Opening the task leaves the receive's toast behind.
    await expect(toast).toHaveCount(0);
    await page.getByTestId('inventory.desk.voidArrival.reason').fill('Salah toko');
    await check(`void-arrival-${size}`);
    await page.getByTestId('inventory.desk.voidArrival.submit').click();
    const timeline = page.getByTestId('inventory.desk.transfer.timeline');
    await expect(timeline).toContainText('Penerimaan dibatalkan');
    await expect(timeline).toContainText('Alasan: Salah toko');
    await expect(timeline).toContainText('Dibatalkan');
    await check(`void-arrival-done-${size}`);

    // Perlu dicek at a busy store's volume: fifteen requests, seven late cash records, some ticked.
    await page.evaluate(() => window.localStorage.setItem('bolusi.demo.attention', 'busy=1'));
    await page.reload();
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.attention').click();
    await page.getByTestId('repair.desk.attention.all').waitFor();
    await check(`perlu-dicek-busy-${size}`);
    await openAttentionKind(page, /Catatan kas terlambat masuk/);
    const cash = page.getByTestId('repair.desk.attention.countChanges');
    await cash.waitFor();
    for (const n of [0, 1, 2]) {
      await cash
        .locator('[data-testid^="repair.desk.attention.countChanges.check."]')
        .nth(n)
        .click();
    }
    await expect(page.getByTestId('repair.desk.attention.countChanges.checkTicked')).toBeVisible();
    await check(`perlu-dicek-busy-ticked-${size}`);

    // The busy store pays commission on sales: a seller's pay lists the sales it came from.
    await openPlace(page, 'Tim');
    await navButton(page, 'Gaji').first().click();
    await page.getByTestId('pay.desk.table').getByText('Siti Rahayu').first().click();
    await expect(page.getByTestId('pay.desk.person.sales.lines')).toBeVisible();
    await page.getByTestId('pay.desk.person.sales').scrollIntoViewIfNeeded();
    await check(`gaji-sales-${size}`);

    // Cocokkan mutasi: the hand-taken transfer, QRIS and EDC payments, one flagged as missing.
    await navButton(page, 'Kas').first().click();
    await page.getByTestId('money.desk.kas.tabs.checks').click();
    await expect(page.getByTestId('money.desk.checks.table')).toBeVisible();
    await check(`payment-checks-${size}`);
    // Last night's card machine slip, Rp 350.000 short: opened to the payment it never took.
    const slip = page.getByTestId('money.desk.checks.card');
    await page
      .locator('[data-testid^="money.desk.checks.view."]:not([data-testid*=".view.open:"])')
      .first()
      .click();
    await expect(slip.getByTestId('money.desk.checks.card.payments')).toBeVisible();
    await check(`card-payments-${size}`);
    await slip
      .getByRole('button', { name: /^Tidak ada.*Rp.350\.000/ })
      .first()
      .click();
    await expect(slip.getByTestId('money.desk.checks.card.gap')).toContainText('Rp\u00a00');
    await check(`card-payments-flagged-${size}`);
    await page.keyboard.press('Escape');
    await expect(slip).toHaveCount(0);
    // Found: it moves down with today's finds, still open to a "Tidak ada di mutasi".
    await page.getByRole('button', { name: /^Cocok: EDC Mandiri Rp.7\.255\.000/ }).click();
    await expect(page.getByText(/^Dicocokkan\soleh/)).toBeVisible();
    await check(`payment-checks-found-${size}`);
    // A deposit not on the statement: the owner settles it as the depositor's kasbon or a loss.
    await page
      .getByRole('button', { name: /^Tidak ada di catatan bank: Transfer BRI Rp.1\.500\.000/ })
      .click();
    const settle = page.locator('[data-testid^="money.desk.checks.settle."]').first();
    await expect(settle).toBeEnabled();
    await check(`payment-checks-deposit-missing-${size}`);
    await settle.click();
    const dialog = page.getByTestId('money.desk.checks.settleDialog');
    await expect(dialog).toContainText('Dicatat sebagai kasbon Siti Rahayu');
    await check(`payment-checks-settle-${size}`);
    await page
      .getByTestId('money.desk.checks.settleDialog.reason')
      .fill('Uang tidak sampai di bank');
    await dialog.getByRole('button', { name: 'Jadikan kasbon', exact: true }).last().click();
    const confirm = page.getByTestId('money.desk.checks.settleDialog.confirm');
    await expect(confirm).toContainText('Jadikan kasbon Siti Rahayu');
    await check(`payment-checks-settle-confirm-${size}`);
    await confirm.getByRole('button', { name: 'Jadikan kasbon', exact: true }).click();
    await expect(page.getByText('Setoran dijadikan kasbon Siti Rahayu.')).toBeVisible();
    await check(`payment-checks-settled-${size}`);
  });
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`the staff and AI limits keep the layout rules and save at ${String(width)}×${String(height)}`, async () => {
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
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await openPlace(page, 'Tim');
    await page.getByTestId('nav.team').click();
    await page.getByTestId('desktop.settings.nav.limits').click();
    // What one person may spend on costs in a day comes first, then each limited role.
    const costs = page.getByTestId('desktop.settings.limits.costs.amount');
    await expect(costs).toHaveValue(/500\.000/);
    await check(`limits-${size}`);
    await costs.fill('');
    await page.getByTestId('desktop.settings.limits.save').click();
    await expect(page.getByTestId('desktop.settings.limits.costs')).toContainText(
      'Isi batas biaya toko.',
    );
    await costs.fill('750000');
    await check(`limits-changed-${size}`);
    await page.getByTestId('desktop.settings.limits.save').click();
    await expect(page.getByText('Batas biaya toko disimpan.')).toBeVisible();
    await expect(costs).toHaveValue(/750\.000/);
    await check(`limits-saved-${size}`);
    await page.getByTestId('nav.settings').click();
    // What AI cost this month against its limit, and changing that.
    await page.getByRole('button', { name: 'Batas biaya AI', exact: true }).first().click();
    await expect(page.getByTestId('desktop.settings.aiLimits.month')).toHaveText(
      'Biaya November 2026',
    );
    await check(`ai-limits-${size}`);
    await page.getByTestId('desktop.settings.aiLimits.limit.edit').click();
    await expect(page.getByTestId('desktop.settings.aiLimits.edit')).toBeVisible();
    await check(`ai-limits-edit-${size}`);
    await page
      .locator(
        '[data-testid="desktop.settings.aiLimits.edit.amount"] input, input[data-testid="desktop.settings.aiLimits.edit.amount"]',
      )
      .first()
      .fill('750000');
    await page.getByTestId('desktop.settings.aiLimits.edit.save').click();
    await expect(page.getByTestId('desktop.settings.aiLimits.limit')).toContainText(
      'terpakai dari Rp 750.000 · 55%',
    );
  });
}

/** The approved store cost the demo's counter has still to record. */
const APPROVED_CASH_OUT = '01920000-0000-7000-8000-00000000ca01';

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`requests no longer needed are taken back at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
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
    // A busy store: the counter's store cost above the limit waits for an owner too.
    await page.evaluate(() => {
      window.localStorage.clear();
      window.localStorage.setItem('bolusi.demo.attention', 'busy=1');
    });
    // Late in a month: on the 1st nobody has worked hours to show yet.
    await page.clock.install({ time: NOON_DEMO });
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    // A section of a folded place shows once the place is open.
    const nav = async (section: string, place?: string) => {
      if (place !== undefined) await openPlace(page, place);
      await navButton(page, section).first().click();
    };

    // The counter's approved store cost, not needed after all: taken back after a confirm.
    await nav('Kas');
    const cashOuts = page.getByTestId('money.desk.kas.cashOuts');
    await expect(cashOuts).toContainText('Servis AC toko');
    await cashOuts.scrollIntoViewIfNeeded();
    // Amounts keep one right edge: "Catat" sits on the moves' line under the amount.
    const amountEdge = async (entryId: string) => {
      const box = await page
        .getByTestId(`money.desk.kas.cashOuts.${entryId}`)
        .getByText(/^Rp/)
        .first()
        .boundingBox();
      return (box?.x ?? 0) + (box?.width ?? 0);
    };
    const record = await page
      .getByTestId(`money.desk.kas.cashOuts.${APPROVED_CASH_OUT}.record`)
      .boundingBox();
    expect(
      Math.abs((record?.x ?? 0) + (record?.width ?? 0) - (await amountEdge(APPROVED_CASH_OUT))),
    ).toBeLessThan(2);
    await check(`kas-cashout-approved-${size}`);
    await page.getByTestId(`money.desk.kas.cashOuts.${APPROVED_CASH_OUT}.withdraw`).click();
    const withdrawConfirm = page.getByTestId('money.desk.kas.cashOuts.withdrawConfirm');
    await expect(withdrawConfirm).toContainText(/Batalkan permintaan Rp.750\.000\?/);
    await expect(withdrawConfirm).toContainText(
      'Uang batal diambil dan persetujuan pemilik hangus.',
    );
    await check(`kas-cashout-withdraw-${size}`);
    await page.getByTestId('money.desk.kas.cashOuts.withdrawConfirm.confirm').click();
    await expect(cashOuts).not.toContainText('Servis AC toko');
    await expect(page.getByText(/^Permintaan Rp.750\.000 dibatalkan\.$/)).toBeVisible();

    // One still waiting for the owner can be taken back too.
    await expect(cashOuts).toContainText('Ganti kaca etalase');
    await cashOuts.scrollIntoViewIfNeeded();
    await check(`kas-cashout-waiting-${size}`);
    await cashOuts.locator('[data-testid$=".withdraw"]').first().click();
    await expect(page.getByTestId('money.desk.kas.cashOuts.withdrawConfirm')).toContainText(
      'Permintaan ini akan dibatalkan.',
    );
    await page.getByTestId('money.desk.kas.cashOuts.withdrawConfirm.cancel').click();
    await expect(cashOuts).toContainText('Ganti kaca etalase');

    // A Manajer's kasbon above their limit waits for an owner, and whoever asked takes it back.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Maria Kogoya' }).click();
    await nav('Gaji', 'Tim');
    await page.getByTestId('pay.desk.table').getByText('Siti Rahayu').first().click();
    await page.getByRole('button', { name: 'Beri kasbon', exact: true }).first().click();
    await page.getByTestId('pay.desk.kasbon.amount').fill('2000000');
    await page.getByTestId('pay.desk.kasbon.installment').fill('500000');
    await page.getByTestId('pay.desk.kasbon.reason').fill('Sewa kamar');
    await page.getByTestId('pay.desk.kasbon.submit').click();
    await expect(page.getByTestId('pay.desk.person.asked')).toBeVisible();
    // The row says only that one waits; the amount is in the banner. No second kasbon meanwhile.
    await expect(page.locator('[data-testid^="pay.desk.table.asked."]').first()).toHaveText(
      'Menunggu pemilik',
    );
    const giveKasbon = page
      .getByTestId('pay.desk.person')
      .getByRole('button', { name: 'Beri kasbon', exact: true });
    await expect(giveKasbon).toHaveCount(0);
    // Taking the request back is a danger text button set apart under the banner's words
    // (design guide §2, destructive actions), not an action stranded under its text.
    await check(`gaji-kasbon-asked-${size}`, ['stranded-action']);
    await page.getByTestId('pay.desk.person.withdraw').click();
    await expect(page.getByTestId('pay.desk.person.withdrawConfirm')).toContainText(
      /Batalkan permintaan kasbon Rp.2\.000\.000\?/,
    );
    await check(`gaji-kasbon-withdraw-${size}`, ['stranded-action']);
    await page.getByTestId('pay.desk.person.withdrawConfirm.confirm').click();
    await expect(page.getByTestId('pay.desk.person.asked')).toHaveCount(0);
    await expect(giveKasbon).toBeVisible();

    // A Manajer reads Absensi too (owner decision 2026-12-11); the start time stays the owners'.
    await nav('Absensi', 'Tim');
    await expect(page.getByTestId('pay.attendance.desk.table')).toBeVisible();
    await page.getByTestId('pay.attendance.desk.more').click();
    await expect(page.getByRole('menuitem', { name: 'Jam kerja' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Aturan absen' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await check(`attendance-manager-${size}`);

    // An owner answers a cash-out in Perlu dicek itself, with its drawer, kind and amount. Each
    // demo person starts a fresh store, where the counter's waits again.
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await page.getByTestId('nav.attention').click();
    const requests = page.getByTestId('repair.desk.attention.all');
    await requests.waitFor();
    // Among the busy store's discounts, found by what was asked.
    await page.getByTestId('repair.desk.attention.search').fill('kaca etalase');
    await requests.getByText('Ambil uang dari laci').first().click();
    const answer = page.getByTestId('approvals.desk.dialog');
    await expect(answer.getByRole('heading', { name: 'Ambil uang dari laci' })).toBeVisible();
    await expect(answer).toContainText('Dari laci kas');
    await expect(answer).toContainText('800.000');
    // What it is for, and what already left the drawer that day.
    await expect(answer).toContainText('Kategori:');
    await expect(answer).toContainText(
      /Di hari yang sama, Siti Rahayu (sudah|belum) mencatat biaya/,
    );
    // Seeded 90 minutes before the clock, so just after midnight it is yesterday's.
    await expect(answer).toContainText(/Hari ini|Kemarin/);
    // Clear of the window's top bar, even at 1024 x 520.
    expect((await answer.boundingBox())?.y ?? 0).toBeGreaterThanOrEqual(40);
    // Tolak and Setujui stand side by side.
    // Read again until the dialog has settled: it may still move between the two readings.
    await expect(async () => {
      const [reject, approve] = await Promise.all(
        ['reject', 'approve'].map((id) =>
          page.getByTestId(`approvals.desk.dialog.${id}`).boundingBox(),
        ),
      );
      expect(Math.abs((reject?.y ?? 0) - (approve?.y ?? Infinity))).toBeLessThan(1);
    }).toPass({ timeout: 5_000 });
    await check(`perlu-dicek-cashout-${size}`);
    await answer.getByRole('button', { name: 'Setujui', exact: true }).click();
    await expect(answer).toHaveCount(0);
    await expect(requests.getByText('Ambil uang dari laci')).toHaveCount(0);

    // An owner archives a supplier: a red move apart from the form's buttons, asked first.
    await nav('Belanja', 'Barang');
    await page.getByTestId('purchasing.desk.views.suppliers').click();
    const supplierRow = page.getByTestId('purchasing.desk.suppliers.row.sup-2');
    await expect(supplierRow).toBeVisible();
    await check(`supplier-archive-before-${size}`);
    await supplierRow.click();
    // A bill of theirs is past its due date, so paying it leads the page, before ordering more.
    await expect(page.getByTestId('purchasing.desk.supplier.payOverdue')).toBeVisible();
    await check(`supplier-page-overdue-${size}`);
    // The supplier's page first; its details are one press further.
    await page.getByTestId('purchasing.desk.supplier.edit').click();
    await expect(page.getByTestId('purchasing.desk.supplierForm.archive')).toBeVisible();
    await check(`supplier-form-before-${size}`);
    await page.getByTestId('purchasing.desk.supplierForm.archive').click();
    const archiveConfirm = page.getByTestId('purchasing.desk.supplierForm.archiveConfirm');
    await expect(archiveConfirm).toContainText('Arsipkan Mitra Ponsel Jayapura?');
    await expect(archiveConfirm).toContainText('Riwayat pesanan tetap ada.');
    await check(`supplier-form-after-${size}`);
    await archiveConfirm.getByRole('button', { name: 'Arsipkan', exact: true }).click();
    await expect(page.getByTestId('purchasing.desk.supplierForm')).toHaveCount(0);
    await expect(supplierRow).toHaveCount(0);
    await expect(page.getByText('Supplier diarsipkan.')).toBeVisible();
    await check(`supplier-archive-after-${size}`);

    // Paid ahead to a supplier with no bill to take it: the owner takes that credit back as money.
    await page.getByTestId('purchasing.desk.suppliers.row.sup-6').click();
    await expect(page.getByTestId('purchasing.desk.supplier.credit')).toContainText('250.000');
    await check(`supplier-credit-${size}`);
    await page.getByTestId('purchasing.desk.supplier.refund').click();
    const refund = page.getByTestId('purchasing.desk.refund');
    await expect(refund).toBeVisible();
    await check(`supplier-refund-${size}`);
    await refund.getByRole('button', { name: /^Terima Rp/ }).click();
    await expect(page.getByText('Uang dari supplier dicatat.')).toBeVisible();

    // A supplier's page shows what is still running with them; a bill opens beside Tagihan.
    await page.keyboard.press('Escape');
    await page.getByTestId('purchasing.desk.suppliers.row.sup-1').click();
    const supplierPage = page.getByTestId('purchasing.desk.supplier');
    await expect(supplierPage.getByTestId('purchasing.desk.supplier.orders')).toBeVisible();
    // A dialog is a screen of its own: the page's toast from before does not show under it.
    await expect(page.getByText('Uang dari supplier dicatat.')).toHaveCount(0);
    await check(`supplier-page-${size}`);
    await supplierPage.locator('[data-testid^="purchasing.desk.supplier.bill."]').first().click();
    await expect(supplierPage).toHaveCount(0);
    await expect(page.getByTestId('purchasing.desk.bill')).toBeVisible();
    await check(`supplier-page-bill-${size}`);

    // One search over every place (Ctrl+K): Enter opens the first hit, a click any other.
    await page.keyboard.press('Control+k');
    const everywhere = page.getByTestId('everywhere');
    await page.getByTestId('everywhere.field').fill('samsung');
    const firstHit = everywhere.locator('[data-testid^="everywhere.hit."]').first();
    await expect(firstHit).toContainText('K7Q-');
    await check(`everywhere-${size}`);
    const ticketNumber = (await firstHit.locator('span').first().innerText()).trim();
    await page.getByTestId('everywhere.field').press('Enter');
    await expect(everywhere).toHaveCount(0);
    await expect(page.getByText(ticketNumber).first()).toBeVisible();
    await page.getByTestId('desktop.everywhere').click();
    await page.getByTestId('everywhere.field').fill('cahaya');
    await page
      .getByTestId('everywhere.group.purchasing.suppliers')
      .locator('[data-testid^="everywhere.hit."]')
      .first()
      .click();
    await expect(page.getByTestId('purchasing.desk.supplier')).toContainText('Cahaya Cell Sorong');
    await check(`everywhere-supplier-${size}`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // An item's history opens the Kiriman it was sent on.
    await nav('Stok', 'Barang');
    await openFoundItem(page, 'a14 original', /LCD Samsung Galaxy A14.*Original/);
    const sentLine = page
      .locator('[data-testid^="inventory.desk.part.timeline.entry."][data-testid$=".open"]')
      .filter({ hasText: 'Dikirim lewat' })
      .first();
    await sentLine.scrollIntoViewIfNeeded();
    await sentLine.click();
    await expect(page.getByTestId('inventory.desk.transfer.number')).toContainText('TR-');
    await check(`part-history-transfer-${size}`);
  });
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`a wrong supplier credit note is voided at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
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
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
    await openPlace(page, 'Barang');
    await navButton(page, 'Belanja').first().click();
    await page.getByTestId('purchasing.desk.views.returns').click();
    const returns = page.getByTestId('purchasing.desk.returns');
    await returns.getByRole('row').filter({ hasText: 'Di supplier' }).first().click();
    await page.getByTestId('purchasing.desk.return.settle').click();
    await page.getByTestId('purchasing.desk.returnSettle.outcome.credited').click();
    await page.getByTestId('purchasing.desk.returnSettle.amount').fill('2500000');
    await page.getByTestId('purchasing.desk.returnSettle.submit').click();
    const pane = page.getByTestId('purchasing.desk.return');
    await expect(pane.getByTestId('purchasing.desk.return.stage')).toContainText('Selesai');
    await pane.getByTestId('purchasing.desk.return.history').scrollIntoViewIfNeeded();
    await check(`return-credit-${size}`);

    // The credit note was typed ten times too big: voided with why, the parts are out again.
    await pane.locator('[data-testid^="purchasing.desk.return.voidCredit."]').first().click();
    await page
      .getByTestId('purchasing.desk.voidCredit.reason')
      .fill('Salah ketik, seharusnya 250.000');
    await check(`return-credit-void-${size}`);
    await page.getByTestId('purchasing.desk.voidCredit.submit').click();
    await expect(pane.getByTestId('purchasing.desk.return.stage')).toContainText('Di supplier');
    await expect(pane.getByTestId('purchasing.desk.return.history')).toContainText(
      'Alasan: Salah ketik, seharusnya 250.000',
    );
    await pane
      .locator('[data-testid^="purchasing.desk.return.voidedCredit."]')
      .scrollIntoViewIfNeeded();
    await check(`return-credit-voided-${size}`);
  });
}
