import type { Locator, Page } from '@playwright/test';

/** One kind of Perlu dicek, picked from "Pilih jenis", or its tab while it is open. */
export async function openAttentionKind(page: Page, name: RegExp): Promise<Locator> {
  const tab = page.getByRole('tab', { name });
  await page.getByTestId('repair.desk.attention.tabs').waitFor();
  if ((await tab.count()) === 0) {
    await page.getByTestId('repair.desk.attention.tabs.more').click();
    await page.getByRole('menuitem', { name }).click();
  } else await tab.click();
  return tab;
}
