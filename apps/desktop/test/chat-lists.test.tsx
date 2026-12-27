// Several chats or messages at once (product-scope.md, "Internal chat"): only the unread chats,
// messages ticked together, a day to go to, stars and the chats kept at the top. The hooks both
// apps use, and the PC's page around them.
import {
  createDemoChatController,
  DEMO_CHAT_DIRECT,
  DEMO_CHAT_GROUP,
  DEMO_CHAT_STORE,
  demoChatState,
} from '@bolusi/device/models/chat/demo';
import { initI18n } from '@bolusi/i18n';
import {
  useStaffChatDay,
  useStaffChatSelection,
  useStaffChatUnread,
} from '@bolusi/modules/screen-kit';
import { TooltipProvider } from '@bolusi/ui-web';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatPage } from '../src/renderer/chat/ChatPage.js';

const NOW = Date.UTC(2026, 11, 16, 3);
const DAY = 86_400_000;
const T = 'desktop.chat';

beforeAll(() => initI18n({ locale: 'id' }));
beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});
afterEach(cleanup);

describe('only the unread chats', () => {
  it('and a search never narrow the list together', () => {
    const clear = vi.fn();
    const idle = { text: '', kinds: [], starred: false, clear };
    const { result, rerender } = renderHook((search) => useStaffChatUnread(search), {
      initialProps: idle,
    });
    act(() => result.current.toggle());
    expect(clear).toHaveBeenCalledTimes(1);
    expect(result.current.on).toBe(true);
    rerender({ ...idle, text: 'nota' });
    expect(result.current.on).toBe(false);
    // The search cleared, the whole list is back.
    rerender(idle);
    expect(result.current.on).toBe(false);
  });
});

describe('messages ticked together', () => {
  const all = (chosen: ReadonlySet<string>) => [...chosen];

  it('stop at the most that go together, and say so until one is let go', () => {
    const { result } = renderHook(() => useStaffChatSelection({ stands: all, most: 2 }));
    act(() => result.current.start('a'));
    act(() => result.current.toggle('b'));
    act(() => result.current.toggle('c'));
    expect([...result.current.chosen]).toEqual(['a', 'b']);
    expect(result.current.full).toBe(true);
    act(() => result.current.toggle('b'));
    expect([...result.current.chosen]).toEqual(['a']);
    expect(result.current.full).toBe(false);
    act(() => result.current.toggle('a'));
    expect(result.current.active).toBe(false);
  });

  it('let one go that was deleted meanwhile, and end when none is left', () => {
    const { result, rerender } = renderHook(
      ({ stands }) => useStaffChatSelection({ stands, most: 2 }),
      { initialProps: { stands: all } },
    );
    act(() => result.current.start('a'));
    act(() => result.current.toggle('b'));
    rerender({ stands: (chosen) => all(chosen).filter((id) => id !== 'a') });
    expect([...result.current.chosen]).toEqual(['b']);
    act(() => result.current.toggle('c'));
    expect([...result.current.chosen]).toEqual(['b', 'c']);
    act(() => result.current.toggle('d'));
    expect(result.current.full).toBe(true);
    rerender({ stands: (chosen) => all(chosen).filter((id) => id !== 'c') });
    expect(result.current.full).toBe(false);
    rerender({ stands: () => [] });
    expect(result.current.active).toBe(false);
  });
});

describe('a day to go to', () => {
  type Answer = Awaited<ReturnType<Parameters<typeof useStaffChatDay>[0]['find']>>;

  it('asks for the store day, and says when a later one opened', async () => {
    const onFound = vi.fn();
    // 01.00 in Papua on the 10th is still the 9th in UTC.
    const day = Date.UTC(2026, 11, 9, 16);
    const answers: Answer[] = [
      { ok: true, value: { message: { id: 'm1', receivedAt: day + 3_600_000 } } },
      { ok: true, value: { message: { id: 'm2', receivedAt: day + 2 * DAY } } },
    ];
    const find = vi.fn(() => Promise.resolve(answers.shift()!));
    const { result } = renderHook(() => useStaffChatDay({ conversationId: 'c', find, onFound }));
    await act(async () => result.current.choose(day));
    expect(find).toHaveBeenCalledWith('c', '2026-12-10');
    expect(onFound).toHaveBeenLastCalledWith('m1', day, null);
    await act(async () => result.current.choose(day));
    expect(onFound).toHaveBeenLastCalledWith('m2', day, day + 2 * DAY);
  });

  it('says why nothing opened, and drops an answer for a day no longer asked for', async () => {
    const onFound = vi.fn();
    const waiting: ((answer: Answer) => void)[] = [];
    const find = () => new Promise<Answer>((resolve) => waiting.push(resolve));
    const { result } = renderHook(() => useStaffChatDay({ conversationId: 'c', find, onFound }));
    act(() => result.current.choose(NOW - DAY));
    act(() => result.current.choose(NOW));
    await act(async () =>
      waiting[0]!({ ok: true, value: { message: { id: 'old', receivedAt: NOW } } }),
    );
    expect(onFound).not.toHaveBeenCalled();
    expect(result.current.asking).toBe(NOW);
    await act(async () => waiting[1]!({ ok: true, value: { message: null } }));
    expect(result.current.trouble).toEqual({ kind: 'none', day: NOW });
    act(() => result.current.choose(NOW));
    await act(async () => waiting[2]!({ ok: false, reason: 'offline' }));
    expect(result.current.trouble?.kind).toBe('offline');
  });
});

describe('the page on the PC', () => {
  const show = (initialOpen?: string) => {
    const controller = createDemoChatController(demoChatState(NOW), () => NOW);
    render(
      <TooltipProvider>
        <ChatPage
          controller={controller}
          now={() => NOW}
          offline={false}
          initialOpen={initialOpen}
        />
      </TooltipProvider>,
    );
    return controller;
  };
  const row = (id: string) => screen.queryByTestId(`${T}.row.${id}`);
  const menuOf = (box: HTMLElement, label: string) => {
    fireEvent.keyDown(within(box).getByTestId(`${T}.more`), { key: 'Enter' });
    // What is seldom done is a menu of its own inside.
    if (screen.queryByRole('menuitem', { name: label }) === null) {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Lainnya' }));
    }
    fireEvent.click(screen.getByRole('menuitem', { name: label }));
  };
  // Without the newest, which the server turned down and cannot be ticked.
  const own = () =>
    screen
      .getAllByTestId(`${T}.message`)
      .filter((one) => one.className.includes('items-end'))
      .slice(0, -1);
  const theirs = () =>
    screen.getAllByTestId(`${T}.message`).filter((one) => one.className.includes('items-start'));
  const tick = (box: HTMLElement) =>
    fireEvent.click(screen.getByTestId(`${T}.select.${box.dataset['message']!}`));

  it('keeps a chat opened from the unread ones listed while it is open, with a way back', () => {
    show();
    const everything = screen.getAllByTestId(new RegExp(`^${T}\\.row\\.`)).length;
    fireEvent.click(screen.getByTestId(`${T}.onlyUnread`));
    const unread = screen.getAllByTestId(new RegExp(`^${T}\\.row\\.`)).length;
    expect(unread).toBeLessThan(everything);
    expect(row(DEMO_CHAT_STORE)).not.toBeNull();
    fireEvent.click(row(DEMO_CHAT_STORE)!);
    expect(row(DEMO_CHAT_STORE)).not.toBeNull();
    fireEvent.click(screen.getByTestId(`${T}.unreadAll`));
    expect(screen.getAllByTestId(new RegExp(`^${T}\\.row\\.`))).toHaveLength(everything);
  });

  it('ticks several messages; Escape ends that before anything else', async () => {
    show(DEMO_CHAT_DIRECT);
    const mine = own().at(-1)!;
    menuOf(mine, 'Pilih beberapa pesan');
    const box = () => screen.getByTestId(`${T}.select.${mine.dataset['message']!}`);
    expect(box().getAttribute('aria-checked')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(box()));
    expect(screen.queryByTestId(`${T}.composer.field`)).toBeNull();
    tick(theirs().at(-1)!);
    expect(screen.getByTestId(`${T}.select.bar`).textContent).toContain('2 dipilih');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByTestId(`${T}.select.bar`)).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId(`${T}.composer.field`)),
    );
  });

  it("deletes only one's own of the ticked ones, and says so first", () => {
    const controller = show(DEMO_CHAT_DIRECT);
    const removeAll = vi.spyOn(controller, 'removeAll');
    const mine = own().at(-1)!;
    menuOf(mine, 'Pilih beberapa pesan');
    tick(theirs().at(-1)!);
    fireEvent.click(screen.getByTestId(`${T}.select.delete`));
    const ask = screen.getByTestId(`${T}.select.deleteAsk`);
    expect(ask.textContent).toContain('Hapus 1 pesan?');
    expect(ask.textContent).toContain('1 pesan orang lain tidak ikut terhapus.');
    expect(removeAll).not.toHaveBeenCalled();
    // Escape on the question leaves the ticks.
    fireEvent.keyDown(ask, { key: 'Escape' });
    expect(screen.getByTestId(`${T}.select.bar`).textContent).toContain('2 dipilih');
    fireEvent.click(screen.getByTestId(`${T}.select.delete`));
    fireEvent.click(screen.getByRole('button', { name: 'Hapus pesan' }));
    expect(removeAll).toHaveBeenCalledWith([mine.dataset['message']]);
    expect(screen.queryByTestId(`${T}.select.bar`)).toBeNull();
  });

  it('forwards the ticked ones together, oldest first', () => {
    const controller = show(DEMO_CHAT_DIRECT);
    const forward = vi.spyOn(controller, 'forward');
    const [older, newer] = theirs().slice(-2);
    menuOf(newer!, 'Pilih beberapa pesan');
    tick(older!);
    fireEvent.click(screen.getByTestId(`${T}.select.forward`));
    expect(screen.getByTestId(`${T}.forward`).textContent).toContain('2 pesan');
    fireEvent.click(screen.getByTestId(`${T}.forward.${DEMO_CHAT_GROUP}`));
    fireEvent.click(screen.getByTestId(`${T}.forward.submit`));
    expect(forward).toHaveBeenCalledWith(
      [older!.dataset['message'], newer!.dataset['message']],
      [DEMO_CHAT_GROUP],
    );
    expect(screen.getByText('2 pesan diteruskan.')).toBeTruthy();
  });

  it('lists the starred messages, and one whose star is taken back leaves', async () => {
    show(DEMO_CHAT_DIRECT);
    const mine = own().at(-1)!;
    menuOf(mine, 'Beri bintang');
    expect(within(own().at(-1)!).getByTestId(`${T}.starred`)).toBeTruthy();
    fireEvent.click(screen.getByTestId(`${T}.starredOnly`));
    await waitFor(() => expect(screen.getAllByTestId(`${T}.find`).length).toBe(2));
    menuOf(own().at(-1)!, 'Hapus bintang');
    await waitFor(() => expect(screen.getAllByTestId(`${T}.find`).length).toBe(1));
  });

  it('keeps a chat at the top and marks it', () => {
    show();
    const rows = () =>
      screen.getAllByTestId(new RegExp(`^${T}\\.row\\.`)).map((one) => one.dataset['testid']);
    const last = rows().at(-1)!;
    fireEvent.contextMenu(screen.getByTestId(last));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Taruh di atas' }));
    expect(rows().slice(0, 2)).toContain(last);
    expect(within(screen.getByTestId(last)).getByTestId(`${T}.topMark`)).toBeTruthy();
  });
});
