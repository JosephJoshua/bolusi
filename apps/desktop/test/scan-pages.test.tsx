// A barcode scanner on the pages that look an item up: each code takes the place of the last one, and
// never presses the button the cursor is on.
import { initI18n } from '@bolusi/i18n';
import idApprovalsCatalog from '@bolusi/modules/approvals/i18n/id.json';
import enApprovalsCatalog from '@bolusi/modules/approvals/i18n/en.json';
import { registerApprovalsCatalog } from '@bolusi/modules/approvals/desktop';
import idInventoryCatalog from '@bolusi/modules/inventory/i18n/id.json';
import enInventoryCatalog from '@bolusi/modules/inventory/i18n/en.json';
import { registerInventoryCatalog } from '@bolusi/modules/inventory/desktop';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import { forgetShownQrs, registerMoneyCatalog } from '@bolusi/modules/money/desktop';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import { registerRepairCatalog } from '@bolusi/modules/repair/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { App } from '../src/renderer/App.js';
import { onBoard } from './desk.js';

beforeEach(() => {
  window.localStorage.clear();
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  registerApprovalsCatalog({ id: idApprovalsCatalog, en: enApprovalsCatalog });
  registerInventoryCatalog({ id: idInventoryCatalog, en: enInventoryCatalog });
});
afterEach(() => {
  cleanup();
  forgetShownQrs();
});

const byTestId = (id: string): HTMLElement => screen.getByTestId(id);
const field = (id: string): HTMLInputElement => byTestId(id) as HTMLInputElement;

let clock = 1_000;
/** A scanner's keys: into whatever has the cursor and what is selected there, then Enter. */
function scan(code: string): void {
  const target = document.activeElement ?? document.body;
  clock += 5_000;
  for (const key of [...code, 'Enter']) {
    const event = createEvent.keyDown(target, { key });
    Object.defineProperty(event, 'timeStamp', { value: (clock += 8) });
    const passed = fireEvent(target, event);
    if (!passed) continue;
    if (target instanceof HTMLInputElement && key !== 'Enter') {
      target.setRangeText(key, target.selectionStart ?? 0, target.selectionEnd ?? 0, 'end');
      fireEvent.input(target);
    } else if (target instanceof HTMLButtonElement && key === 'Enter') fireEvent.click(target);
  }
}

async function open(navs: readonly string[], ready: string): Promise<void> {
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
  await onBoard();
  for (const nav of navs) fireEvent.click(await screen.findByTestId(nav));
  await screen.findByTestId(ready);
}

/** Two scans in a row; the search holds each code alone, selected for the next. */
async function scansTwice(search: string): Promise<void> {
  for (const code of ['6941059648208', '8991234567890']) {
    scan(code);
    await waitFor(() => expect(field(search).value).toBe(code));
    await waitFor(() =>
      expect([field(search).selectionStart, field(search).selectionEnd]).toEqual([0, code.length]),
    );
  }
}

it('Cek harga looks up each code scanned, with the cursor in the search or on a button', async () => {
  const search = 'inventory.desk.priceCheck.search';
  await open(['nav.sell', 'nav.priceCheck'], search);
  byTestId(search).focus();
  await scansTwice(search);
  screen.getByRole('button', { name: 'Menu akun' }).focus();
  scan('6941059648208');
  await waitFor(() => expect(field(search).value).toBe('6941059648208'));
  expect(screen.queryByRole('menu')).toBeNull();
});

it('Barang opens the item each code scanned names', async () => {
  const search = 'inventory.desk.search';
  await open(['nav.parts'], 'inventory.desk.table');
  byTestId(search).focus();
  await scansTwice(search);
  screen.getByRole('button', { name: 'Menu akun' }).focus();
  scan('6941059648208');
  await waitFor(() => expect(byTestId('inventory.desk.part.code').textContent).toContain('BN54'));
  expect(field(search).value).toBe('6941059648208');
});

it('a page that takes no scans opens the item a code names, and searches one that names none', async () => {
  await open(['nav.kas'], 'money.desk.kas');
  scan('6941059648208');
  await waitFor(() => expect(byTestId('inventory.desk.part.code').textContent).toContain('BN54'));
  fireEvent.click(byTestId('nav.kas'));
  await screen.findByTestId('money.desk.kas');
  scan('6941059648209');
  await waitFor(() => expect(field('everywhere.field').value).toBe('6941059648209'));
});

it('a field being typed in keeps a scan', async () => {
  await open([], 'repair.desk.board.newIntake');
  byTestId('repair.desk.board.search').focus();
  scan('6941059648209');
  // The search would open only once the code has been looked up.
  await expect(screen.findByTestId('everywhere.field', {}, { timeout: 1_000 })).rejects.toThrow();
});

it('a number typed after "/" stays in the search the key went to', async () => {
  await open([], 'repair.desk.board.newIntake');
  const search = byTestId('repair.desk.board.search');
  let at = 90_000;
  for (const key of ['/', ...'6941059648209', 'Enter']) {
    const target = document.activeElement ?? document.body;
    const event = createEvent.keyDown(target, { key });
    Object.defineProperty(event, 'timeStamp', { value: (at += 8) });
    fireEvent(target, event);
    if (key === '/') expect(document.activeElement).toBe(search);
  }
  await expect(screen.findByTestId('everywhere.field', {}, { timeout: 1_000 })).rejects.toThrow();
});
