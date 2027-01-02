// Supplier returns on the PC over the demo: the Retur table, a return still with the supplier and
// recording what came of it, and sending parts back from Rusak with a reason. The rules are the
// module's; these check the PC asks for and shows the right things.
import { initI18n } from '@bolusi/i18n';
import idApprovalsCatalog from '@bolusi/modules/approvals/i18n/id.json';
import enApprovalsCatalog from '@bolusi/modules/approvals/i18n/en.json';
import { registerApprovalsCatalog } from '@bolusi/modules/approvals/desktop';
import idInventoryCatalog from '@bolusi/modules/inventory/i18n/id.json';
import enInventoryCatalog from '@bolusi/modules/inventory/i18n/en.json';
import { registerInventoryCatalog } from '@bolusi/modules/inventory/desktop';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import { registerMoneyCatalog } from '@bolusi/modules/money/desktop';
import idPurchasingCatalog from '@bolusi/modules/purchasing/i18n/id.json';
import enPurchasingCatalog from '@bolusi/modules/purchasing/i18n/en.json';
import { registerPurchasingCatalog } from '@bolusi/modules/purchasing/desktop';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import { registerRepairCatalog } from '@bolusi/modules/repair/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { App } from '../src/renderer/App.js';

import { onBoard, openPlace } from './desk.js';

beforeEach(() => {
  window.localStorage.clear();
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  registerApprovalsCatalog({ id: idApprovalsCatalog, en: enApprovalsCatalog });
  registerInventoryCatalog({ id: idInventoryCatalog, en: enInventoryCatalog });
  registerPurchasingCatalog({ id: idPurchasingCatalog, en: enPurchasingCatalog });
});
afterEach(() => {
  cleanup();
});

const byTestId = (id: string): HTMLElement => screen.getByTestId(id);
const OWNER = 'Andi Pratama';

async function renderApp(as?: string): Promise<void> {
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
  await onBoard();
  if (as !== undefined) await switchTo(as);
}

async function switchTo(name: string): Promise<void> {
  fireEvent.pointerDown(byTestId('desktop.person'), { button: 0, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
  await onBoard();
}

async function openBuying(): Promise<void> {
  await openPlace('Barang');
  fireEvent.click(await screen.findByRole('button', { name: 'Belanja' }));
  await screen.findByTestId('purchasing.desk.table');
}

async function openReturns(): Promise<void> {
  await openBuying();
  const tab = byTestId('purchasing.desk.views.returns');
  fireEvent.mouseDown(tab, { button: 0 });
  fireEvent.click(tab);
  await screen.findByTestId('purchasing.desk.returns');
}

/** The Retur table's row that names `text`. */
async function returnWith(text: string): Promise<HTMLElement> {
  const table = byTestId('purchasing.desk.returns');
  const [cell] = await within(table).findAllByText(text, {}, { timeout: 5000 });
  return cell!.closest('[role="row"]') as HTMLElement;
}

describe('supplier returns on the PC', () => {
  it('records what came of a return still with the supplier', async () => {
    await renderApp(OWNER);
    await openReturns();
    expect(await returnWith('Selesai')).toBeTruthy();
    fireEvent.click(await returnWith('Di supplier'));
    const pane = await screen.findByTestId('purchasing.desk.return');
    expect(within(pane).getByText('Alasan: Layar bergaris dari pabrik')).toBeTruthy();
    expect(byTestId('purchasing.desk.return.history').textContent).toContain('Diganti');

    fireEvent.click(byTestId('purchasing.desk.return.settle'));
    await screen.findByTestId('purchasing.desk.returnSettle');
    expect(byTestId('purchasing.desk.returnSettle.submit')).toHaveProperty('disabled', true);
    fireEvent.click(byTestId('purchasing.desk.returnSettle.outcome.refused'));
    expect(byTestId('purchasing.desk.returnSettle.hint').textContent).toContain('tempat asalnya');
    fireEvent.click(byTestId('purchasing.desk.returnSettle.outcome.credited'));
    expect(byTestId('purchasing.desk.returnSettle.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('purchasing.desk.returnSettle.amount'), {
      target: { value: '250000' },
    });
    fireEvent.click(byTestId('purchasing.desk.returnSettle.submit'));
    await waitFor(() => expect(screen.queryByTestId('purchasing.desk.returnSettle')).toBeNull());

    await waitFor(() =>
      expect(byTestId('purchasing.desk.return.stage').textContent).toBe('Selesai'),
    );
    expect(screen.queryByTestId('purchasing.desk.return.settle')).toBeNull();
    expect(byTestId('purchasing.desk.return.history').textContent).toContain('250.000');

    // The credit note was wrong: voided with why, the parts are out at the supplier again.
    const history = byTestId('purchasing.desk.return.history');
    const voidButton = history.querySelector('[data-testid^="purchasing.desk.return.voidCredit."]');
    fireEvent.click(voidButton as HTMLElement);
    await screen.findByTestId('purchasing.desk.voidCredit');
    expect(byTestId('purchasing.desk.voidCredit.submit')).toHaveProperty('disabled', true);
    fireEvent.change(byTestId('purchasing.desk.voidCredit.reason'), {
      target: { value: 'Nominal salah ketik' },
    });
    fireEvent.click(byTestId('purchasing.desk.voidCredit.submit'));
    await waitFor(() => expect(screen.queryByTestId('purchasing.desk.voidCredit')).toBeNull());
    await waitFor(() =>
      expect(byTestId('purchasing.desk.return.stage').textContent).toBe('Di supplier'),
    );
    expect(byTestId('purchasing.desk.return.history').textContent).toContain(
      'Alasan: Nominal salah ketik',
    );
    expect(byTestId('purchasing.desk.return.settle')).toBeTruthy();
  });

  it('sends parts back with a reason, from Rusak when the part has some there', async () => {
    await renderApp(OWNER);
    await openReturns();
    fireEvent.keyDown(window, { key: 'F2' });
    await screen.findByTestId('purchasing.desk.returnForm');
    expect(byTestId('purchasing.desk.returnForm.submit')).toHaveProperty('disabled', true);
    fireEvent.click(await screen.findByTestId('purchasing.desk.returnForm.supplier.open'));
    fireEvent.click(
      within(await screen.findByRole('listbox')).getByRole('button', { name: /Cahaya Cell/ }),
    );
    const search = byTestId('purchasing.desk.returnForm.part.search');
    fireEvent.change(search, { target: { value: 'LCD' } });
    // The part with a damaged piece set aside says so, and starts from Rusak.
    const rusak = await screen.findByText('Rusak 1', {}, { timeout: 5000 });
    fireEvent.click(rusak.closest('button')!);
    await screen.findAllByTestId(/^purchasing\.desk\.returnForm\.line\./);
    const place = screen.getAllByTestId(/\.place\.rusak$/)[0]!;
    expect(place.getAttribute('aria-checked')).toBe('true');
    fireEvent.change(byTestId('purchasing.desk.returnForm.reason'), {
      target: { value: 'Layar bergaris' },
    });
    fireEvent.click(byTestId('purchasing.desk.returnForm.submit'));
    await waitFor(() => expect(screen.queryByTestId('purchasing.desk.returnForm')).toBeNull());

    await screen.findByTestId('purchasing.desk.return');
    expect((await screen.findByTestId('toast')).textContent).toContain('Retur dikirim.');
    expect(byTestId('purchasing.desk.return.stage').textContent).toBe('Di supplier');
  });
});
