// What the phone's own side hands over of a share, sorted into words and files, with the native
// modules stood in for: the address of a file is never words, and nothing past the limits is kept.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { SHARED_TOTAL_BYTES, type SharedIn } from '../src/share-in/share-in.js';

const MB = 1024 * 1024;

const phone = vi.hoisted(() => ({
  os: 'android' as 'android' | 'ios',
  payloads: [] as { shareType: string; value: string; mimeType?: string }[],
  share: null as { text: string | null; uris: string[] } | null,
  /** The shared files: how big each is, what it is called, and the kind its app gives it. */
  files: new Map<string, { size: number; name: string; mime: string | null }>(),
  /** The files of the app's own, by address. */
  own: new Map<string, number>(),
  toMp4: vi.fn<(uri: string, to: string) => Promise<void>>(),
}));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
  Linking: { addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock('../src/media/native-gallery.js', () => ({ photoOf: vi.fn() }));
vi.mock('expo-sharing', () => ({
  getSharedPayloads: () => phone.payloads,
  clearSharedPayloads: () => {
    phone.payloads = [];
  },
}));
vi.mock('expo', () => ({
  requireOptionalNativeModule: () => ({
    hasShare: () => phone.share !== null,
    takeShare: () => {
      const { share } = phone;
      phone.share = null;
      return Promise.resolve(share);
    },
    aboutShared: (uri: string) => {
      const file = phone.files.get(uri);
      return Promise.resolve(file === undefined ? null : { name: file.name, mime: file.mime });
    },
    toMp4: phone.toMp4,
    copyShared: (uri: string, to: string, most: number) => {
      const file = phone.files.get(uri);
      if (file === undefined) return Promise.reject(new Error('not a shared file'));
      if (file.size > most) return Promise.resolve(false);
      phone.own.set(to, file.size);
      return Promise.resolve(true);
    },
  }),
}));
vi.mock('expo-file-system', () => {
  class Entry {
    readonly uri: string;
    constructor(...parts: (string | Entry)[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
    get exists(): boolean {
      return phone.own.has(this.uri);
    }
    get size(): number {
      return phone.own.get(this.uri) ?? 0;
    }
    create(): void {}
    delete(): void {
      phone.own.delete(this.uri);
    }
    copy(to: Entry): Promise<void> {
      phone.own.set(to.uri, this.size);
      return Promise.resolve();
    }
  }
  return { File: Entry, Directory: Entry, Paths: { cache: 'file:///cache' } };
});

const { expoShareIn, shareWaits } = await import('../src/share-in/native-share-in.js');

/** The share that opened the app, as the app hears it. */
async function heard(): Promise<SharedIn> {
  const share = await new Promise<SharedIn>((resolve) => {
    expoShareIn.subscribe(resolve);
  });
  await Promise.resolve();
  return share;
}
const shared = (
  files: Record<string, [name: string, mime: string | null, size?: number]>,
): void => {
  for (const [uri, [name, mime, size = 1_000]] of Object.entries(files)) {
    phone.files.set(uri, { name, mime, size });
  }
  phone.share = { text: null, uris: Object.keys(files) };
};

beforeEach(() => {
  phone.os = 'android';
  phone.payloads = [];
  phone.share = null;
  phone.files.clear();
  phone.own.clear();
});

describe('a share on Android', () => {
  test('a CSV and several texts are files, though expo-sharing calls their addresses words', async () => {
    shared({ 'content://a/1': ['stok.csv', 'text/csv'], 'content://a/2': ['catatan.txt', null] });
    phone.payloads = [
      { shareType: 'text', value: 'content://a/1', mimeType: 'text/csv' },
      { shareType: 'text', value: 'content://a/2', mimeType: 'text/plain' },
    ];
    const share = await heard();
    expect(share.text).toBe('');
    expect(share.pieces.map(({ name, mime }) => [name, mime])).toEqual([
      ['stok.csv', 'text/csv'],
      ['catatan.txt', 'text/plain'],
    ]);
    expoShareIn.drop(share);
  });

  test('words are words, but never the address of a file', async () => {
    phone.share = { text: 'LCD ada?', uris: [] };
    const words = await heard();
    expect(words).toMatchObject({ text: 'LCD ada?', pieces: [] });
    expoShareIn.drop(words);
    phone.share = { text: 'content://com.android.providers/7', uris: [] };
    const address = await heard();
    expect(address.text).toBe('');
    expoShareIn.drop(address);
  });

  test('one that may not be read is left out, and so is each past its own limit or that of all', async () => {
    shared({
      'content://a/big': ['Buku.pdf', 'application/pdf', 17 * MB],
      ...Object.fromEntries(
        [1, 2, 3, 4].map((n) => [
          `content://a/v${String(n)}`,
          [`v${String(n)}.mp4`, 'video/mp4', 40 * MB],
        ]),
      ),
    });
    phone.share?.uris.push('content://0@com.bolusi.app.SentFilesProvider/db');
    const share = await heard();
    expect(share.pieces.map(({ name }) => name)).toEqual(['v1.mp4', 'v2.mp4', 'v3.mp4']);
    expect(share.unread).toEqual([null]);
    expect(share.tooBig).toEqual([
      { name: 'Buku.pdf', most: 16 * MB, together: false },
      { name: 'v4.mp4', most: SHARED_TOTAL_BYTES, together: true },
    ]);
    expoShareIn.drop(share);
  });

  test('it waits from when it arrives until it is let go, so the app does not restart over it', async () => {
    expect(shareWaits()).toBe(false);
    phone.share = { text: 'x', uris: [] };
    expect(shareWaits()).toBe(true);
    const share = await heard();
    await vi.waitFor(() => expect(phone.share).toBeNull());
    expect(shareWaits()).toBe(true);
    expoShareIn.drop(share);
    expect(shareWaits()).toBe(false);
  });
});

test('on an iPhone the copies of the share extension are read and leave with it', async () => {
  phone.os = 'ios';
  const group = 'file:///private/Shared/AppGroup/X';
  phone.own.set(`${group}/IMG.MOV`, 300 * MB);
  phone.own.set(`${group}/Buku.pdf`, 17 * MB);
  phone.payloads = [
    { shareType: 'url', value: 'https://contoh.id' },
    { shareType: 'video', value: `${group}/IMG.MOV`, mimeType: 'video/quicktime' },
    { shareType: 'file', value: `${group}/Buku.pdf`, mimeType: 'application/pdf' },
    { shareType: 'file', value: 'file:///data/bolusi.db', mimeType: 'application/pdf' },
  ];
  const share = await heard();
  expect(share.text).toBe('https://contoh.id');
  expect(share.pieces.map(({ name }) => name)).toEqual(['IMG.MOV']);
  expect(share.tooBig.map(({ name }) => name)).toEqual(['Buku.pdf']);
  expect(share.unread).toEqual(['bolusi.db']);
  expect([...phone.own.keys()].filter((uri) => uri.startsWith(group))).toEqual([]);
  expoShareIn.drop(share);
});

test("an iPhone's clip is written anew once, and is still there after a lock", async () => {
  phone.os = 'ios';
  const from = 'file:///private/Shared/AppGroup/X/IMG.MOV';
  phone.own.set(from, 9 * MB);
  phone.payloads = [{ shareType: 'video', value: from, mimeType: 'video/quicktime' }];
  let written: () => void = () => undefined;
  phone.toMp4.mockImplementation(async (uri, to) => {
    if (!phone.own.has(uri) || phone.own.has(to)) throw new Error('not converted');
    await new Promise<void>((done) => (written = done));
    phone.own.set(to, MB);
  });
  const share = await heard();
  const { uri } = share.pieces[0]!;
  // The sheet asks again after a lock, while the first writing still runs, and once it is done.
  const asked = [expoShareIn.playable(uri), expoShareIn.playable(uri)];
  written();
  expect(await Promise.all(asked)).toEqual([`${uri}.mp4`, `${uri}.mp4`]);
  expect(await expoShareIn.playable(uri)).toBe(`${uri}.mp4`);
  expect(phone.toMp4).toHaveBeenCalledTimes(1);
  expect(await expoShareIn.sizeOf(uri)).toBe(9 * MB);
  // A send that a lock cut took the clip with it, and iOS stops a writing in the background.
  phone.own.delete(`${uri}.mp4`);
  phone.toMp4.mockRejectedValueOnce(new Error('stopped'));
  await expect(expoShareIn.playable(uri)).rejects.toThrow('stopped');
  const again = expoShareIn.playable(uri);
  await vi.waitFor(() => expect(phone.toMp4).toHaveBeenCalledTimes(3));
  written();
  expect(await again).toBe(`${uri}.mp4`);
  expoShareIn.drop(share);
});
