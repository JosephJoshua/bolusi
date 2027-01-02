import type { Page } from '@playwright/test';

/** Presses "Paket" or "Isi dari pesan" at Jual: in the header, or behind "Lainnya" in a narrow window. */
export async function openSellWay(page: Page, way: 'Paket' | 'Isi dari pesan'): Promise<void> {
  const ways = page.getByTestId('sales.desk.sell.ways');
  await page.getByTestId('sales.desk.sell.search').waitFor();
  if (await ways.isVisible()) {
    await ways.click();
    await page.getByRole('menuitem', { name: way }).click();
    return;
  }
  await page
    .getByTestId(way === 'Paket' ? 'sales.desk.sell.paketsOpen' : 'sales.desk.sell.orderOpen')
    .click();
}
