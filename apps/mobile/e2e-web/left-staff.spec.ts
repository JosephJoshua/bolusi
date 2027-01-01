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
  await expect(confirm).toContainText('3 servisannya masuk');
  await expect(confirm).toContainText('320.000 yang disetor ke pemilik belum dikonfirmasi');
  await shoot(page, 'deactivate-unsynced');
});

test('without unsynced devices the confirm says only the consequence', async ({ page }) => {
  await page.goto('/?screen=staff&state=ready');
  await page.getByTestId('staff-member-u-maria').click();
  await page.getByTestId('staff-deactivate').click();
  await sheetUp(page, 'staff-deactivate-confirm');
  const confirm = page.getByTestId('staff-deactivate-confirm.sheet');
  await expect(confirm).toContainText('Karyawan ini tidak bisa masuk lagi');
  await expect(confirm).not.toContainText('belum disinkronkan sejak');
});

async function openHeld(page: Page): Promise<void> {
  await page.goto('/?screen=repair&state=owner&held=1');
  await expect(page.getByTestId('attention.heldWork')).toBeVisible();
}

test('the owner reads a former cashier’s changes and takes them in', async ({ page }) => {
  await openHeld(page);
  const row = page.getByTestId('attention.heldWork.00000000-0000-4000-8000-0000000000a1');
  await expect(row).toContainText('Selfina Ayomi');
  await expect(row).toContainText('5 perubahan');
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

test('moving someone to another store asks first, then takes them off the list', async ({
  page,
}) => {
  await page.goto('/?screen=staff&state=unsynced');
  await page.getByTestId('staff-member-u-maria').click();
  await page.getByTestId('staff-place-s-demo').click();
  await page.getByTestId('staff-place-st-demo-jayapura').click();
  await page.getByTestId('staff-places').scrollIntoViewIfNeeded();
  await shoot(page, 'move-places');
  await page.getByTestId('staff-edit-form-save').click();
  await sheetUp(page, 'staff-move-confirm');
  const confirm = page.getByTestId('staff-move-confirm.sheet');
  await expect(confirm).toContainText('Komputer kasir belum disinkronkan sejak');
  await expect(confirm).toContainText('Tidak bisa masuk lagi di Toko Sorong Kota');
  await shoot(page, 'move-confirm');
  // On a small phone the consequences scroll: the question and both buttons stay on screen.
  await page.setViewportSize({ width: 360, height: 640 });
  for (const part of ['title', 'confirm', 'cancel']) {
    await expect(page.getByTestId(`staff-move-confirm.${part}`)).toBeInViewport({ ratio: 1 });
  }
  await shoot(page, 'move-confirm-small');
  await page.getByTestId('staff-move-confirm.confirm').click();
  await expect(
    page.getByText('Maria Kogoya sekarang bekerja di Toko Jayapura Abepura.'),
  ).toBeVisible();
  await expect(page.getByTestId('staff-member-u-maria')).toHaveCount(0);
  await shoot(page, 'moved');
});

test('someone of another store is picked to work here too, not added again', async ({ page }) => {
  await page.goto('/?screen=staff&state=ready');
  await page.getByTestId('staff-add').click();
  await shoot(page, 'add-or-elsewhere');
  await page.getByTestId('staff-elsewhere').click();
  await expect(page.getByTestId('staff-elsewhere-u-demo-away-1')).toContainText('Toko Jayapura');
  await shoot(page, 'elsewhere');
  await page.getByTestId('staff-elsewhere-u-demo-away-1').click();
  await shoot(page, 'bring');
  // Leaving the store they come from says what they still hold there.
  await page.getByTestId('staff-place-st-demo-jayapura').click();
  await page.getByTestId('staff-edit-form-save').click();
  await sheetUp(page, 'staff-move-confirm');
  await expect(page.getByTestId('staff-move-confirm.sheet')).toContainText(
    'Di Toko Jayapura Abepura: 2 servisannya masuk',
  );
  await shoot(page, 'bring-leaves');
  await page.getByTestId('staff-move-confirm.cancel').click();
  await page.getByTestId('staff-place-st-demo-jayapura').click();
  await page.getByTestId('staff-edit-form-save').click();
  await expect(page.getByTestId('staff-member-u-demo-away-1')).toBeVisible();
  await shoot(page, 'brought');
});

test('someone who also works at stores this owner does not run is only looked at', async ({
  page,
}) => {
  await page.goto('/?screen=staff&state=elsewhere');
  await page.getByTestId('staff-member-u-maria').click();
  await expect(page.getByTestId('staff-read-only-page')).toContainText('Toko Manokwari');
  await shoot(page, 'read-only');

  await page.goto('/?screen=staff-pins&state=elsewhere');
  await page.getByTestId('staff-pin-target-u-ani').click();
  await expect(page.getByTestId('staff-pin-person')).toContainText('Toko Manokwari');
  await expect(page.getByTestId('staff-pin-reset')).toHaveCount(0);
  await shoot(page, 'pin-elsewhere');
});

test('leaving the form for a PIN with changes not saved asks first', async ({ page }) => {
  await page.goto('/?screen=staff&state=ready');
  await page.getByTestId('staff-member-u-petrus').click();
  await page.getByTestId('staff-edit-form-name.field').fill('Petrus Yikwa Jr');
  await page.getByTestId('staff-edit-make-pin').click();
  await sheetUp(page, 'staff-edit-form-discard');
  await shoot(page, 'discard-for-pin');
});
