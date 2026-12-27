// Absen masuk asked after a PIN: whoever opens the PC with their PIN and has not clocked in today
// is asked once a day, and the answer opens Absen; a session the PC kept is not asked.
import { initI18n } from '@bolusi/i18n';
import idPayCatalog from '@bolusi/modules/pay/i18n/id.json';
import enPayCatalog from '@bolusi/modules/pay/i18n/en.json';
import { noteSignIn, registerPayCatalog } from '@bolusi/modules/pay/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { App } from '../src/renderer/App.js';
import { onBoard } from './desk.js';

beforeEach(() => {
  window.localStorage.clear();
  initI18n({ locale: 'id' });
  registerPayCatalog({ id: idPayCatalog, en: enPayCatalog });
});
afterEach(() => cleanup());

async function switchTo(name: string): Promise<void> {
  fireEvent.pointerDown(screen.getByTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
  await onBoard();
}

it('asks once a day whoever signed in with a PIN and has not clocked in, and opens Absen', async () => {
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
  await onBoard();
  // The session the PC started with was not opened by a PIN here: nobody is asked.
  expect(screen.queryByTestId('pay.desk.clockAsk')).toBeNull();

  // Yosua owns the store and sets the attendance rules: his PIN opens the PC, he is not asked.
  noteSignIn('u-yosua');
  await switchTo('Yosua Wonda');
  expect(screen.queryByTestId('pay.desk.clockAsk')).toBeNull();

  // Siti has not clocked in today (demo); her PIN opens the PC.
  noteSignIn('u-siti');
  await switchTo('Siti Rahayu');
  const ask = await screen.findByTestId('pay.desk.clockAsk');
  expect(ask.textContent).toContain('Belum absen hari ini');
  fireEvent.click(within(ask).getByRole('button', { name: 'Absen masuk' }));
  const clock = await screen.findByTestId('pay.desk.clock');
  fireEvent.keyDown(clock, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByTestId('pay.desk.clock')).toBeNull());

  // Asked once a day: back to her later, nothing more.
  await switchTo('Andi Pratama');
  await switchTo('Siti Rahayu');
  expect(screen.queryByTestId('pay.desk.clockAsk')).toBeNull();

  // Mulai keeps saying so, with the way to Absen, until she has clocked in.
  fireEvent.click(screen.getByTestId('nav.start'));
  fireEvent.click(await screen.findByTestId('pay.desk.clockReminder'));
  await screen.findByTestId('pay.desk.clock');
  // The whole app switches people four times: as the other whole-app tests, past the 5 s default.
}, 20_000);
