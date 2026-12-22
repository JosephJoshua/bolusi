// The sidebar unfolds only the place on show; a section of another place shows once its place is
// opened, as a person would open it.
import { expect, type Page } from '@playwright/test';

/**
 * Opens a folded place (by its name in the sidebar) so its sections show; an open one stays. Waits
 * for the place first: right after a sign-in the sidebar may still be filling with what the person
 * may open.
 */
export async function openPlace(page: Page, place: string): Promise<void> {
  const sidebar = page.getByRole('navigation');
  const folded = sidebar
    .getByRole('button', { name: place, exact: true })
    .and(page.locator('[aria-expanded="false"]'));
  const open = sidebar.getByRole('group', { name: place, exact: true });
  await expect(folded.or(open)).toBeVisible();
  if (await folded.isVisible()) await folded.click();
}
