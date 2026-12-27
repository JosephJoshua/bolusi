/**
 * A servisan sent to a technician outside the store and taken back, driven through the real phone
 * screens in a browser over the in-memory demo: who has it, on the servisan and on the board. A
 * screenshot per step into `artifacts/sent-out/`, each checked against the design guide.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { readKind, toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'sent-out', name);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const SUBMIT = 'repair.sendOut.primary';

test('a technician sends a phone out, finds it on the board, and takes it back', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=technician');
  await toServisan(page);
  await page.getByTestId('repair.board.search.field').fill('K7Q-0011');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.more.open');
  await shoot(page, '01-more');
  await page.getByRole('button', { name: 'Servis di luar', exact: true }).click();
  await shoot(page, '02-empty');
  await page.getByTestId('repair.sendOut.name.field').fill('Pak Budi, Sinar Cell');
  await page.getByTestId('repair.sendOut.phone.field').fill('0812-3456-7890');
  await tap(page, 'repair.sendOut.photo');
  await page.getByTestId('repair.sendOut.note.field').fill('Ganti IC, janji selesai Jumat');
  await shoot(page, '03-filled');
  await tap(page, SUBMIT);
  await expect(page.getByText('HP sudah dikirim.').last()).toBeVisible();
  await expect(page.getByText('Pak Budi, Sinar Cell').first()).toBeVisible();
  await expect(page.getByText('Selesai diperbaiki')).toHaveCount(0);
  await page.waitForTimeout(400);
  await shoot(page, '04-ticket-outside');
  // The paper that goes along with it, among the ones "Cetak nota" prints.
  await tap(page, 'repair.ticket.more.open');
  await page.getByRole('button', { name: 'Cetak nota', exact: true }).click();
  await expect(page.getByText('SURAT JALAN HP')).toBeVisible();
  await shoot(page, '04-travel-slip');
  await tap(page, 'repair.print.back');
  await tap(page, 'repair.ticket.back');
  await page.getByTestId('repair.board.search.field').fill('');
  await tap(page, 'repair.board.views.outside');
  await expect(page.getByTestId('repair.board.row.t-2')).toContainText('hari ini');
  await shoot(page, '05-board');
  await tap(page, 'repair.board.row.t-2');
  await page.getByRole('button', { name: 'HP sudah kembali' }).first().click();
  await shoot(page, '06-back');
  // What they charge is asked before the phone is back in the store's hands.
  await tap(page, 'repair.takeBack.cost.choice.unknown');
  await page.getByTestId('repair.takeBack.note.field').fill('IC sudah diganti');
  await tap(page, 'repair.takeBack.primary');
  await expect(page.getByText('HP sudah kembali di toko.').last()).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, '07-ticket-back');
  // Whoever had it before is picked, not typed again.
  await tap(page, 'repair.ticket.more.open');
  await page.getByRole('button', { name: 'Servis di luar', exact: true }).click();
  await tap(page, 'repair.sendOut.known.0');
  await expect(page.getByTestId('repair.sendOut.phone.field')).toHaveValue(/3456/);
  await shoot(page, '08-known');
});

test('what the outside technician charges is filled in, corrected and paid from the drawer', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('repair.board.search.field').fill('K7Q-0011');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.more.open');
  await page.getByRole('button', { name: 'Servis di luar', exact: true }).click();
  await page.getByTestId('repair.sendOut.name.field').fill('Pak Budi, Sinar Cell');
  await tap(page, 'repair.sendOut.photo');
  await tap(page, SUBMIT);
  // An owner is asked first about the part its technician wants to add.
  await tap(page, 'repair.ticket.more.open');
  await page.getByRole('button', { name: 'HP sudah kembali' }).click();
  await tap(page, 'repair.takeBack.cost.choice.asks');
  await page.getByTestId('repair.takeBack.cost.amount.field').fill('250000');
  await shoot(page, '09-back-price');
  await tap(page, 'repair.takeBack.cost.choice.unknown');
  await tap(page, 'repair.takeBack.primary');
  const job = page.getByTestId('repair.ticket.outsideJob.0');
  const paid = page.getByTestId('repair.ticket.outsideJob.0.paid');
  await expect(job).toContainText('Belum diisi');
  await job.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shoot(page, '10-unpriced');

  await tap(page, 'repair.ticket.outsideJob.0.price');
  await tap(page, 'repair.outsidePrice.cost.choice.asks');
  await page.getByTestId('repair.outsidePrice.cost.amount.field').fill('250000');
  await shoot(page, '11-price');
  await tap(page, 'repair.outsidePrice.primary');
  await expect(paid).toHaveText('Belum dibayar');
  await job.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shoot(page, '12-owed');

  // The same is waiting in Perlu dicek.
  await tap(page, 'repair.ticket.back');
  await tap(page, 'shell-tabs.attention');
  await readKind(page, 'outsidePay', 'Biaya servis di luar');
  const row = page.locator('[data-testid^="attention.outsidePay."]').first();
  await expect(row).toContainText('Belum bayar Pak Budi');
  await expect(row).toContainText('250.000');
  await shoot(page, '13-attention');
  await row.click();

  await tap(page, 'repair.ticket.outsideJob.0.pay');
  await expect(page.getByTestId('money.move.amount.field')).toHaveValue('250.000');
  await expect(page.getByTestId('money.move.reason.field')).toHaveValue(
    /^Servis luar K7Q-.*Pak Budi/,
  );
  await shoot(page, '14-pay');
  // Part of it now: the rest stays owed.
  await page.getByTestId('money.move.amount.field').fill('100000');
  await tap(page, 'money.move.receipt.press');
  await tap(page, 'money.move.primary');
  // Paid, it is back on the servisan.
  await expect(page.getByTestId('money.move.primary')).toHaveCount(0);
  await expect(paid).toContainText('Kurang');
  await tap(page, 'repair.ticket.back');
  await tap(page, 'shell-tabs.attention');
  await readKind(page, 'outsidePay', 'Biaya servis di luar');
  await expect(row).toContainText('150.000');
  await row.click();
  await expect(paid).toContainText('Kurang');
  await job.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shoot(page, '15-part-paid');
});

test('another store of the business repairs the phone, and its bill is what it costs', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=technician&stores=1');
  await toServisan(page);
  await page.getByTestId('repair.board.search.field').fill('K7Q-0011');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.more.open');
  await page.getByRole('button', { name: 'Servis di luar', exact: true }).click();
  await page.getByRole('radio', { name: 'Toko lain' }).click();
  await shoot(page, '16-store-empty');
  await tap(page, 'repair.sendOut.stores.0');
  await tap(page, 'repair.sendOut.photo');
  await shoot(page, '17-store-filled');
  await tap(page, SUBMIT);
  await expect(page.getByText('HP sudah dikirim.').last()).toBeVisible();
  await expect(page.getByText('Toko Manokwari').first()).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, '18-store-ticket');
  await page.getByRole('button', { name: 'HP sudah kembali' }).first().click();
  await expect(page.getByTestId('repair.takeBack.bill')).toContainText('350.000');
  await shoot(page, '19-store-back');
  await tap(page, 'repair.takeBack.primary');
  const job = page.getByTestId('repair.ticket.outsideJob.0');
  await expect(job).toContainText('350.000');
  await expect(page.getByTestId('repair.ticket.outsideJob.0.price')).toHaveCount(0);
  await job.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shoot(page, '20-store-owed');
});

test('the counter takes in a phone another store sent, and lets it go to be paid later', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=counter&stores=1');
  await toServisan(page);
  const sent = page.getByTestId('repair.board.incoming.0');
  await expect(sent).toContainText('HP dari Toko Jayapura');
  // The one repaired here before comes back as a claim on that servisan.
  await expect(page.getByTestId('repair.board.incoming.1')).toContainText('Klaim garansi servisan');
  await page.waitForTimeout(400);
  await shoot(page, '21-incoming');
  await tap(page, 'repair.board.incoming.0.take');
  await expect(page.getByTestId('repair.intake.customer.name.field')).toHaveValue('Toko Jayapura');
  await shoot(page, '22-intake-customer');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.device.model.field')).toHaveValue('Galaxy A54');
  await shoot(page, '23-intake-device');
  await tap(page, 'repair.intake.primary');
  await expect(page.getByTestId('repair.intake.condition.complaint.field')).toHaveValue(
    'Mati total setelah kena air',
  );
  await tap(page, 'repair.intake.condition.restOk');
  await shoot(page, '24-intake-condition');
  await tap(page, 'repair.intake.primary');
  for (let shot = 0; shot < 6; shot += 1) await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.primary');
  await page.getByTestId('repair.intake.price.description.0.field').fill('Bersihkan mesin');
  await page.getByTestId('repair.intake.price.amount.0.field').fill('250000');
  await tap(page, 'repair.intake.primary');
  await shoot(page, '25-intake-review');
  await tap(page, 'repair.intake.primary');
  await page.waitForTimeout(600);
  await shoot(page, '26-intake-done');
});

test('the counter hands a phone back to the store that sent it, which pays later', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=counter&stores=1');
  await toServisan(page);
  await tap(page, 'repair.board.views.pickup');
  await tap(page, 'repair.board.row.t-4');
  await expect(page.getByText(/M2K-.?0031/).first()).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.getByTestId('repair.ticket.closedThere')).toContainText(
    'Toko Manokwari mencatat HP ini sudah kembali',
  );
  await shoot(page, '27-their-ticket');
  await tap(page, 'repair.ticket.action.handover');
  const reason = page.getByTestId('repair.handover.unpaidReason.field');
  await expect(reason).toHaveValue('Dibayar Toko Manokwari nanti');
  await shoot(page, '28-handover');
  const lines = page.getByTestId('repair.handover.checkList').getByRole('checkbox');
  for (const line of await lines.all()) await line.click();
  await tap(page, 'repair.handover.photo.press');
  await tap(page, 'repair.handover.signature.press');
  await reason.scrollIntoViewIfNeeded();
  await shoot(page, '29-handover-ready');
  await tap(page, 'repair.handover.primary');
  await expect(page.getByTestId('repair.handover.primary')).toHaveCount(0);
});

test('a phone the other store never took in costs nothing, and HP hilang says who has it', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('repair.board.search.field').fill('K7Q-0011');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.more.open');
  await page.getByRole('button', { name: 'Servis di luar', exact: true }).click();
  await page.getByRole('radio', { name: 'Toko lain' }).click();
  await tap(page, 'repair.sendOut.stores.0');
  await tap(page, 'repair.sendOut.photo');
  await tap(page, SUBMIT);
  await tap(page, 'repair.ticket.more.open');
  await tap(page, 'repair.ticket.more.markLost');
  await expect(page.getByTestId('repair.lost.outside')).toContainText('Toko Manokwari');
  await shoot(page, '30-lost-other-store');
  await tap(page, 'repair.lost.back');
  await expect(page.getByTestId('repair.lost.outside')).toHaveCount(0);
  await tap(page, 'repair.ticket.more.open');
  await page.getByRole('button', { name: 'HP sudah kembali' }).click();
  const bill = page.getByTestId('repair.takeBack.bill');
  await expect(bill).toContainText('Belum ada biaya');
  await expect(page.getByText('biaya diisi otomatis')).toBeVisible();
  await shoot(page, '31-back-never-taken');
  await tap(page, 'repair.takeBack.primary');
  await expect(page.getByTestId('repair.ticket.outsideJob.0')).toContainText('Gratis');
});

test('a phone of another store is found by that store’s number, waiting or taken in', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=counter&stores=1');
  await toServisan(page);
  const search = page.getByTestId('repair.board.search.field');
  await search.fill('M4R-0087');
  await expect(page.getByTestId('repair.board.incoming.0')).toContainText('Galaxy A54');
  await expect(page.getByText('Tidak ada servisan lain')).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, '32-search-waiting');
  await search.fill('M2K-0031');
  await expect(page.getByTestId('repair.board.row.t-4')).toBeVisible();
  await expect(page.getByTestId('repair.board.incoming')).toHaveCount(0);
  await page.waitForTimeout(400);
  await shoot(page, '33-search-taken');
});

test('cancelling a servisan says which parts to put back first', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('repair.board.search.field').fill('K7Q-0011');
  await tap(page, 'repair.board.row.t-2');
  await tap(page, 'repair.ticket.parts.take');
  await page.locator('[data-testid^="inventory.take.choice."]').last().click();
  await page.getByText('Ambil sparepart', { exact: true }).last().click();
  await expect(page.getByTestId('repair.ticket.parts')).toContainText('1 diambil');
  await tap(page, 'repair.ticket.more.open');
  await tap(page, 'repair.ticket.more.cancel');
  await expect(page.getByTestId('repair.cancel.partsOut')).toBeVisible();
  await shoot(page, '34-cancel-parts-out');
});
