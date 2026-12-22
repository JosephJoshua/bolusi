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

/** A second drawer every role uses, added from Beranda the way an owner does it; ends on Kas. */
export async function addDrawer(page: Page, name: string): Promise<void> {
  const tap = (testID: string) => page.getByTestId(testID).first().click();
  await expect(page.getByTestId('shell-tabs.kas').first()).toBeVisible();
  await tap('ui.avatarButton');
  await tap('shell-open-settings');
  await tap('settings-payment-methods');
  await tap('money.methods.addDrawer');
  await page.getByTestId('money.drawerForm.name.field').fill(name);
  await tap('money.drawerForm.primary');
  await expect(page.getByText(`${name} disimpan.`)).toBeVisible();
  const kasTab = page.getByTestId('shell-tabs.kas');
  for (let step = 0; step < 3 && !(await kasTab.isVisible()); step += 1) {
    await page.getByRole('button', { name: 'Kembali' }).first().click();
  }
  await kasTab.click();
}
