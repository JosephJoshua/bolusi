// The sidebar unfolds only the place on show; a section of another place shows once its place is
// opened, as a person would open it.
import type { Page } from '@playwright/test';

/** Opens a folded place (by its name in the sidebar) so its sections show; an open one stays. */
export async function openPlace(page: Page, place: string): Promise<void> {
  const folded = page
    .getByRole('navigation')
    .getByRole('button', { name: place, exact: true })
    .and(page.locator('[aria-expanded="false"]'));
  if ((await folded.count()) > 0) await folded.click();
}
