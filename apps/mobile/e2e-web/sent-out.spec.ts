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
  await page.getByRole('button', { name: 'Kirim ke teknisi luar' }).click();
  await shoot(page, '02-empty');
  await page.getByTestId('repair.sendOut.name.field').fill('Pak Budi, Sinar Cell');
  await page.getByTestId('repair.sendOut.phone.field').fill('0812-3456-7890');
  await tap(page, 'repair.sendOut.photo');
  await page.getByTestId('repair.sendOut.note.field').fill('Ganti IC, janji selesai Jumat');
  await shoot(page, '03-filled');
  await tap(page, SUBMIT);
  await expect(page.getByText('HP sudah di teknisi luar.').last()).toBeVisible();
  await expect(page.getByText('Pak Budi, Sinar Cell').first()).toBeVisible();
  await expect(page.getByText('Selesai diperbaiki')).toHaveCount(0);
  await page.waitForTimeout(400);
  await shoot(page, '04-ticket-outside');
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
  await page.getByRole('button', { name: 'Kirim ke teknisi luar' }).click();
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
  await page.getByRole('button', { name: 'Kirim ke teknisi luar' }).click();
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
  await readKind(page, 'outsidePay', 'Teknisi luar');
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
  await expect(page.getByTestId('money.move.primary')).toHaveCount(0);
  await tap(page, 'shell-tabs.attention');
  await readKind(page, 'outsidePay', 'Teknisi luar');
  await expect(row).toContainText('150.000');
  await row.click();
  await expect(paid).toContainText('Kurang');
  await job.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shoot(page, '15-part-paid');
});
