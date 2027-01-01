import { fireEvent, screen, waitFor } from '@testing-library/react';

/** Picks one kind of Perlu dicek, from "Pilih jenis", or its tab while it is open. */
export async function pickAttentionKind(name: RegExp): Promise<void> {
  const place = await waitFor(() => {
    const found =
      screen.queryByRole('tab', { name }) ??
      screen.queryByTestId('repair.desk.attention.tabs.more');
    if (found === null) throw new Error('Perlu dicek shows no kinds yet');
    return found;
  });
  if (place.getAttribute('role') === 'tab') {
    fireEvent.click(place);
    return;
  }
  fireEvent.pointerDown(place, { button: 0, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
}
