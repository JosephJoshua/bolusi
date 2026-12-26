// Laporan on the PC: which reports are offered, and the period a report shows as the person moves
// between them.
import { createDemoAssistantControls } from '@bolusi/device/models/assistant/demo';
import { reportPeriodFor } from '@bolusi/device/models/reports/model';
import { initI18n, t } from '@bolusi/i18n';
import { useMonthForm, useReport } from '@bolusi/modules/screen-kit';
import type { ReportId } from '@bolusi/schemas';
import { TooltipProvider } from '@bolusi/ui-web';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { ReportsPage } from '../src/renderer/assistant/ReportsPage.js';
import { ToastHost } from '../src/renderer/ToastHost.js';

const reader = { saveFile: undefined, hasPermission: () => true };

beforeEach(() => {
  initI18n({ locale: 'id' });
});
afterEach(cleanup);

test('only the reports the person reads are tabs', async () => {
  render(
    <TooltipProvider>
      <ReportsPage
        controls={createDemoAssistantControls()}
        reports={['stores', 'sales']}
        {...reader}
      />
    </TooltipProvider>,
  );
  await screen.findByTestId('desktop.reports.table.stores');
  const tabs = screen.getAllByRole('tab').map((tab) => tab.textContent);
  expect(tabs).toEqual([t('auth.reports.report.stores'), t('auth.reports.report.sales')]);
});

test('in Kontrol staf a figure of nothing is not a link, except a cash difference', async () => {
  render(
    <TooltipProvider>
      <ReportsPage
        controls={createDemoAssistantControls()}
        reports={['stores', 'staff']}
        {...reader}
      />
    </TooltipProvider>,
  );
  fireEvent.click(await screen.findByRole('tab', { name: t('auth.reports.report.staff') }));
  const table = await screen.findByTestId('desktop.reports.table.staff');
  const links = [...table.querySelectorAll('tbody button')].map((link) => link.textContent);
  expect(links.length).toBeGreaterThan(0);
  expect(links).not.toContain('0');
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

test('asking to open a month again drops the toast that said it was closed', async () => {
  const month = { month: '2026-10', name: 'Oktober 2026', next: 'November 2026' };
  const { result } = renderHook(
    () => useMonthForm(() => Promise.resolve('done' as const), vi.fn()),
    {
      wrapper: ({ children }) => (
        <TooltipProvider>
          <ToastHost>{children}</ToastHost>
        </TooltipProvider>
      ),
    },
  );
  act(() => result.current.ask({ ...month, action: { kind: 'close' } } as never));
  act(() => result.current.submit());
  expect(await screen.findByTestId('toast')).toBeTruthy();
  act(() => result.current.ask({ ...month, action: { kind: 'reopen' } } as never));
  expect(screen.queryByTestId('toast')).toBeNull();
});
