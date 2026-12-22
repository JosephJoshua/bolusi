// The sidebar unfolds only the place on show; a section of another place shows once its place is
// opened, as a person would open it.
import type { Locator, Page } from '@playwright/test';

/** The sidebar's button for a place or section, by its name; what waits there may follow the name. */
export function navButton(page: Page, name: string): Locator {
  return page
    .getByRole('navigation')
    .getByRole('button', { name: new RegExp(`^${name}(,? \\d.*)?$`) });
}

/** Opens a folded place (by its name in the sidebar) so its sections show; an open one stays. */
export async function openPlace(page: Page, place: string): Promise<void> {
  const folded = navButton(page, place).and(page.locator('[aria-expanded="false"]'));
  if ((await folded.count()) > 0) await folded.click();
}

/** The board after a start or a sign-in: a Kasir or Teknisi opens on Mulai and goes from there. */
export async function toBoard(page: Page): Promise<void> {
  const board = page.getByTestId('repair.desk.board');
  const start = page.getByTestId('repair.desk.start');
  await board.or(start).first().waitFor();
  if (await start.isVisible()) await page.getByTestId('nav.repair').click();
  await board.waitFor();
}
