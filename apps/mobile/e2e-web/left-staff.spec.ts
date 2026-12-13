/**
 * Staff who leave: deactivating someone warns about store devices that have not synced since, and
 * what reached the server after they left waits in the owner's Perlu dicek as "Catatan karyawan
 * nonaktif", taken in or turned down. Screenshots go to `artifacts/left-staff/`.
 *
 * HONEST CEILING: a browser approximation over in-memory servers; the server's side is covered by
 * its integration tests (held-work, unsynced-devices).
 */
import type { Page } from '@playwright/test';

import { expect, sheetUp, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'left-staff', name);

test('deactivating someone names the store device that has not synced since', async ({ page }) => {
  await page.goto('/?screen=staff&state=unsynced');
  await page.getByTestId('staff-member-u-maria').click();
  await page.getByTestId('staff-deactivate').click();
  await sheetUp(page, 'staff-deactivate-confirm');
  const confirm = page.getByTestId('staff-deactivate-confirm.sheet');
  await expect(confirm).toContainText('Komputer kasir belum disinkronkan sejak');
  await expect(confirm).toContainText('Perlu dicek');
  await shoot(page, 'deactivate-unsynced');
});

test('without unsynced devices the confirm says only the consequence', async ({ page }) => {
  await page.goto('/?screen=staff&state=ready');
  await page.getByTestId('staff-member-u-maria').click();
  await page.getByTestId('staff-deactivate').click();
  await sheetUp(page, 'staff-deactivate-confirm');
  const confirm = page.getByTestId('staff-deactivate-confirm.sheet');
  await expect(confirm).toContainText('Karyawan ini tidak dapat masuk lagi');
  await expect(confirm).not.toContainText('belum disinkronkan');
});

async function openHeld(page: Page): Promise<void> {
  await page.goto('/?screen=repair&state=owner&held=1');
  await expect(page.getByTestId('attention.heldWork')).toBeVisible();
}

test('the owner reads a former cashier’s changes and takes them in', async ({ page }) => {
  await openHeld(page);
  const row = page.getByTestId('attention.heldWork.00000000-0000-4000-8000-0000000000a1');
  await expect(row).toContainText('Selfina Ayomi');
  await expect(row).toContainText('5 catatan');
  await shoot(page, 'attention-held');

  await row.click();
  await sheetUp(page, 'attention.heldWork.open');
  const changes = page.getByTestId('attention.heldWork.open.changes');
  await expect(changes).toContainText('Servisan diterima');
  await expect(changes).toContainText('Pembayaran');
  await expect(changes).toContainText('K7Q-0031');
  await expect(changes).toContainText('LCD Samsung A14\u00A0×\u00A01');
  await expect(changes).toContainText('150.000');
  await shoot(page, 'attention-held-open');

  await page.getByTestId('attention.heldWork.accept').click();
  await expect(row).toHaveCount(0);
  await expect(page.getByTestId('attention.toast')).toContainText('Selfina Ayomi');
  await shoot(page, 'attention-held-accepted');
});

test('turning the changes down asks first', async ({ page }) => {
  await openHeld(page);
  await page.getByTestId('attention.heldWork.00000000-0000-4000-8000-0000000000a1').click();
  await sheetUp(page, 'attention.heldWork.open');
  await page.getByTestId('attention.heldWork.decline').click();
  await sheetUp(page, 'attention.heldWork.declineAsk');
  await shoot(page, 'attention-held-decline-ask');
  await page.getByTestId('attention.heldWork.declineAsk.confirm').click();
  await expect(
    page.getByTestId('attention.heldWork.00000000-0000-4000-8000-0000000000a1'),
  ).toHaveCount(0);
});

test('a sale made before the owner changed a cashier’s role waits beside a leaver’s work', async ({
  page,
}) => {
  await openHeld(page);
  const row = page.getByTestId('attention.heldWork.00000000-0000-4000-8000-0000000000a2');
  await expect(row).toContainText('Maria Kambu');
  await expect(row).toContainText('Jabatan diubah');
  await shoot(page, 'attention-held-roles');
  await row.click();
  await sheetUp(page, 'attention.heldWork.open');
  await expect(page.getByTestId('attention.heldWork.open')).toContainText(
    'sebelum jabatannya diubah',
  );
  await shoot(page, 'attention-held-roles-open');
});
