// The sidebar unfolds only the place on show; a section of another place shows once its place is
// opened, as a person would open it.
import { expect, type Locator, type Page } from '@playwright/test';

/** The sidebar's button for a place or section, by its name; what waits there may follow the name. */
export function navButton(page: Page, name: string): Locator {
  return page
    .getByRole('navigation')
    .getByRole('button', { name: new RegExp(`^${name}(,? \\d.*)?$`) });
}

/**
 * Opens a folded place (by its name in the sidebar) so its sections show; an open one stays. Waits
 * for the place first: right after a sign-in the sidebar may still be filling with what the person
 * may open.
 */
export async function openPlace(page: Page, place: string): Promise<void> {
  const folded = navButton(page, place).and(page.locator('[aria-expanded="false"]'));
  const open = page.getByRole('navigation').getByRole('group', { name: place, exact: true });
  await expect(folded.or(open)).toBeVisible();
  if (await folded.isVisible()) await folded.click();
}

/** The board after a start or a sign-in: a Kasir or Teknisi opens on Mulai and goes from there. */
export async function toBoard(page: Page): Promise<void> {
  const board = page.getByTestId('repair.desk.board');
  const start = page.getByTestId('repair.desk.start');
  await board.or(start).first().waitFor();
  if (await start.isVisible()) await page.getByTestId('nav.repair').click();
  await board.waitFor();
}

/** Opens one of a list's views, from under "Lainnya" where it waits there; the board's unless told. */
export async function openView(
  page: Page,
  view: string,
  views = 'repair.desk.board.views',
): Promise<void> {
  const tab = page.getByTestId(`${views}.${view}`);
  const more = page.getByTestId(`${views}.more`);
  await more.waitFor();
  if (!(await tab.isVisible())) await more.click();
  await tab.click();
}

/**
 * Searches Barang and opens the item found first. The list narrows a moment after the typing, and a
 * press while the rows still move opens nothing, so this waits for the item to reach the top.
 */
export async function openFoundItem(page: Page, search: string, name: RegExp): Promise<void> {
  await page.getByTestId('inventory.desk.search').fill(search);
  const top = page.getByTestId('inventory.desk.parts').getByRole('row').nth(1);
  await expect(top).toContainText(name);
  await top.click();
}
