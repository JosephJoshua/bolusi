import { initI18n } from '@bolusi/i18n';
import {
  TOAST_MS,
  TOAST_STACK,
  UNDO_WINDOW_MS,
  useToast,
  useToastScope,
} from '@bolusi/modules/screen-kit';
import { TooltipProvider } from '@bolusi/ui-web';
import { useState } from 'react';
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

it('a note to act on stays as long as Batalkan does', () => {
  act(() => show?.({ message: 'Nota menunggu printer.', long: true }));
  act(() => vi.advanceTimersByTime(TOAST_MS));
  expect(messages()).toEqual([expect.stringContaining('Nota menunggu printer.')]);
  act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS - TOAST_MS));
  expect(messages()).toEqual([]);
});

it('a new note replaces earlier plain ones, so three counts leave one toast', () => {
  for (let i = 0; i < 3; i += 1) act(() => show?.({ message: 'Stok dikoreksi.' }));
  expect(messages()).toEqual([expect.stringContaining('Stok dikoreksi.')]);
  act(() => vi.advanceTimersByTime(TOAST_MS));
  expect(messages()).toEqual([]);
});

it(`keeps at most ${String(TOAST_STACK)} offering Batalkan, pushing the oldest out`, () => {
  const undo = (): Promise<void> => Promise.resolve();
  const steps = [1, 2, 3, 4].map((n) => `Langkah ${String(n)}.`);
  for (const step of steps) act(() => show?.({ message: step, undo }));
  expect(messages()).toEqual(steps.slice(-TOAST_STACK).map((m) => expect.stringContaining(m)));
  act(() => vi.advanceTimersByTime(UNDO_WINDOW_MS));
  expect(messages()).toEqual([]);
});

it('drops a toast once the person moves to another place, and keeps it within the place', () => {
  cleanup();
  const Host = ({ place }: { readonly place: string }) => (
    <TooltipProvider>
      <ToastHost place={place}>
        <Grab />
      </ToastHost>
    </TooltipProvider>
  );
  const { rerender } = render(<Host place="board" />);
  act(() => show?.({ message: 'Teknisi ditunjuk.', undo: () => Promise.resolve() }));
  rerender(<Host place="board" />);
  expect(messages()).toEqual([expect.stringContaining('Teknisi ditunjuk.')]);
  rerender(<Host place="kas" />);
  expect(messages()).toEqual([]);
  // A note raised in the new place shows there.
  act(() => show?.({ message: 'Uang keluar dicatat.' }));
  expect(messages()).toEqual([expect.stringContaining('Uang keluar dicatat.')]);
});

it('keeps the note of a step that closes as it is done on the screen it lands on', () => {
  cleanup();
  let move: (place: string) => void = () => undefined;
  function Host(): React.JSX.Element {
    const [place, setPlace] = useState('board:t-1');
    move = setPlace;
    return (
      <TooltipProvider>
        <ToastHost place={place}>
          <Grab />
        </ToastHost>
      </TooltipProvider>
    );
  }
  render(<Host />);
  // Said and closed in one go, as a step does when it hands back to the list.
  act(() => {
    show?.({ message: '3 servisan diberikan ke Budi Santoso.', undo: () => Promise.resolve() });
    move('board:');
  });
  expect(messages()).toEqual([expect.stringContaining('3 servisan diberikan ke Budi Santoso.')]);
  act(() => move('board:t-2'));
  expect(messages()).toEqual([]);
});

it('drops a toast once the screen shows another record, and keeps a closing step on the list', () => {
  cleanup();
  let open: (id: string | null) => void = () => undefined;
  // A screen that keeps its place while it moves between people, as Gaji does.
  function Person(): null {
    const [shown, setShown] = useState<string | null>('u-1');
    open = setShown;
    useToastScope(shown);
    return null;
  }
  render(
    <TooltipProvider>
      <ToastHost place="gaji">
        <Grab />
        <Person />
      </ToastHost>
    </TooltipProvider>,
  );
  act(() => show?.({ message: 'Kasbon dicatat.', undo: () => Promise.resolve() }));
  expect(messages()).toEqual([expect.stringContaining('Kasbon dicatat.')]);
  act(() => open('u-2'));
  expect(messages()).toEqual([]);

  // Said as the person closes back to the list, in one go: the note lands on the list.
  act(() => {
    show?.({ message: 'Gaji dibayar.', undo: () => Promise.resolve() });
    open(null);
  });
  expect(messages()).toEqual([expect.stringContaining('Gaji dibayar.')]);
  act(() => open('u-3'));
  expect(messages()).toEqual([]);
});

it('takes Batalkan off an earlier note once a newer step changes the same record', () => {
  act(() => show?.({ message: 'Ditandai tunggu sparepart.', undo: vi.fn(), subjects: ['t-1'] }));
  act(() => show?.({ message: 'Teknisi ditunjuk.', undo: vi.fn(), subjects: ['t-2'] }));
  expect(screen.getAllByTestId('toast.action')).toHaveLength(2);
  act(() => show?.({ message: 'Servisan mulai dikerjakan.', undo: vi.fn(), subjects: ['t-1'] }));
  // Two show; the one about t-2 keeps its Batalkan, the newest about t-1 has its own.
  expect(messages()).toEqual([
    expect.stringContaining('Teknisi ditunjuk.'),
    expect.stringContaining('Servisan mulai dikerjakan.'),
  ]);
  expect(screen.getAllByTestId('toast.action')).toHaveLength(2);
});

it('a note about the same record with no Batalkan of its own still retires the earlier one', () => {
  act(() => show?.({ message: 'Ditandai tunggu sparepart.', undo: vi.fn(), subjects: ['t-1'] }));
  act(() => show?.({ message: 'Catatan disimpan.', subjects: ['t-1'] }));
  expect(screen.queryAllByTestId('toast.action')).toHaveLength(0);
});
