import { useKeptHistory } from '@bolusi/modules/screen-kit';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

interface Kept {
  readonly id: string;
  readonly title: string;
}
const one = (id: string, title = id): Kept => ({ id, title });

/** A server holding `held`, newest first, two to a page. */
function server(held: Kept[]) {
  const asked: string[] = [];
  const page = (search: string, after: Kept | null) => {
    asked.push(`${search}|${after?.id ?? ''}`);
    const fit = held.filter(({ title }) => title.includes(search));
    const from = after === null ? 0 : fit.findIndex(({ id }) => id === after.id) + 1;
    return Promise.resolve({
      kind: 'listed' as const,
      items: fit.slice(from, from + 2),
      more: fit.length > from + 2,
    });
  };
  return { held, asked, page };
}

function shown(server: { page: (search: string, after: Kept | null) => Promise<unknown> }) {
  const { result } = renderHook(() =>
    useKeptHistory<Kept, 'offline'>(server.page as never, () => Promise.resolve('removed')),
  );
  const ids = () => {
    const { state } = result.current;
    return state.kind === 'listed' ? state.items.map(({ id }) => id).join('') : state.kind;
  };
  return { result, ids };
}

it('loads older pages, and keeps them when the list is read again', async () => {
  const kept = server([one('d'), one('c'), one('b'), one('a')]);
  const { result, ids } = shown(kept);
  act(() => result.current.open());
  await waitFor(() => expect(ids()).toBe('dc'));
  act(() => result.current.more());
  await waitFor(() => expect(ids()).toBe('dcba'));
  expect(result.current.hasMore).toBe(false);

  // An old one asked on in moves to the top; the others stay where they were.
  kept.held.unshift(...kept.held.splice(3, 1));
  act(() => result.current.open());
  await waitFor(() => expect(ids()).toBe('adcb'));
  expect(result.current.hasMore).toBe(false);
  act(() => result.current.remove('d'));
  expect(ids()).toBe('acb');
  act(() => result.current.gone('b'));
  expect(ids()).toBe('ac');
});

it('searches once typing rests, then shows the whole list again', async () => {
  const kept = server([one('d', 'kas'), one('c', 'lcd'), one('b', 'kas'), one('a', 'kasbon')]);
  const { result, ids } = shown(kept);
  act(() => result.current.open());
  await waitFor(() => expect(ids()).toBe('dc'));
  act(() => result.current.setSearch('ka'));
  act(() => result.current.setSearch('kas '));
  await waitFor(() => expect(ids()).toBe('db'));
  expect([result.current.searched, result.current.hasMore]).toEqual(['kas', true]);
  act(() => result.current.more());
  await waitFor(() => expect(ids()).toBe('dba'));
  act(() => result.current.setSearch('zz'));
  await waitFor(() => expect(ids()).toBe(''));
  expect(result.current.searched).toBe('zz');
  act(() => result.current.setSearch(''));
  await waitFor(() => expect(ids()).toBe('dc'));
  expect(kept.asked).toEqual(['|', 'kas|', 'kas|b', 'zz|', '|']);
});

it('leaves a list that comes after its page was closed alone', async () => {
  let arrive: (page: object) => void = () => undefined;
  const coming = new Promise<object>((resolve) => (arrive = resolve));
  const { result, unmount } = renderHook(() =>
    useKeptHistory<Kept, 'offline'>(
      () => coming as never,
      () => Promise.resolve('removed'),
    ),
  );
  act(() => result.current.open());
  unmount();
  // React reads the window for a change of state: with none left, one here fails the run.
  vi.stubGlobal('window', undefined);
  try {
    arrive({ kind: 'listed', items: [one('a')], more: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    vi.unstubAllGlobals();
  }
  expect(result.current.state.kind).toBe('loading');
});
