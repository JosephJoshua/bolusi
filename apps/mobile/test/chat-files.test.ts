// Files in the chat on a phone: what a picker's answer becomes, and what a sent file is handed to.
import type { StaffChatSentFile } from '@bolusi/modules/screen-kit';
import { describe, expect, test, vi } from 'vitest';

import { createPhoneChatFiles, type ChatFilePlatform } from '../src/media/chat-files.js';
import { phoneHandoff } from '../src/media/sent-files.js';

const identity = { tenantId: 't', storeId: 's', userId: 'u', deviceId: 'd' };
const ref = { mediaId: 'm', sha256: 'a'.repeat(64), sizeBytes: 5 };
const hand = {
  open: vi.fn(() => Promise.resolve('opened' as const)),
  save: vi.fn(() => Promise.resolve('savedGallery' as const)),
  share: vi.fn(() => Promise.resolve('shared' as const)),
};

function files(over: Partial<ChatFilePlatform>) {
  const drop = vi.fn();
  const media = {
    keepPickedDocument: vi.fn(() => Promise.resolve({ ...ref, mime: 'application/pdf' as const })),
    keepSavedVideo: vi.fn(() =>
      Promise.resolve({ ...ref, mime: 'video/mp4' as const, durationMs: 9_000 }),
    ),
  };
  const platform: ChatFilePlatform = {
    pickDocument: () => Promise.resolve(null),
    pickVideo: () => Promise.resolve(null),
    drop,
    hand,
    forget: () => undefined,
    ...over,
  };
  return { drop, media, chat: createPhoneChatFiles({ platform, media, identity }) };
}

describe('choosing a file', () => {
  test('an allowed document is kept under its name', async () => {
    const { chat } = files({
      pickDocument: () => Promise.resolve({ uri: 'c', name: 'Nota.pdf', mime: 'application/pdf' }),
    });
    expect(await chat.pick()).toMatchObject({ kind: 'file', name: 'Nota.pdf' });
  });

  test('any other kind is refused before it is kept, and its copy goes', async () => {
    const { chat, drop, media } = files({
      pickDocument: () =>
        Promise.resolve({
          uri: 'c',
          name: 'x.apk',
          mime: 'application/vnd.android.package-archive',
        }),
      pickVideo: () =>
        Promise.resolve({ uri: 'v', name: 'x.3gp', mime: 'video/3gpp', durationMs: 5 }),
    });
    expect([await chat.pick(), await chat.pickVideo()]).toEqual(['notAllowed', 'notVideo']);
    expect(drop.mock.calls).toEqual([['c'], ['v']]);
    expect(media.keepPickedDocument).not.toHaveBeenCalled();
    expect(media.keepSavedVideo).not.toHaveBeenCalled();
  });

  test('a clip from an iPhone goes as the MP4 it is, and none chosen is nothing', async () => {
    const { chat, media } = files({
      pickVideo: () =>
        Promise.resolve({ uri: 'v', name: 'a.MOV', mime: 'video/quicktime', durationMs: 9_000 }),
    });
    expect(await chat.pickVideo()).toMatchObject({ kind: 'video', durationMs: 9_000 });
    expect(media.keepSavedVideo).toHaveBeenCalledWith(identity, {
      uri: 'v',
      mime: 'video/mp4',
      durationMs: 9_000,
    });
    expect(await chat.pick()).toBeNull();
  });
});

describe('a sent file on the phone', () => {
  const photo: StaffChatSentFile = {
    ...ref,
    kind: 'image',
    mediaId: '01920000-0000-7000-8000-000000abcdef',
    mime: 'image/jpeg',
  };

  test('is handed over only once it was fetched and checked', async () => {
    const ready = phoneHandoff(() => Promise.resolve({ kind: 'ready', uri: 'plain' }), hand);
    expect(await ready.run('save', photo)).toBe('savedGallery');
    expect(hand.save).toHaveBeenCalledWith({
      uri: 'plain',
      name: 'Foto abcdef.jpg',
      mime: 'image/jpeg',
    });
    hand.open.mockClear();
    const refused = phoneHandoff(() => Promise.resolve({ kind: 'unavailable' }), hand);
    expect(await refused.run('open', photo)).toBe('unavailable');
    const changed = phoneHandoff(() => Promise.resolve({ kind: 'mismatch' }), hand);
    expect(await changed.run('open', photo)).toBe('failed');
    expect(hand.open).not.toHaveBeenCalled();
  });
});
