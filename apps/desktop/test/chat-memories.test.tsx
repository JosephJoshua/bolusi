import { useMemories } from '@bolusi/modules/screen-kit';
import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';

const NOTES = [
  { id: 'a', text: 'Toko pusat berarti Sorong Kota.' },
  { id: 'b', text: 'Jawab singkat.' },
];

it('forgets at once, and shows a note again when the server did not forget it', async () => {
  const answers: ((outcome: 'removed' | 'offline') => void)[] = [];
  const { result } = renderHook(() =>
    useMemories<(typeof NOTES)[number], 'offline'>(
      () => Promise.resolve({ kind: 'listed', items: NOTES }),
      () => new Promise((resolve) => answers.push(resolve)),
    ),
  );
  const shown = () => {
    const { state } = result.current.list;
    return state.kind === 'listed' ? state.items.map((one) => one.id) : state.kind;
  };
  // Taken back from the answer that kept it, the list stays closed.
  act(() => result.current.forget('b'));
  expect(result.current.forgotten('b')).toBe(true);
  await act(async () => {
    answers[0]?.('offline');
    await Promise.resolve();
  });
  expect([result.current.forgotten('b'), result.current.failed('b')]).toEqual([false, true]);
  expect(shown()).toBe('closed');

  await act(async () => {
    result.current.list.open();
    await Promise.resolve();
  });
  expect(shown()).toEqual(['a', 'b']);
  act(() => result.current.forget('b'));
  expect([shown(), result.current.failed('b')]).toEqual([['a'], false]);
  await act(async () => {
    answers[1]?.('removed');
    await Promise.resolve();
  });
  expect(shown()).toEqual(['a']);
});
