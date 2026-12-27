/** Laporan never shows one report's figures, or one store's, under the name of another. */
import { useReport } from '@bolusi/modules/screen-kit';
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

type Answer = { kind: 'listed'; overview: string; at: number } | { kind: 'offline' };

/** Every report offers every period. */
const samePeriod = (_report: string, period: string): string => period;

async function opened() {
  const line = { up: true };
  const load = vi.fn(
    (report: 'sales' | 'stock', period: string, storeId: string | null): Promise<Answer> =>
      Promise.resolve(
        line.up
          ? { kind: 'listed', overview: `${report} ${period} ${storeId ?? 'all'}`, at: 1 }
          : { kind: 'offline' },
      ),
  );
  const { result } = renderHook(() =>
    useReport<string, 'sales' | 'stock', 'offline'>(load, 'sales', 'thisMonth', samePeriod),
  );
  await act(async () => undefined);
  expect(result.current.state).toMatchObject({ kind: 'listed', overview: 'sales thisMonth all' });
  line.up = false;
  return { result, line };
}

it.each([
  ['report', (now: Awaited<ReturnType<typeof opened>>) => now.result.current.setReport('stock')],
  ['store', (now: Awaited<ReturnType<typeof opened>>) => now.result.current.setStoreId('s-1')],
  ['period', (now: Awaited<ReturnType<typeof opened>>) => now.result.current.setPeriod('2026-10')],
] as const)('shows no figures after another %s failed to load', async (_what, pick) => {
  const page = await opened();
  await act(async () => pick(page));
  expect(page.result.current.state).toEqual({ kind: 'offline', last: null, at: null });
  // Nor while it is tried again.
  act(() => page.result.current.reload());
  expect(page.result.current.state).toEqual({ kind: 'loading', last: null, at: null });
  await act(async () => undefined);
});

it('keeps the figures of the very report open when only a reload failed', async () => {
  const page = await opened();
  await act(async () => page.result.current.reload());
  expect(page.result.current.state).toEqual({
    kind: 'offline',
    last: 'sales thisMonth all',
    at: 1,
  });
});
