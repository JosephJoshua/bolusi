// The named copies a chat's file is handed over as: gone once saved, and as the person leaves.
import { useOnLeave } from '@bolusi/modules/screen-kit';
import { beforeEach, expect, test, vi } from 'vitest';

import { render } from '../../../packages/ui/test/render.js';

const phone = vi.hoisted(() => ({
  copies: new Set<string>(),
  room: 10_000_000_000,
  save: vi.fn<() => Promise<string>>(),
  open: vi.fn(() => Promise.resolve('opened')),
  close: vi.fn(() => Promise.resolve()),
  /** Runs while a copy is being made. */
  copying: (): void => undefined,
}));
vi.mock('expo', () => ({
  requireOptionalNativeModule: () => ({ save: phone.save, open: phone.open, close: phone.close }),
}));
vi.mock('expo-sharing', () => ({
  isAvailableAsync: () => Promise.resolve(true),
  shareAsync: () => new Promise(() => undefined),
}));
vi.mock('../src/media/native-documents.js', () => ({ pickChatDocument: vi.fn() }));
vi.mock('../src/media/native-gallery.js', () => ({ pickSavedVideo: vi.fn() }));
vi.mock('expo-file-system', () => {
  class Entry {
    readonly uri: string;
    readonly exists = true;
    constructor(...parts: (string | Entry)[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
    create(): void {}
    delete(): void {
      for (const uri of phone.copies) if (uri.startsWith(this.uri)) phone.copies.delete(uri);
    }
    copy(to: Entry): Promise<void> {
      phone.copying();
      phone.copies.add(to.uri);
      return Promise.resolve();
    }
  }
  return {
    File: Entry,
    Directory: Entry,
    Paths: {
      cache: 'file:///cache',
      get availableDiskSpace() {
        return phone.room;
      },
    },
  };
});

const { expoChatFiles } = await import('../src/media/native-sent-files.js');
const { phoneHandoff } = await import('../src/media/sent-files.js');
const FILE = { uri: 'file:///x', name: 'Nota.pdf', mime: 'application/pdf' } as const;

beforeEach(() => {
  phone.copies.clear();
  phone.open.mockClear();
  phone.close.mockClear();
  phone.save.mockReset();
  phone.copying = () => undefined;
});

test('a saved file leaves no copy in the app, whether it could be saved or not', async () => {
  phone.save.mockImplementationOnce(() => {
    expect(phone.copies.size).toBe(1);
    return Promise.resolve('downloads');
  });
  expect(await expoChatFiles.hand.save(FILE)).toBe('savedDownloads');
  expect(phone.copies.size).toBe(0);
  phone.save.mockRejectedValueOnce(new Error('full'));
  await expect(expoChatFiles.hand.save(FILE)).rejects.toThrow('full');
  expect(phone.copies.size).toBe(0);
});

test('a file that a full phone cannot take says so', async () => {
  phone.room = 1;
  phone.save.mockRejectedValueOnce(new Error('no space'));
  expect(await expoChatFiles.hand.save(FILE)).toBe('noRoom');
  phone.room = 10_000_000_000;
});

test('an opened file goes as the person locks, and as another takes their place', async () => {
  const Here = ({ user }: { readonly user: string | null }) => {
    useOnLeave(user, expoChatFiles.forget);
    return null;
  };
  const view = render(<Here user="a" />);
  await expoChatFiles.hand.open(FILE);
  view.rerender(<Here user="a" />);
  expect(phone.copies.size).toBe(1);
  expect(phone.close).not.toHaveBeenCalled();
  view.rerender(<Here user={null} />);
  expect(phone.copies.size).toBe(0);
  // An iPhone shows it over the lock.
  expect(phone.close).toHaveBeenCalledOnce();
  view.rerender(<Here user="b" />);
  await expoChatFiles.hand.open(FILE);
  view.rerender(<Here user="c" />);
  expect(phone.copies.size).toBe(0);
});

test('a share sheet still up as the person locks keeps no button waiting', async () => {
  const sharing = expoChatFiles.hand.share(FILE);
  await vi.waitFor(() => expect(phone.copies.size).toBe(1));
  await new Promise((done) => setTimeout(done));
  expoChatFiles.forget();
  expect(await sharing).toBe('cancelled');
});

test('a file still loading or being copied as the person locks goes nowhere', async () => {
  const sent = {
    kind: 'file',
    mediaId: 'm-1',
    sha256: 'a'.repeat(64),
    sizeBytes: 3,
    mime: 'application/pdf',
    name: 'Nota.pdf',
  } as const;
  for (const step of ['open', 'save'] as const) {
    const loading = phoneHandoff(() => {
      expoChatFiles.forget();
      return Promise.resolve({ kind: 'ready', uri: FILE.uri });
    }, expoChatFiles.hand);
    expect(await loading.run(step, sent)).toBe('cancelled');
    phone.copying = expoChatFiles.forget;
    expect(await expoChatFiles.hand[step](FILE)).toBe('cancelled');
    phone.copying = () => undefined;
  }
  expect([phone.open.mock.calls, phone.save.mock.calls, phone.copies.size]).toEqual([[], [], 0]);
});
