import { useReminders } from '@bolusi/modules/screen-kit';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

type Row = {
  readonly id: string;
  readonly turnId: string;
  readonly replaces: readonly string[];
  readonly active: boolean;
  readonly last: {
    readonly conversationId: string;
    readonly at: number;
    readonly unseen: boolean;
  } | null;
};
const ROWS: readonly Row[] = [
  {
    id: 'a',
    turnId: 'ta',
    replaces: ['told-over'],
    active: true,
    last: { conversationId: 'c', at: 1, unseen: true },
  },
  { id: 'b', turnId: 'tb', replaces: [], active: false, last: null },
];

/** A server that holds the list, and answers a change when told to. */
function setup(answer: () => 'ok' | 'offline' | 'full' = () => 'ok') {
  let rows = ROWS;
  const change = <T extends string>(ok: T, next: readonly Row[]) => {
    const said = answer();
    if (said === 'ok') rows = next;
    return Promise.resolve(said === 'ok' ? ok : said);
  };
  const controls = {
    reminders: vi.fn(() => Promise.resolve({ kind: 'listed' as const, items: rows })),
    startReminder: (turnId: string) =>
      change('started' as const, [
        { id: turnId, turnId, replaces: [], active: true, last: null },
        ...rows,
      ]),
    switchReminder: (id: string, active: boolean) =>
      change(
        'switched' as const,
        rows.map((one) => (one.id === id ? { ...one, active } : one)),
      ),
    removeReminder: (id: string) =>
      change(
        'removed' as const,
        rows.filter((one) => one.id !== id),
      ).then((said) => (said === 'full' ? ('offline' as const) : said)),
  };
  const { result } = renderHook(() => useReminders<Row, 'offline', 'full'>(controls));
  const shown = () => {
    const { state } = result.current.list;
    return state.kind === 'listed'
      ? state.items.map((one) => `${one.id}:${one.active ? 'on' : 'off'}`)
      : state.kind;
  };
  return { result, shown };
}

it('knows what is on before the list is opened, and what was told meanwhile', async () => {
  const { result, shown } = setup();
  await waitFor(() => expect(result.current.of('ta')).toMatchObject({ active: true }));
  expect(shown()).toBe('closed');
  expect(result.current.news.map((one) => one.id)).toEqual(['a']);
  act(() => result.current.saw('c'));
  expect(result.current.news).toEqual([]);
});

it('switches one on from its answer, and says why it could not', async () => {
  let said: 'ok' | 'full' = 'full';
  const { result } = setup(() => said);
  await waitFor(() => expect(result.current.of('ta')).toMatchObject({ id: 'a' }));
  act(() => result.current.start('new'));
  expect(result.current.starting('new')).toBe(true);
  await waitFor(() => expect(result.current.starting('new')).toBe(false));
  expect([result.current.failed('new'), result.current.of('new')]).toEqual(['full', null]);
  said = 'ok';
  act(() => result.current.start('new'));
  await waitFor(() => expect(result.current.starting('new')).toBe(false));
  expect(result.current.failed('new')).toBeNull();
  expect(result.current.of('new')).toMatchObject({ active: true });
});

it('shows a switch and a delete at once, and puts them back where the server refused', async () => {
  let said: 'ok' | 'offline' = 'offline';
  const { result, shown } = setup(() => said);
  act(() => result.current.list.open());
  await waitFor(() => expect(shown()).toEqual(['a:on', 'b:off']));
  act(() => result.current.switchTo('b', true));
  expect(shown()).toEqual(['a:on', 'b:on']);
  await waitFor(() => expect(result.current.failed('b')).toBe('offline'));
  expect(shown()).toEqual(['a:on', 'b:off']);
  act(() => result.current.remove('a'));
  expect(shown()).toEqual(['b:off']);
  await waitFor(() => expect(result.current.failed('a')).toBe('offline'));
  expect(shown()).toEqual(['a:on', 'b:off']);
  said = 'ok';
  act(() => result.current.remove('a'));
  await waitFor(() => expect(result.current.failed('a')).toBeNull());
  expect(shown()).toEqual(['b:off']);
});

it('says when it does not know yet, and which one another took the place of', async () => {
  const { result } = setup();
  expect(result.current.of('never-on')).toBe('reading');
  await waitFor(() => expect(result.current.of('never-on')).toBeNull());
  expect(result.current.of('told-over')).toBe('replaced');
});

it('sends the last press after the one on its way, and goes back to what the server last said', async () => {
  const sent: { active: boolean; answer: (said: 'switched' | 'offline') => void }[] = [];
  const controls = {
    reminders: () => Promise.resolve({ kind: 'listed' as const, items: ROWS }),
    startReminder: () => Promise.resolve('started' as const),
    switchReminder: (_id: string, active: boolean) =>
      new Promise<'switched' | 'offline'>((answer) => sent.push({ active, answer })),
    removeReminder: () => Promise.resolve('removed' as const),
  };
  const { result } = renderHook(() => useReminders<Row, 'offline', 'full'>(controls));
  const isOn = () => (result.current.of('ta') as Row).active;
  await waitFor(() => expect(result.current.of('ta')).toMatchObject({ active: true }));
  act(() => result.current.switchTo('a', false));
  act(() => result.current.switchTo('a', true));
  act(() => result.current.switchTo('a', false));
  act(() => result.current.switchTo('a', true));
  expect([sent.map((one) => one.active), isOn()]).toEqual([[false], true]);
  act(() => sent[0]!.answer('switched'));
  await waitFor(() => expect(sent.map((one) => one.active)).toEqual([false, true]));
  act(() => sent[1]!.answer('offline'));
  await waitFor(() => expect(result.current.failed('a')).toBe('offline'));
});
