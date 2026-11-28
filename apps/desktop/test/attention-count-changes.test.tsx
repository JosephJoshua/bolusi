// Perlu dicek on the PC: a cash record dated before a drawer count that came in after it, and a
// stock count that lowered stock, wait for an owner, who marks them checked; the counter never sees
// either section.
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
  AttentionPage,
  registerRepairCatalog,
  RepairRuntimeProvider,
} from '@bolusi/modules/repair/desktop';
import { demoRepairRuntime } from '@bolusi/modules/repair/demo';
import { INVENTORY_CONFLICT_KEY } from '@bolusi/modules/inventory';
import { MONEY_CONFLICT_KEY } from '@bolusi/modules/money';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  registerApprovalsCatalog({ id: idApprovalsCatalog, en: enApprovalsCatalog });
});
afterEach(cleanup);

function renderAttention(runtime: ReturnType<typeof demoRepairRuntime>): void {
  render(
    <TooltipProvider>
      <RepairRuntimeProvider runtime={runtime}>
        <AttentionPage now={() => Date.now()} refused={0} onOpenList={() => undefined} />
      </RepairRuntimeProvider>
    </TooltipProvider>,
  );
}

it('shows an owner the cash record that changed a count, until they mark it checked', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  renderAttention(runtime);
  const section = await screen.findByTestId('repair.desk.attention.countChanges');
  expect(within(section).getByRole('heading').textContent).toBe('Kas berubah setelah dihitung (1)');
  const row = within(section).getByTestId('repair.desk.attention.countChange.m-1');
  expect(row.textContent).toContain('Modal kembalian');
  expect(row.textContent).toContain('Rp 200.000');
  fireEvent.click(within(row).getByTestId('repair.desk.attention.countChange.m-1.check'));
  await waitFor(() =>
    expect(screen.queryByTestId('repair.desk.attention.countChanges')).toBeNull(),
  );
  const [conflict] = (await runtime.conflicts!.query('listConflicts', { status: 'acknowledged' }))
    .rows;
  expect(conflict).toMatchObject({ entityId: 'm-1', acknowledgedBy: 'u-andi' });
});

it('leaves the section out for someone who cannot check it', async () => {
  const runtime = demoRepairRuntime('counter', { now: Date.now() });
  renderAttention(runtime);
  // Loaded: what else waits on the counter shows, or that nothing does.
  await waitFor(() =>
    expect(
      screen.queryByTestId('repair.desk.attention.lists') ??
        screen.queryByTestId('repair.desk.attention.empty'),
    ).not.toBeNull(),
  );
  expect(screen.queryByTestId('repair.desk.attention.countChanges')).toBeNull();
});

it('marks every flagged cash record checked at once, after a yes', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now(), flaggedCash: ['m-1', 'm-5'] });
  renderAttention(runtime);
  const section = await screen.findByTestId('repair.desk.attention.countChanges');
  expect(within(section).getByRole('heading').textContent).toBe('Kas berubah setelah dihitung (2)');
  fireEvent.click(within(section).getByTestId('repair.desk.attention.countChanges.checkAll'));
  const ask = await screen.findByTestId('repair.desk.attention.countChanges.checkAllAsk');
  expect(ask.textContent).toContain('Tandai 2 catatan sudah dicek?');
  // Backing out leaves both waiting.
  fireEvent.click(within(ask).getByRole('button', { name: 'Kembali' }));
  expect(
    (
      await runtime.conflicts!.query('listConflicts', {
        status: 'surfaced',
        conflictKey: MONEY_CONFLICT_KEY.beforeCount,
      })
    ).rows,
  ).toHaveLength(2);
  fireEvent.click(within(section).getByTestId('repair.desk.attention.countChanges.checkAll'));
  fireEvent.click(
    within(await screen.findByTestId('repair.desk.attention.countChanges.checkAllAsk')).getByRole(
      'button',
      { name: 'Tandai semua sudah dicek' },
    ),
  );
  await waitFor(() =>
    expect(screen.queryByTestId('repair.desk.attention.countChanges')).toBeNull(),
  );
  const checked = (await runtime.conflicts!.query('listConflicts', { status: 'acknowledged' }))
    .rows;
  expect(checked.map((row) => row.entityId).sort()).toEqual(['m-1', 'm-5']);
});

it('offers no mark-all for a single record', async () => {
  renderAttention(demoRepairRuntime('owner', { now: Date.now() }));
  const section = await screen.findByTestId('repair.desk.attention.countChanges');
  expect(within(section).queryByTestId('repair.desk.attention.countChanges.checkAll')).toBeNull();
});

it('shows an owner the count that lowered stock, with who counted and why, until checked', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  renderAttention(runtime);
  const section = await screen.findByTestId('repair.desk.attention.loweredCounts');
  expect(within(section).getByRole('heading').textContent).toBe('Stok berkurang saat dihitung (1)');
  const [flag] = (
    await runtime.conflicts!.query('listConflicts', {
      status: 'surfaced',
      conflictKey: INVENTORY_CONFLICT_KEY.stockLowered,
    })
  ).rows;
  const row = within(section).getByTestId(`repair.desk.attention.loweredCount.${flag!.entityId}`);
  expect(row.textContent).toContain('Redmi Note 10');
  expect(row.textContent).toContain('Dihitung 2 dari 3');
  expect(row.textContent).toContain('Siti Rahayu');
  expect(row.textContent).toContain('Pecah 1 saat dipasang');
  expect(row.textContent).toContain('−1');
  fireEvent.click(
    within(row).getByTestId(`repair.desk.attention.loweredCount.${flag!.entityId}.check`),
  );
  await waitFor(() =>
    expect(screen.queryByTestId('repair.desk.attention.loweredCounts')).toBeNull(),
  );
  // The cash record is its own: still waiting.
  expect(screen.getByTestId('repair.desk.attention.countChanges')).toBeTruthy();
  const [checked] = (
    await runtime.conflicts!.query('listConflicts', {
      status: 'acknowledged',
      conflictKey: INVENTORY_CONFLICT_KEY.stockLowered,
    })
  ).rows;
  expect(checked).toMatchObject({ entityId: flag!.entityId, acknowledgedBy: 'u-andi' });
});

it('leaves the stock section out for someone who cannot check it', async () => {
  renderAttention(demoRepairRuntime('counter', { now: Date.now() }));
  await waitFor(() =>
    expect(
      screen.queryByTestId('repair.desk.attention.lists') ??
        screen.queryByTestId('repair.desk.attention.empty'),
    ).not.toBeNull(),
  );
  expect(screen.queryByTestId('repair.desk.attention.loweredCounts')).toBeNull();
});
