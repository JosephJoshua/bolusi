/**
 * The accountant on the phone: Laporan's bookkeeping by whole months, nothing behind a figure, tax
 * read and not changed, and the jurnal as Excel. Screenshots go to `artifacts/accountant/`.
 */
import { expect, shoot as check, test } from './qa';
import { openReport } from './shell.js';

test('an accountant reads the books and changes nothing', async ({ page }) => {
  const shoot = async (name: string) => {
    // The report asked for has come, and is no longer the last one shown faded.
    await page.waitForTimeout(500);
    await check(page, 'accountant', name);
  };
  await page.goto('/?screen=repair&state=accountant');
  await expect(page.getByTestId('beranda-sections.profit')).toBeVisible();
  for (const hidden of ['summary', 'attention', 'ahead', 'sales', 'staff', 'money']) {
    await expect(page.getByTestId(`beranda-sections.${hidden}`)).toHaveCount(0);
  }
  await expect(page.locator('[data-testid^="reports-open-"]')).toHaveCount(0);
  await shoot('profit');

  await page.getByTestId('reports-period').first().click();
  await expect(page.getByTestId('reports-period-lastMonth')).toBeVisible();
  await expect(page.getByTestId('reports-period-last7')).toHaveCount(0);
  await shoot('periods');
  await page.getByTestId('reports-period-lastMonth').click();

  for (const report of ['months', 'balance', 'cashflow', 'accountant'] as const) {
    await openReport(page, report);
    await shoot(report);
  }
  await page.getByTestId('reports-journal-download').click();
  await expect(page.getByText(/disimpan di\sUnduhan/).first()).toBeVisible();

  await openReport(page, 'tax');
  const list = page.getByTestId('money.taxPayments');
  await expect(list).toBeVisible();
  await expect(list.locator('[data-testid$=".pay"]')).toHaveCount(0);
  await list.scrollIntoViewIfNeeded();
  await shoot('tax');
});
