// Pulling a place's top level down: the phone syncs once however often it is pulled, every open read
// goes again, the spinner ends by itself, and with no internet the page says so and stays as it is.
import { t } from '@bolusi/i18n';
import {
  PULL_LIMIT_MS,
  ToastProvider,
  useKeepFresh,
  useLiveQuery,
} from '@bolusi/modules/screen-kit';
import { AppShell, List, Text } from '@bolusi/ui';
import { act, useEffect } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { render, text } from '../../test/repair-support.js';
import { ToastHost } from './ToastHost.js';

beforeEach(() => vi.useFakeTimers());
let screen: ReturnType<typeof render>;
afterEach(() => {
  screen.unmount();
  vi.useRealTimers();
});

const FRONT = { inFront: () => true, subscribe: () => () => undefined };
const STILL = { subscribe: () => () => undefined };
const LIVE = { changes: undefined, offline: false };

const read = vi.fn(() => Promise.resolve('x'));
const recount = vi.fn();

function Page({ detail = false }: { readonly detail?: boolean }): React.JSX.Element {
  useLiveQuery(STILL, read, 'page');
  useKeepFresh(LIVE, FRONT, { failure: null, refresh: recount, changed: recount });
  const back = detail ? { onBack: () => undefined, backLabel: 'Kembali' } : {};
  return (
    <AppShell
      title={t('auth.charts.title')}
      syncChip={null}
      avatar={null}
      scrollable
      testID="page"
      {...back}
    >
      <Text>{t('auth.charts.title')}</Text>
    </AppShell>
  );
}

function open(sync: (() => Promise<string | null>) | undefined, page = <Page />) {
  read.mockClear();
  recount.mockClear();
  screen = render(
    <ToastProvider>
      <ToastHost pullSync={sync}>{page}</ToastHost>
    </ToastProvider>,
  );
  const control = (testID: string) =>
    screen.get(testID).props['refreshControl'] as
      { props: { refreshing: boolean; onRefresh: () => void } } | undefined;
  return { control };
}
const flush = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

test('a pull syncs once, reads the page again and ends', async () => {
  let through: (failure: string | null) => void = () => undefined;
  const sync = vi.fn(() => new Promise<string | null>((resolve) => (through = resolve)));
  const { control } = open(sync);
  await flush();
  expect(read).toHaveBeenCalledTimes(1);
  act(() => control('page.content')!.props.onRefresh());
  act(() => control('page.content')!.props.onRefresh());
  expect(sync).toHaveBeenCalledTimes(1);
  expect(control('page.content')!.props.refreshing).toBe(true);
  expect(read).toHaveBeenCalledTimes(1);

  through(null);
  await flush();
  expect(control('page.content')!.props.refreshing).toBe(false);
  expect(read).toHaveBeenCalledTimes(2);
  expect(recount).toHaveBeenCalledTimes(1);
  expect(screen.query('toast')).toBeNull();
});

test('with no internet it says so, and the page stays as it is', async () => {
  const { control } = open(() => Promise.resolve('NETWORK'));
  await flush();
  act(() => control('page.content')!.props.onRefresh());
  await flush();
  expect(control('page.content')!.props.refreshing).toBe(false);
  expect(text(screen, 'toast')).toContain('Tidak ada internet');
  expect(recount).not.toHaveBeenCalled();
});

test('a sync that fails for another reason says so, and what the phone has is read again', async () => {
  const { control } = open(() => Promise.resolve('INTERNAL'));
  await flush();
  act(() => control('page.content')!.props.onRefresh());
  await flush();
  expect(text(screen, 'toast')).toContain('Data belum disinkronkan. Coba lagi.');
  expect(recount).toHaveBeenCalledTimes(1);
});

test('a page keeps what it holds when syncing starts under it', async () => {
  const built = vi.fn();
  function Held(): React.JSX.Element {
    useEffect(() => built(), []);
    return <Page />;
  }
  const tree = (sync?: () => Promise<string | null>) => (
    <ToastProvider>
      <ToastHost pullSync={sync}>
        <Held />
      </ToastHost>
    </ToastProvider>
  );
  screen = render(tree());
  screen.rerender(tree(() => Promise.resolve(null)));
  await flush();
  expect(screen.get('page.content').props['refreshControl']).toBeDefined();
  expect(built).toHaveBeenCalledTimes(1);
});

test('a sync that takes long goes on behind the page, which says it may be behind', async () => {
  const { control } = open(() => new Promise(() => undefined));
  act(() => control('page.content')!.props.onRefresh());
  await flush(PULL_LIMIT_MS - 1);
  expect(control('page.content')!.props.refreshing).toBe(true);
  await flush(1);
  expect(control('page.content')!.props.refreshing).toBe(false);
  expect(text(screen, 'toast')).toContain('Internet lambat. Data mungkin belum terbaru.');
  expect(recount).toHaveBeenCalledTimes(1);
});

test('a list is pulled on a place, and nothing is on a record, over a sheet, or where nothing syncs', () => {
  const sync = () => Promise.resolve(null);
  const list = (testID: string) => (
    <List
      state={{ kind: 'ready', items: ['a'] }}
      keyExtractor={(item) => item}
      renderRow={(item) => <Text>{item}</Text>}
      testID={testID}
    />
  );
  const place = open(
    sync,
    <AppShell title={t('auth.charts.title')} syncChip={null} avatar={null} overlay={list('over')}>
      {list('rows')}
    </AppShell>,
  );
  expect(place.control('rows')).toBeDefined();
  expect(place.control('over')).toBeUndefined();
  screen.unmount();
  expect(open(sync, <Page detail />).control('page.content')).toBeUndefined();
  screen.unmount();
  expect(open(undefined).control('page.content')).toBeUndefined();
});
