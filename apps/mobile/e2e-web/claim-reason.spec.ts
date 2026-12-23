/**
 * Why a phone came back under warranty, driven through the real phone screens in a browser over the
 * in-memory demo: the reason a claim's finish asks for, which part failed, the claim's page and its
 * correction, and the row in Perlu dicek when the part is not in Rusak. A screenshot per step into
 * `artifacts/claim-reason/`, each checked against the design guide.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';
import { readKind, toServisan } from './shell.js';

const shoot = (page: Page, name: string) => check(page, 'claim-reason', name);
const tap = (page: Page, testID: string) => page.getByTestId(testID).first().click();

/** An LCD taken for Yakob's phone, which comes back under warranty and is being worked on. */
async function claimInWork(page: Page): Promise<void> {
  await page.goto('/?screen=repair&state=owner');
  await toServisan(page);
  await page.getByTestId('repair.board.search.field').fill('K7Q-0005');
  await tap(page, 'repair.board.row.t-8');
  await tap(page, 'repair.ticket.more.open');
  await page.getByRole('button', { name: 'Ambil sparepart' }).click();
  await page
    .locator('[data-testid^="inventory.take.choice."]')
    .filter({ hasText: 'LCD Xiaomi' })
    .first()
    .click();
  await page.getByText('Ambil sparepart', { exact: true }).last().click();
  await tap(page, 'repair.ticket.action.warrantyClaim');
  await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.intake.primary');
  await page.getByTestId('repair.intake.condition.complaint.field').fill('Layar berkedip lagi');
  await tap(page, 'repair.intake.condition.restOk');
  await tap(page, 'repair.intake.primary');
  for (let shot = 0; shot < 6; shot += 1) await tap(page, 'repair.intake.primary');
  for (let step = 0; step < 3; step += 1) await tap(page, 'repair.intake.primary');
  await tap(page, 'repair.print.back');
  await tap(page, 'repair.ticket.action.start');
  await tap(page, 'repair.work.before.take');
  await tap(page, 'repair.work.before.primary');
}

test('finishing a claim asks why the phone came back, and an owner puts it right', async ({
  page,
}) => {
  await claimInWork(page);
  await tap(page, 'repair.ticket.action.markRepaired');
  await expect(page.getByText('Pilih alasannya terlebih dahulu.').first()).toBeVisible();
  await shoot(page, '01-finish-empty');
  await tap(page, 'repair.work.after.claimReason.part');
  // The one part the earlier repair took is picked already, so only the photo is left.
  const parts = page.getByTestId('repair.work.after.claimReason.parts');
  await expect(parts).toContainText('LCD');
  await expect(page.getByText('Ambil minimal satu foto terlebih dahulu.').first()).toBeVisible();
  await shoot(page, '02-finish-part');
  await parts.scrollIntoViewIfNeeded();
  await tap(page, 'repair.work.after.take');
  await shoot(page, '03-finish-ready');
  await tap(page, 'repair.work.after.primary');

  const reason = page.getByTestId('repair.ticket.claimReason');
  await expect(reason).toContainText('Sparepart rusak');
  await reason.scrollIntoViewIfNeeded();
  await shoot(page, '04-claim-page');
  await tap(page, 'repair.ticket.action.claimReason');
  await shoot(page, '05-change');
  await page.setViewportSize({ width: 1280, height: 800 });
  await shoot(page, '05-change-tablet');
  await page.setViewportSize({ width: 360, height: 780 });
  await tap(page, 'repair.claimReason.pick.work');
  await tap(page, 'repair.claimReason.primary');
  await expect(reason).toContainText('Pengerjaan kurang baik');
  await shoot(page, '06-changed');
});

test('a failed part not in Rusak waits in Perlu dicek', async ({ page }) => {
  await claimInWork(page);
  await tap(page, 'repair.ticket.action.markRepaired');
  await tap(page, 'repair.work.after.claimReason.part');
  await tap(page, 'repair.work.after.take');
  await tap(page, 'repair.work.after.primary');
  await expect(page.getByTestId('repair.ticket.claimReason')).toBeVisible();
  await page.getByRole('button', { name: 'Kembali', exact: true }).first().click();
  await tap(page, 'shell-tabs.attention');
  await readKind(page, 'claimPart', 'Belum masuk Rusak');
  await shoot(page, '07-attention');
  await page.locator('[data-testid^="attention.claimPart."]').first().click();
  await shoot(page, '08-attention-open');
});
