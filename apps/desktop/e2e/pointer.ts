// Moving the pointer off what it hovers, as a hand does: across the page, not in one jump. A tooltip
// closes once the pointer has left it and its trigger, and Radix checks that on the moves after the
// pointer leaves; a single jump is the only move, so the tooltip it left stays open.
import type { Page } from '@playwright/test';

/** Moves the pointer to the window's top-left corner in steps, closing any hover tooltip. */
export async function pointerAway(page: Page): Promise<void> {
  await page.mouse.move(0, 0, { steps: 8 });
}
