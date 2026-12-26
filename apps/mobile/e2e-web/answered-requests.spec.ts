/**
 * The answer to a request, on the phone: the owner answers a cashier's request, and the cashier is
 * told in whatever place they are, with its servisan a tap away. Screenshots go to
 * `artifacts/answered-requests/`.
 */
import type { Page } from '@playwright/test';

import { expect, shoot as check, test } from './qa';

const shoot = (page: Page, name: string) => check(page, 'answered-requests', name);

/** The owner answers the cashier's waiting request, as a pull would bring it in. */
async function ownerAnswers(page: Page, approve: boolean, note?: string): Promise<void> {
  await page.evaluate(
    ([yes, words]) =>
      (
        window as unknown as Record<
          string,
          { answer: (approve: boolean, note?: string) => Promise<void> }
        >
      )['__repairDemoColleague']!.answer(yes, words),
    [approve, note] as const,
  );
}

test.beforeEach(async ({ page }) => {
  await page.goto('/?screen=repair&state=counter');
  await page.getByTestId('shell-tabs.sell').click();
});

test('whoever asked is told the answer, and Lihat opens the servisan', async ({ page }) => {
  await ownerAnswers(page, true);
  const toast = page.getByTestId('toast').filter({ visible: true });
  await expect(toast).toContainText('Disetujui: Diskon');
  await shoot(page, 'told');
  // Another place: still there to read.
  await page.getByTestId('shell-tabs.repair').filter({ visible: true }).click();
  await expect(toast).toBeVisible();
  await shoot(page, 'told-elsewhere');
  await page.getByTestId('toast.action').filter({ visible: true }).click();
  await expect(page.getByTestId('repair.ticket')).toBeVisible();
  await expect(toast).toHaveCount(0);
  await shoot(page, 'opened');
});

test('a refusal says why, in the owner’s words', async ({ page }) => {
  await ownerAnswers(
    page,
    false,
    'Sudah dapat diskon minggu lalu, tawarkan bonus pelindung layar saja',
  );
  const toast = page.getByTestId('toast').filter({ visible: true });
  await expect(toast).toContainText('Ditolak: Diskon');
  await expect(toast).toContainText('pelindung layar');
  await shoot(page, 'refused');
});
