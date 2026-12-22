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
  // The sidebar is drawn a moment after someone signs in: looked at sooner, nothing seems folded.
  await navButton(page, place).first().waitFor();
  const folded = navButton(page, place).and(page.locator('[aria-expanded="false"]'));
  if ((await folded.count()) > 0) await folded.click();
}
