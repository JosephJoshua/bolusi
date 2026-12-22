// The demo shell after a sign-in: a Kasir or Teknisi opens on Mulai and whoever answers requests
// (owners, Manajer) on Perlu dicek, so a spec about the board goes to Servisan through the tabs, as
// the person would.
import { expect, type Page } from '@playwright/test';

export async function toServisan(page: Page): Promise<void> {
  const start = page.getByTestId('repair.start');
  const attention = page.getByTestId('attention');
  const board = page.getByTestId('repair.board');
  await expect(board.or(attention).or(start).filter({ visible: true }).first()).toBeVisible();
  if ((await start.isVisible()) || (await attention.isVisible()))
    await page.getByTestId('shell-tabs.repair').first().click();
  await expect(board).toBeVisible();
}

/** Reads one kind of Perlu dicek alone, picked by its pill as the person would. */
export async function readKind(page: Page, kind: string, title: string): Promise<void> {
  const pill = page.getByTestId(`attention.kinds.${kind}`);
  await expect(pill).toContainText(title);
  await pill.click();
}
