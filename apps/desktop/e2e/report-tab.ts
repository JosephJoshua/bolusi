import type { Page } from '@playwright/test';

/** Opens one of Laporan's reports: its tab, or its line in "Laporan lainnya" while it waits there. */
export async function openReport(page: Page, name: string): Promise<void> {
  await page.getByTestId('desktop.reports.tabs').waitFor();
  const tab = page.getByRole('tab', { name, exact: true });
  if (await tab.isVisible()) {
    await tab.click();
    return;
  }
  await page.getByRole('button', { name: 'Laporan lainnya' }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}
