import { initI18n } from '@bolusi/i18n';
import { TOAST_MS, TOAST_STACK, UNDO_WINDOW_MS, useToast } from '@bolusi/modules/screen-kit';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ToastHost } from '../src/renderer/ToastHost.js';

let show: ReturnType<typeof useToast> = null;
function Grab(): null {
  show = useToast();
  return null;
}

beforeEach(() => {
  initI18n({ locale: 'id' });
  vi.useFakeTimers();
  render(
    <TooltipProvider>
      <ToastHost>
        <Grab />
      </ToastHost>
    </TooltipProvider>,
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const messages = (): string[] =>
  screen.queryAllByTestId('toast').map((toast) => toast.textContent ?? '');

it('stacks quick steps, so a later note never swallows an earlier Batalkan', async () => {
  const undo = vi.fn(() => Promise.resolve());
  act(() => show?.({ message: 'Ditandai tunggu sparepart.', undo }));
  act(() => vi.advanceTimersByTime(1_000));
  act(() => show?.({ message: 'Teknisi ditunjuk.' }));
  expect(messages()).toEqual([
    expect.stringContaining('Ditandai tunggu sparepart.'),
    expect.stringContaining('Teknisi ditunjuk.'),
  ]);

  // Each goes after its own window: the plain note first, Batalkan a little later.
  act(() => vi.advanceTimersByTime(TOAST_MS));
  expect(messages()).toEqual([expect.stringContaining('Ditandai tunggu sparepart.')]);
  fireEvent.click(screen.getByTestId('toast.action'));
  await act(async () => {
    await Promise.resolve();
  });
  expect(undo).toHaveBeenCalledOnce();
  expect(messages()).toEqual([]);
});

it(`keeps at most ${String(TOAST_STACK)}, pushing the oldest out`, () => {
  for (const n of [1, 2, 3, 4]) act(() => show?.({ message: `Langkah ${String(n)}.` }));
  expect(messages()).toEqual(
    ['Langkah 2.', 'Langkah 3.', 'Langkah 4.'].map((m) => expect.stringContaining(m)),
  );
  act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS));
  expect(messages()).toEqual([]);
});
