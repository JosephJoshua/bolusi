// Shared steps for the PC tests: after a sign-in, the board. Whoever answers requests opens on
// Perlu dicek (Beranda's first section for owners), other owners on Beranda, so the tests that work
// the board go there through the sidebar, as the person would.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';

export async function onBoard(): Promise<void> {
  await waitFor(() => {
    if (
      screen.queryByTestId('repair.desk.board') === null &&
      screen.queryByTestId('repair.desk.attention') === null &&
      screen.queryByTestId('desktop.beranda') === null &&
      screen.queryByTestId('repair.desk.start') === null
    )
      throw new Error('neither the board, Mulai, Perlu dicek nor Beranda is showing');
  });
  if (screen.queryByTestId('repair.desk.board') === null)
    fireEvent.click(screen.getByTestId('nav.repair'));
  await screen.findByTestId('repair.desk.board');
}

/** The sidebar's name for a place or section; what waits there may follow it ("Servisan, 2 janji"). */
const navName = (name: string): RegExp => new RegExp(`^${name}(,? \\d.*)?$`);

/** The sidebar's button for a place or section. */
export function navButton(name: string): HTMLElement {
  return within(screen.getByTestId('nav.sidebar')).getByRole('button', { name: navName(name) });
}

/**
 * Opens a folded place in the sidebar (by its name) so its sections show, as a person would before
 * picking one; an open place stays as it is.
 */
export async function openPlace(name: string): Promise<void> {
  await screen.findByTestId('nav.sidebar');
  const folded = screen
    .queryAllByRole('button', { name: navName(name) })
    .find((button) => button.getAttribute('aria-expanded') === 'false');
  if (folded !== undefined) fireEvent.click(folded);
}

/** A list's view, from under "Lainnya" where it waits there. */
export async function viewTab(views: string, view: string): Promise<HTMLElement> {
  const row = await screen.findByTestId(views);
  const inRow = within(row).queryByTestId(`${views}.${view}`);
  if (inRow !== null) return inRow;
  fireEvent.keyDown(screen.getByTestId(`${views}.more`), { key: 'Enter' });
  return screen.findByTestId(`${views}.${view}`);
}
