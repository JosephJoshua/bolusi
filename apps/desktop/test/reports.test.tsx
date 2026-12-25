// Laporan on the PC: which reports are offered, and the period a report shows as the person moves
// between them.
import { createDemoAssistantControls } from '@bolusi/device/models/assistant/demo';
import { reportPeriodFor } from '@bolusi/device/models/reports/model';
import { initI18n, t } from '@bolusi/i18n';
import { useReport } from '@bolusi/modules/screen-kit';
import type { ReportId } from '@bolusi/schemas';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { ReportsPage } from '../src/renderer/assistant/ReportsPage.js';

beforeEach(() => {
  initI18n({ locale: 'id' });
});
afterEach(cleanup);

test('only the reports the person reads are tabs', async () => {
  render(
    <TooltipProvider>
      <ReportsPage controls={createDemoAssistantControls()} reports={['stores', 'sales']} />
    </TooltipProvider>,
  );
  await screen.findByTestId('desktop.reports.table.stores');
  const tabs = screen.getAllByRole('tab').map((tab) => tab.textContent);
  expect(tabs).toEqual([t('auth.reports.report.stores'), t('auth.reports.report.sales')]);
});

test('picked days pass through a report that takes none and come back', async () => {
  const load = vi.fn<
    (report: ReportId, period: string) => Promise<{ kind: 'listed'; overview: string; at: number }>
  >(() => Promise.resolve({ kind: 'listed', overview: 'figures', at: 0 }));
  const { result } = renderHook(() =>
    useReport<string, ReportId, 'offline'>(load, 'sales', 'thisMonth', reportPeriodFor),
  );
  const shows = (report: ReportId, period: string) =>
    waitFor(() => {
      expect(load.mock.lastCall?.slice(0, 2)).toEqual([report, period]);
      expect(result.current.state.kind).toBe('listed');
      expect(result.current.period).toBe(period);
    });
  const days = 'days:2026-11-03:2026-11-10';
  act(() => result.current.setPeriod(days));
  await shows('sales', days);
  act(() => result.current.setReport('accountant'));
  await shows('accountant', 'thisMonth');
  act(() => result.current.setReport('stock'));
  await shows('stock', days);
});

test('a report that cannot be counted never leaves another report’s figures in its place', async () => {
  const load = (report: ReportId) =>
    Promise.resolve(
      report === 'stores'
        ? { kind: 'listed' as const, overview: 'stores', at: 0 }
        : { kind: 'offline' as const },
    );
  const { result } = renderHook(() =>
    useReport<string, ReportId, 'offline'>(load, 'stores', 'thisMonth', reportPeriodFor),
  );
  await waitFor(() => expect(result.current.state.kind).toBe('listed'));
  act(() => result.current.setReport('sales'));
  await waitFor(() => expect(result.current.state).toEqual({ kind: 'offline', last: null }));
  // Failing again while showing what was counted for it keeps that.
  act(() => result.current.setReport('stores'));
  await waitFor(() => expect(result.current.state.kind).toBe('listed'));
});
