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
