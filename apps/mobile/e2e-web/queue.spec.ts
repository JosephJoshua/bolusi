/**
 * The technician queue on the phone over the demo: a customer waiting in the store ("Ditunggu di toko"),
 * "Per teknisi", "Keahlian teknisi", the waiting switch and suggested technician at intake, and a
 * technician's "Ambil servisan berikutnya". Screenshots go to `artifacts/<project>/queue/`.
 *
 * HONEST CEILING: a browser approximation of the phone; the rules are unit tested
 * (packages/modules/test/repair-queue.test.ts).
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'queue', name);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();
const fill = (page: Page, testID: string, text: string) =>
  page.getByTestId(`${testID}.field`).first().fill(text);

test('the board marks a customer waiting, and "Per teknisi" shows each one’s work', async ({
  page,
}) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'repair.board.views.active');
  await expect(page.getByTestId('repair.board.row.t-1')).toContainText('Ditunggu di toko');
  await shoot(page, 'board-waiting');

  await tap(page, 'repair.board.team');
  const sheet = page.getByTestId('repair.board.teamSheet');
  await expect(sheet).toContainText('Per teknisi');
  await expect(sheet).toContainText('Budi Santoso');
  await shoot(page, 'per-technician');
  await sheet
    .getByTestId(/^repair\.board\.teamSheet\.ticket\./)
    .first()
    .click();
  await expect(page.getByTestId('repair.ticket')).toBeVisible();
});

test('an owner narrows which repairs a technician does', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await tap(page, 'ui.avatarButton');
  await tap(page, 'shell-open-settings');
  await tap(page, 'settings-section-repair');
  await tap(page, 'settings-technician-skills');
  const screen = page.getByTestId('repair.skills');
  await expect(screen).toContainText('Keahlian teknisi');
  await shoot(page, 'skills');

  await tap(page, 'repair.skills.row.u-budi.all');
  // None ticked yet: saving waits and says for whom.
  await expect(screen).toContainText('Pilih minimal satu servis untuk Budi Santoso.');
  await tap(page, 'repair.skills.row.u-budi.types.screen');
  await tap(page, 'repair.skills.row.u-budi.types.battery');
  await shoot(page, 'skills-narrowed');
  await tap(page, 'repair.skills.primary');
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'Keahlian teknisi disimpan.',
  );
});

test('intake asks whether the customer waits and suggests a technician', async ({ page }) => {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await tap(page, 'repair.board.newIntake');
  await fill(page, 'repair.intake.customer.name', 'Ester Mandacan');
  await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.device.brandChoice.Samsung');
  await fill(page, 'repair.intake.device.model', 'Galaxy A12');
  await tap(page, 'repair.intake.primary');
  await fill(page, 'repair.intake.condition.complaint', 'Tidak bisa menyala');
  await tap(page, 'repair.intake.condition.repairType.noPower');
  await tap(page, 'repair.intake.condition.restOk');
  await tap(page, 'repair.intake.primary');
  for (let shot = 0; shot < 6; shot += 1) await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.primary');

  const waiting = page.getByTestId('repair.intake.price.waiting').first();
  await waiting.scrollIntoViewIfNeeded();
  await waiting.click();
  await expect(page.getByTestId('repair.intake.price.suggested').first()).toContainText(
    'servisan aktif',
  );
  await page.getByTestId('repair.intake.price.suggested').first().scrollIntoViewIfNeeded();
  await shoot(page, 'intake-queue');
});

test('a technician takes the next job, the one whose customer waits', async ({ page }) => {
  await page.goto('/?screen=repair&state=technician');
  await toServisan(page);
  const take = page.getByTestId('repair.board.takeNext').first();
  await expect(take).toHaveText('Ambil servisan berikutnya');
  await shoot(page, 'take-next');
  await take.click();
  await expect(page.getByTestId('toast').filter({ visible: true })).toContainText(
    'K7Q-0012 jadi tugas Anda',
  );
  await expect(page.getByTestId('repair.ticket')).toContainText('Menunggu di toko');
  await shoot(page, 'taken');
});
