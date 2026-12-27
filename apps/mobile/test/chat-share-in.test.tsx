// What another app shares into Bolusi: what goes to a chat and what is refused, who may find it,
// and that its copies go once it is sent or let go.
import {
  DEMO_CHAT_GROUP,
  createDemoChatController,
  demoChatState,
} from '@bolusi/device/models/chat/demo';
import { initI18n } from '@bolusi/i18n';
import { DOCUMENT_MAX_SIZE_BYTES, VIDEO_MAX_SIZE_BYTES } from '@bolusi/schemas';
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { fire, render } from '../../../packages/ui/test/render.js';
import { ShareInSheet } from '../src/screens/chat/ShareInSheet.js';
import {
  readyShare,
  sendShare,
  shareProgress,
  type ReadyPiece,
  type SharedIn,
  type SharedPiece,
  type ShareKeeper,
  type ShareProgress,
} from '../src/share-in/share-in.js';
import { SHARED_WAIT_MS, useSharedIn } from '../src/share-in/use-shared-in.js';

beforeAll(() => initI18n({ locale: 'id' }));

const piece = (name: string | null, mime: string | null): SharedPiece => ({
  uri: `file:///share/${name ?? 'x'}`,
  name,
  mime,
});
const share = (pieces: readonly SharedPiece[], over: Partial<SharedIn> = {}): SharedIn => ({
  id: 's-1',
  text: '',
  pieces,
  unread: [],
  tooBig: [],
  leftOut: false,
  ...over,
});
const port = (size = 1_000, length: number | null = 9_000) => ({
  sizeOf: () => Promise.resolve(size),
  lengthOf: () => Promise.resolve(length),
  playable: (uri: string) => Promise.resolve<string | null>(uri),
  full: () => false,
});

describe('sorting a share', () => {
  test('photos, clips and the allowed documents go along', async () => {
    const ready = await readyShare(
      share(
        [
          piece('a.jpg', 'image/jpeg'),
          piece('b.MOV', 'video/quicktime'),
          piece('Nota.pdf', 'application/pdf'),
          piece('stok.csv', 'application/octet-stream'),
        ],
        { text: '  Lihat ini  ' },
      ),
      port(),
    );
    expect(ready.pieces.map((one) => one.kind)).toEqual(['photo', 'video', 'file', 'file']);
    expect(ready).toMatchObject({ text: 'Lihat ini', refused: [] });
  });

  test.each([
    ['hadiah.apk', 'application/vnd.android.package-archive'],
    ['arsip.zip', 'application/zip'],
    ['makro.xlsm', 'application/vnd.ms-excel.sheet.macroEnabled.12'],
    ['gambar.svg', 'image/svg+xml'],
    ['halaman.html', 'text/html'],
    ['lagu.mp3', 'audio/mpeg'],
    ['lama.avi', 'video/x-msvideo'],
  ])('%s is refused by name', async (name, mime) => {
    const ready = await readyShare(share([piece(name, mime)]), port());
    expect(ready.pieces).toEqual([]);
    expect(ready.refused).toHaveLength(1);
    expect(ready.refused[0]).toContain(name);
  });

  test('too long, too big, unreadable and too many each say so', async () => {
    const clip = piece('a.mp4', 'video/mp4');
    const refusedOf = async (one: SharedIn, from = port()) => (await readyShare(one, from)).refused;
    const all = [
      await refusedOf(share([clip]), port(1_000, 61_000)),
      await refusedOf(share([clip]), port(VIDEO_MAX_SIZE_BYTES + 1)),
      await refusedOf(
        share([piece('n.pdf', 'application/pdf')]),
        port(DOCUMENT_MAX_SIZE_BYTES + 1),
      ),
      await refusedOf(share([], { unread: [null] })),
      await refusedOf(share([], { leftOut: true })),
      await refusedOf(share([], { tooBig: [{ name: 'a', most: 1, together: false }] })),
      await refusedOf(share([], { tooBig: [{ name: 'a', most: 1, together: true }] })),
      await refusedOf(share([clip]), { ...port(), playable: () => Promise.reject(new Error('x')) }),
      await refusedOf(share([clip]), {
        ...port(),
        sizeOf: () => Promise.reject(new Error('gone')),
        lengthOf: () => Promise.resolve(null),
      }),
    ];
    expect(all.map((one) => one.length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(new Set(all.flat()).size).toBeGreaterThanOrEqual(8);
  });
});

test('a clip goes as the phone wrote it anew, judged by its new size', async () => {
  const sizes: Record<string, number> = { mov: VIDEO_MAX_SIZE_BYTES * 4, mp4: 5_000_000 };
  const ready = await readyShare(
    share([{ uri: 'mov', name: 'IMG_1.MOV', mime: 'video/quicktime' }]),
    {
      ...port(),
      sizeOf: (uri) => Promise.resolve(sizes[uri] ?? 0),
      playable: () => Promise.resolve('mp4'),
    },
  );
  expect(ready).toMatchObject({ pieces: [{ kind: 'video', uri: 'mp4' }], refused: [] });
});

describe('sending a share', () => {
  const photo = (at: number): ReadyPiece => ({ kind: 'photo', uri: `p${String(at)}` });
  const file: ReadyPiece = {
    kind: 'file',
    uri: 'n',
    name: 'Nota.pdf',
    mime: 'application/pdf',
    sizeBytes: 5,
  };
  const ref = (id: string) => ({ mediaId: id, sha256: 'a'.repeat(64), sizeBytes: 5 });
  const keeper = (): ShareKeeper => ({
    photo: (uri) => Promise.resolve({ kind: 'image', ...ref(uri), mime: 'image/jpeg' }),
    video: () => Promise.resolve('videoNotKept'),
    file: vi.fn(() => Promise.resolve({ ...ref('n'), mime: 'application/pdf' as const })),
  });
  const parts = (over: Partial<Parameters<typeof sendShare>[0]> = {}) => {
    const send = vi.fn();
    return {
      send,
      input: {
        chat: { send },
        keeper: keeper(),
        pieces: [photo(1), photo(2), file],
        words: ' Ini ya ',
        conversationIds: ['c1', 'c2'],
        kept: new Map() as ShareProgress['kept'],
        full: () => false,
        goesOn: () => true,
        ...over,
      },
    };
  };

  test('photos go in one message with the words, a document in its own, to every chat', async () => {
    const { send, input } = parts();
    expect(await sendShare(input)).toEqual({ sent: true });
    expect(send.mock.calls.map((call) => [call[0], call[1], call[3].length])).toEqual([
      ['c1', 'Ini ya', 2],
      ['c1', '', 1],
      ['c2', 'Ini ya', 2],
      ['c2', '', 1],
    ]);
  });

  test('words alone go as a message', async () => {
    const { send, input } = parts({ pieces: [], conversationIds: ['c1'] });
    await sendShare(input);
    expect(send.mock.calls).toEqual([['c1', 'Ini ya']]);
  });

  test('one that cannot be kept stops all of it, and what is kept is not kept twice', async () => {
    const bad = parts();
    const refusing = { ...keeper(), file: () => Promise.resolve('notWhole' as const) };
    expect(await sendShare({ ...bad.input, keeper: refusing })).toMatchObject({ refused: file });
    expect(bad.send).not.toHaveBeenCalled();
    const again = { ...keeper(), photo: vi.fn() };
    expect(await sendShare({ ...bad.input, keeper: again })).toEqual({ sent: true });
    expect(again.photo).not.toHaveBeenCalled();
  });

  test('on a full phone it says so, where trying again would fail again', async () => {
    const noRoom = 'Penyimpanan HP hampir habis.';
    const { input } = parts({
      full: () => true,
      pieces: [photo(1)],
      keeper: { ...keeper(), photo: () => Promise.reject(new Error('storage is nearly full')) },
    });
    expect(await sendShare(input)).toMatchObject({ why: expect.stringContaining(noRoom) });
    const read = await readyShare(share([], { unread: ['a.pdf', 'b.pdf'] }), {
      ...port(),
      full: () => true,
    });
    expect(read.refused).toEqual([expect.stringContaining(noRoom)]);
  });

  test('let go while it is being kept, nothing is sent', async () => {
    const { send, input } = parts({ goesOn: () => false });
    expect(await sendShare(input)).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});

test('a lock while it is being kept loses nothing: the same share goes on after the PIN', async () => {
  const one = share([piece('Nota.pdf', 'application/pdf')]);
  // Keeping takes the shared copy, so it can be measured and kept only once.
  let taken = false;
  const once = {
    ...port(),
    sizeOf: () => (taken ? Promise.reject(new Error('gone')) : Promise.resolve(5)),
  };
  const file = vi.fn(async () => {
    if (taken) return 'notKept' as const;
    taken = true;
    return { mediaId: 'n', sha256: 'a'.repeat(64), sizeBytes: 5, mime: 'application/pdf' as const };
  });
  const keeper = { file } as unknown as ShareKeeper;
  const send = vi.fn();
  // The screen, each time it is there: after a lock it is a new one.
  const press = async (goesOn: boolean) => {
    const { ready, kept } = shareProgress(one, once);
    const { pieces, refused } = await ready;
    expect(refused).toEqual([]);
    return sendShare({
      chat: { send },
      keeper,
      pieces,
      words: '',
      conversationIds: ['c1'],
      kept,
      full: () => false,
      goesOn: () => goesOn,
    });
  };
  const [before, after] = await Promise.all([press(false), press(true)]);
  expect(before).toBeNull();
  expect(after).toEqual({ sent: true });
  expect(await press(true)).toEqual({ sent: true });
  expect(file).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(2);
});

test('what was written and ticked is still there after a lock', async () => {
  const now = (): number => Date.UTC(2026, 11, 16, 3);
  const controller = createDemoChatController(demoChatState(now()), now);
  const one = share([], { id: 's-lock', text: 'Lihat ini' });
  const sheet = (
    <ShareInSheet
      share={one}
      port={port()}
      chat={controller}
      keeper={{} as ShareKeeper}
      now={now}
      onSent={() => undefined}
      onClose={() => undefined}
    />
  );
  const before = render(sheet);
  await act(async () => undefined);
  const field = 'share-in-composer.field';
  fire(before.get(field), 'onChangeText', 'Stok hari ini');
  fire(before.get(`share-in-${DEMO_CHAT_GROUP}`), 'onPress');
  before.unmount();
  const after = render(sheet);
  await act(async () => undefined);
  expect(after.get(field).props['value']).toBe('Stok hari ini');
  expect(after.get('share-in-chosen')).not.toBeNull();
  after.unmount();
});

describe('holding a share', () => {
  type Held = ReturnType<typeof useSharedIn>;
  afterEach(() => vi.useRealTimers());
  const held = (userId: string | null) => {
    let hear: (one: SharedIn) => void = () => undefined;
    const drop = vi.fn();
    const from = {
      subscribe: (heard: (one: SharedIn) => void) => {
        hear = heard;
        return () => undefined;
      },
      drop,
    };
    const result = { current: { share: null, done: () => undefined } as Held };
    const Holder = ({ user }: { readonly user: string | null }) => {
      result.current = useSharedIn(from, user);
      return null;
    };
    const view = render(<Holder user={userId} />);
    return {
      result,
      drop,
      rerender: ({ user }: { readonly user: string | null }) =>
        view.rerender(<Holder user={user} />),
      bring: (one: SharedIn) => act(() => hear(one)),
    };
  };
  const one = share([piece('a.jpg', 'image/jpeg')]);

  test('it waits for the PIN, and is let go when that takes too long', () => {
    vi.useFakeTimers();
    const { result, drop, bring } = held(null);
    bring(one);
    expect(result.current.share).toBe(one);
    act(() => vi.advanceTimersByTime(SHARED_WAIT_MS));
    expect(result.current.share).toBeNull();
    expect(drop).toHaveBeenCalledWith(one);
  });

  test('it is for whoever unlocked first, and nobody after them', () => {
    const { result, drop, bring, rerender } = held(null);
    bring(one);
    rerender({ user: 'a' });
    expect(result.current.share).toBe(one);
    rerender({ user: null });
    rerender({ user: 'b' });
    expect(result.current.share).toBeNull();
    expect(drop).toHaveBeenCalledWith(one);
  });

  test('a newer one takes its place, and a sent one is deleted', () => {
    const { result, drop, bring } = held('a');
    bring(one);
    const next = share([], { id: 's-2', text: 'x' });
    bring(next);
    expect(drop.mock.calls).toEqual([[one]]);
    act(() => result.current.done(one));
    expect(result.current.share).toBe(next);
    act(() => result.current.done(next));
    expect(result.current.share).toBeNull();
    expect(drop).toHaveBeenLastCalledWith(next);
  });
});
