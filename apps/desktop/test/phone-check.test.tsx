// Checking the phones in the store from the counter PC: a click ticks the phone in hand, a typed
// number narrows the table and Enter ticks the one it leaves, and saving with phones unticked asks
// first and then flags them on the board's Tidak ditemukan view.
import { initI18n } from '@bolusi/i18n';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import idApprovalsCatalog from '@bolusi/modules/approvals/i18n/id.json';
import enApprovalsCatalog from '@bolusi/modules/approvals/i18n/en.json';
import { registerApprovalsCatalog } from '@bolusi/modules/approvals/desktop';
import { registerMoneyCatalog } from '@bolusi/modules/money/desktop';
import {
  PhoneCheckPage,
  registerRepairCatalog,
  RepairRuntimeProvider,
} from '@bolusi/modules/repair/desktop';
import { boardFilter } from '@bolusi/modules/repair';
import { demoRepairRuntime, type DemoRepairRuntime } from '@bolusi/modules/repair/demo';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

beforeAll(() => {
  // jsdom has no layout: give the table's scroll area a size so its rows render.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(2000);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1200);
});
beforeEach(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  registerApprovalsCatalog({ id: idApprovalsCatalog, en: enApprovalsCatalog });
});
afterEach(cleanup);

const byTestId = (id: string): HTMLElement => screen.getByTestId(id);

async function inStore(
  runtime: DemoRepairRuntime,
): Promise<{ id: string; ticketNumber: string }[]> {
  const filter = boardFilter('inStore', runtime.userId, 0);
  return (await runtime.query('listTickets', { filter, sort: 'number.asc', limit: 100 }))
    .rows as unknown as { id: string; ticketNumber: string }[];
}

function renderCheck(runtime: DemoRepairRuntime, onDone: (missing: number) => void): void {
  render(
    <TooltipProvider>
      <RepairRuntimeProvider runtime={runtime}>
        <PhoneCheckPage onCancel={() => undefined} onDone={onDone} />
      </RepairRuntimeProvider>
    </TooltipProvider>,
  );
}

it('notes a phone without a slip, and takes it off again', async () => {
  const runtime = demoRepairRuntime('counter', { now: Date.now() });
  const run = vi.spyOn(runtime, 'run');
  renderCheck(runtime, vi.fn());
  await waitFor(() => expect(byTestId('repair.desk.check.progress')).toBeTruthy());
  const add = (what: string): void => {
    fireEvent.click(byTestId('repair.desk.check.unlisted'));
    fireEvent.change(byTestId('repair.desk.unlisted.what'), { target: { value: what } });
    fireEvent.click(byTestId('repair.desk.unlisted.add'));
  };
  add('Redmi hitam');
  add('Salah catat');
  expect(byTestId('repair.desk.check').getAttribute('data-unsaved')).toBe('true');
  fireEvent.click(byTestId('repair.desk.check.unlistedRow.1'));
  fireEvent.click(byTestId('repair.desk.check.save'));
  await waitFor(() => expect(byTestId('repair.desk.check.confirm')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: 'Simpan hasil cek' }));
  await waitFor(() => expect(byTestId('repair.desk.check.done')).toBeTruthy());
  expect(byTestId('repair.desk.check.done').textContent).toContain(
    '1 HP tanpa nota dicatat untuk pemilik.',
  );
  expect(run).toHaveBeenCalledWith(
    'checkPhones',
    expect.objectContaining({ unlisted: [{ what: 'Redmi hitam', photo: null }] }),
  );
});

it('ticks by click and by typed number, then flags the rest as not found', async () => {
  const runtime = demoRepairRuntime('counter', { now: Date.now() });
  const phones = await inStore(runtime);
  expect(phones.length).toBeGreaterThan(2);
  const onDone = vi.fn();
  renderCheck(runtime, onDone);

  const progress = (): string => byTestId('repair.desk.check.progress').textContent ?? '';
  await waitFor(() => expect(progress()).toBe(`0 dari ${String(phones.length)} HP ada di rak`));

  // A click ticks the first phone; a second click would take the tick off again.
  fireEvent.click(byTestId(`repair.desk.check.table.row.${phones[0]!.id}`));
  expect(byTestId(`repair.desk.check.tick.${phones[0]!.id}`).getAttribute('data-checked')).toBe(
    'true',
  );

  // Closing the window asks before the ticks are lost.
  expect(byTestId('repair.desk.check').getAttribute('data-unsaved')).toBe('true');

  // The digits of the second phone's number leave only it; Enter ticks it and clears the box.
  const search = screen.getByRole('searchbox') as HTMLInputElement;
  fireEvent.change(search, { target: { value: phones[1]!.ticketNumber } });
  await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(2));
  fireEvent.keyDown(search, { key: 'Enter' });
  await waitFor(() => expect(search.value).toBe(''));
  expect(progress()).toBe(`2 dari ${String(phones.length)} HP ada di rak`);

  // Saving with phones left unticked asks first.
  fireEvent.click(byTestId('repair.desk.check.save'));
  const missing = phones.length - 2;
  await waitFor(() => expect(byTestId('repair.desk.check.confirm')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: 'Simpan hasil cek' }));
  await waitFor(() => expect(byTestId('repair.desk.check.done')).toBeTruthy());
  fireEvent.click(byTestId('repair.desk.check.close'));
  expect(onDone).toHaveBeenCalledWith(missing);

  const flagged = await runtime.query('listTickets', {
    filter: boardFilter('missing', runtime.userId, 0),
    limit: 100,
  });
  expect(flagged.rows.map((row) => row.id).sort()).toEqual(
    phones
      .slice(2)
      .map((phone) => phone.id)
      .sort(),
  );
});
