// The Gaji table names a kasbon paid back past what was owed "Lebih bayar", not a minus amount
// under "Sisa kasbon".
import { initI18n } from '@bolusi/i18n';
import idPayCatalog from '@bolusi/modules/pay/i18n/id.json';
import enPayCatalog from '@bolusi/modules/pay/i18n/en.json';
import { registerPayCatalog } from '@bolusi/modules/pay/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { App } from '../src/renderer/App.js';
import { onBoard, openPlace } from './desk.js';

beforeEach(() => {
  window.localStorage.clear();
  initI18n({ locale: 'id' });
  registerPayCatalog({ id: idPayCatalog, en: enPayCatalog });
});
afterEach(() => cleanup());

it('shows a kasbon paid back past its balance as Lebih bayar, in a plus amount', async () => {
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
  await onBoard();
  // Yosua owns the store and reads every person's pay.
  fireEvent.pointerDown(screen.getByTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Yosua Wonda' }));
  await onBoard();
  await openPlace('Tim');
  fireEvent.click(await screen.findByRole('button', { name: 'Gaji' }));
  // Budi's kasbon (demo) was written off, then he paid part of it back in cash.
  const over = await screen.findByTestId('pay.desk.table.overpaid.u-budi', {}, { timeout: 5000 });
  expect(over.textContent).toContain('Lebih bayar');
  expect(over.textContent).not.toMatch(/[-−]Rp/);
}, 20_000);
