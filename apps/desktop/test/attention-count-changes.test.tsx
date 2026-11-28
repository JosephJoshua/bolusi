// Perlu dicek on the PC: a cash record dated before a drawer count that came in after it waits for
// an owner, who marks it checked; the counter never sees the section.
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
