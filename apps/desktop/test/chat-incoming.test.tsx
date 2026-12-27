// Several photos in one staff chat message, chosen, pasted or dropped, and what a press on an
// address or a number in a message does (chat/incoming.tsx, chat/links.tsx, staff-chat-photos.tsx).
import {
  createDemoChatController,
  DEMO_CHAT_DIRECT,
  DEMO_CHAT_STORE,
  demoChatState,
} from '@bolusi/device/models/chat/demo';
import { stagedIn } from '@bolusi/device/models/chat/state';
import { initI18n } from '@bolusi/i18n';
import {
  useStaffChat,
  useStaffChatRoom,
  type BroughtFile,
  type CapturedMedia,
  type StaffChatPhotos,
} from '@bolusi/modules/screen-kit';
import { TooltipProvider } from '@bolusi/ui-web';
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { ChatPage } from '../src/renderer/chat/ChatPage.js';
import { refuseStrayFiles } from '../src/renderer/stray-files.js';

const NOW = Date.UTC(2026, 11, 16, 3);
const T = 'desktop.chat';

beforeAll(() => initI18n({ locale: 'id' }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

let taken = 0;
const photo = (): CapturedMedia => {
  taken += 1;
  return {
    mediaRef: {
      mediaId: `foto-${String(taken)}`,
      sha256: 'a'.repeat(64),
      mime: 'image/jpeg',
      type: 'image',
      sizeBytes: 10,
      capturedAt: 0,
      location: null,
      userId: 'u',
      deviceId: 'd',
    },
  };
};
const file = (name: string, type: string): File => new File(['x'], name, { type });
const picture = (n = 1): File => file(`${String(n)}.png`, 'image/png');
const pictures = (n: number): File[] => Array.from({ length: n }, (_, at) => picture(at));
const PDF = file('nota.pdf', 'application/pdf');
const CLIP = file('rusak.mp4', 'video/mp4');
const kept = {
  kind: 'file',
  mediaId: 'pdf',
  sha256: 'b'.repeat(64),
  mime: 'application/pdf',
  sizeBytes: 1,
  name: 'nota.pdf',
} as const;

function room(over: Partial<Parameters<typeof useStaffChatRoom>[0]> = {}) {
  const chat = createDemoChatController(demoChatState(NOW), () => NOW);
  const send = vi.spyOn(chat, 'send');
  const hook = renderHook(() =>
    useStaffChatRoom({
      actions: chat,
      conversationId: DEMO_CHAT_DIRECT,
      draft: '',
      unread: 0,
      lastSeq: 0,
      seen: true,
      pick: () => Promise.resolve(photo()),
      keepPhoto: () => Promise.resolve(photo()),
      keepFile: () => Promise.resolve(kept),
      ...over,
    }),
  );
  const now = () => hook.result.current;
  const bring = (...files: readonly BroughtFile[]) =>
    act(async () => {
      now().bring(files);
      await new Promise((done) => setTimeout(done, 0));
    });
  return { now, bring, send };
}

describe('photos brought into a message', () => {
  it('are kept with those already chosen, removed one by one, and sent together', async () => {
    const { now, bring, send } = room();
    await bring(...pictures(2));
    await bring(picture());
    const [first, second, third] = now().photos;
    act(() => now().removePhoto(second!.mediaId));
    act(() => now().submit());
    expect(send.mock.calls[0]?.[3]).toEqual([first, third]);
    expect(now().photos).toEqual([]);
  });

  it('are at most ten: the first ones stay and the rest are said to be left out', async () => {
    const keepPhoto = vi.fn(() => Promise.resolve(photo()));
    const { now, bring } = room({ keepPhoto });
    await bring(...pictures(8));
    expect(now().photoNote).toBeNull();
    // Two drops in the same moment share the two places left.
    await act(async () => {
      now().bring([picture()]);
      now().bring(pictures(5));
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(now().photos).toHaveLength(10);
    expect(now().photoNote).toBe('most');
    expect(now().bringing).toBe('most');
    // What is over the limit is never kept on the device.
    expect(keepPhoto).toHaveBeenCalledTimes(10);
    act(() => now().removePhoto(now().photos[0]!.mediaId));
    expect([now().photoNote, now().bringing]).toEqual([null, 'open']);
  });

  it('hold the message until all are here, one at a time', async () => {
    const waiting: (() => void)[] = [];
    const { now, bring, send } = room({
      keepPhoto: () => new Promise((resolve) => waiting.push(() => resolve(photo()))),
    });
    act(() => now().setText('Ini fotonya'));
    await bring(...pictures(2));
    expect(waiting).toHaveLength(1);
    expect([now().photosComing, now().canSend]).toEqual([true, false]);
    act(() => now().submit());
    expect(send).not.toHaveBeenCalled();
    await act(async () => waiting[0]!());
    await waitFor(() => expect(waiting).toHaveLength(2));
    await act(async () => waiting[1]!());
    await waitFor(() => expect(now().canSend).toBe(true));
    expect(now().photos).toHaveLength(2);
  });

  it('one that cannot be read is said, and the others stay', async () => {
    let n = 0;
    const { now, bring } = room({
      keepPhoto: () => {
        n += 1;
        return n === 2 ? Promise.reject(new Error('no picture')) : Promise.resolve(photo());
      },
    });
    await bring(...pictures(3));
    expect([now().photos.length, now().photoFailed, now().photosComing]).toEqual([2, true, false]);
  });

  it('are taken beside nothing else: a document or a video goes alone', async () => {
    const program = file('hadiah.apk', 'application/vnd.android.package-archive');
    const { now, bring } = room();
    await bring(program);
    expect([now().photoNote, now().photos.length]).toEqual(['notPhoto', 0]);
    await bring(PDF);
    expect([now().photoNote, now().file]).toEqual([null, kept]);
    // Beside a document nothing else goes.
    await bring(picture());
    expect([now().photoNote, now().photos.length, now().bringing]).toEqual([
      'blocked',
      0,
      'blocked',
    ]);
    const mixed = room();
    await mixed.bring(picture(), PDF);
    expect([mixed.now().photos.length, mixed.now().file, mixed.now().photoNote]).toEqual([
      1,
      null,
      'oneFile',
    ]);
    const two = room();
    await two.bring(PDF, PDF);
    expect([two.now().file, two.now().photoNote]).toEqual([null, 'oneFile']);
    const clip = {
      kind: 'video',
      mediaId: 'clip',
      sha256: 'c'.repeat(64),
      mime: 'video/mp4',
      sizeBytes: 1,
      durationMs: 9_000,
    } as const;
    const film = room({ keepVideo: () => Promise.resolve(clip) });
    await film.bring(CLIP);
    expect([film.now().video, film.now().photoNote]).toEqual([clip, null]);
    const long = room({ keepVideo: () => Promise.resolve('videoTooLong') });
    await long.bring(CLIP);
    expect([long.now().video, long.now().fileTrouble]).toEqual([null, 'videoTooLong']);
  });

  it('are not put into an earlier message being changed', async () => {
    const { now, bring } = room();
    act(() => now().edit({ messageId: 'x', author: 'Anda', text: 'Jam 5' }));
    await bring(picture());
    expect(now().photoNote).toBe('blocked');
    act(() => now().cancel());
    expect(now().photos).toEqual([]);
  });

  it('are chosen together where the device can, for as many places as are left', async () => {
    const pickMany = vi.fn(() => Promise.resolve([() => Promise.resolve(photo())]));
    const { now, bring } = room({ pickMany });
    await bring(...pictures(7));
    await act(async () => {
      now().addPhoto('file');
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(pickMany).toHaveBeenCalledWith(3);
    expect(now().photos).toHaveLength(8);
  });
});

const PHOTOS: StaffChatPhotos = {
  keep: () => Promise.resolve(photo()),
  load: () => Promise.resolve({ kind: 'unavailable' }),
};

function page(open = DEMO_CHAT_DIRECT) {
  render(
    <TooltipProvider>
      <ChatPage
        controller={createDemoChatController(demoChatState(NOW), () => NOW)}
        now={() => NOW}
        offline={false}
        initialOpen={open}
        photos={PHOTOS}
      />
    </TooltipProvider>,
  );
  return screen.getByTestId(`${T}.room`);
}
const staged = () => screen.queryByTestId(`${T}.staged`)?.querySelectorAll('li').length ?? 0;
const data = (files: readonly File[], text = '') => ({
  files,
  types: files.length > 0 ? ['Files'] : ['text/plain'],
  getData: (type: string) => (type === 'text/plain' ? text : ''),
});

describe('the open conversation on the PC', () => {
  it('shows where to let files go, and takes them wherever they are let go in it', async () => {
    const room = page();
    const lines = screen.getByTestId(`${T}.lines`);
    fireEvent.dragOver(lines, { dataTransfer: data([picture()]) });
    expect(screen.getByTestId(`${T}.drop`).textContent).toBe(
      'Lepaskan foto, video, atau dokumen di sini',
    );
    // Text dragged over it is none of its business.
    fireEvent.dragLeave(room, { relatedTarget: document.body });
    expect(screen.queryByTestId(`${T}.drop`)).toBeNull();
    const drop = createEvent.drop(lines, { dataTransfer: data(pictures(2)) });
    fireEvent(lines, drop);
    expect(drop.defaultPrevented).toBe(true);
    await waitFor(() => expect(staged()).toBe(2));
  });

  it('takes a pasted picture, and leaves pasted text to the field', async () => {
    page();
    const field = screen.getByTestId(`${T}.composer.field`);
    const text = createEvent.paste(field, { clipboardData: data([picture()], 'LCD A12') });
    fireEvent(field, text);
    expect(text.defaultPrevented).toBe(false);
    expect(staged()).toBe(0);
    const image = createEvent.paste(field, { clipboardData: data([picture()]) });
    fireEvent(field, image);
    expect(image.defaultPrevented).toBe(true);
    await waitFor(() => expect(staged()).toBe(1));
  });

  it('opens an address in the browser and asks what to do with a number', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    page(DEMO_CHAT_STORE);
    const [number, address] = screen.getAllByTestId(`${T}.link`);
    const press = createEvent.click(address!);
    fireEvent(address!, press);
    expect(press.defaultPrevented).toBe(true);
    expect(opened).toHaveBeenLastCalledWith(address!.textContent, '_blank', 'noopener');
    expect(address!.getAttribute('href')).toBe(address!.textContent);
    fireEvent.keyDown(number!, { key: 'Enter' });
    expect(screen.queryByRole('menuitem', { name: 'Telepon' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Chat di WhatsApp' }));
    expect(opened).toHaveBeenLastCalledWith(
      'https://wa.me/6281234567890?text=',
      '_blank',
      'noopener',
    );
  });
});

it('a file let go where nothing takes it never opens in place of the app', () => {
  const stop = refuseStrayFiles(window);
  const stray = createEvent.drop(document.body, { dataTransfer: data([picture()]) });
  fireEvent(document.body, stray);
  expect(stray.defaultPrevented).toBe(true);
  const words = createEvent.drop(document.body, { dataTransfer: data([], 'LCD') });
  fireEvent(document.body, words);
  expect(words.defaultPrevented).toBe(false);
  stop();
});

describe('photos whose conversation is left while they are made ready', () => {
  /** The open conversation as a screen draws it: what waits there comes from the controller. */
  function opened(
    chat: ReturnType<typeof createDemoChatController>,
    at: () => number,
    keepPhoto: () => Promise<CapturedMedia>,
  ) {
    return renderHook(() => {
      const here = stagedIn(useStaffChat(chat), DEMO_CHAT_DIRECT, at());
      return useStaffChatRoom({
        actions: chat,
        conversationId: DEMO_CHAT_DIRECT,
        draft: chat.state().drafts.get(DEMO_CHAT_DIRECT) ?? '',
        staged: here.staged,
        filesGone: here.filesGone,
        unread: 0,
        lastSeq: 0,
        seen: true,
        keepPhoto,
        keepFile: () => Promise.resolve(kept),
      });
    });
  }
  const settled = () => act(() => new Promise<void>((done) => setTimeout(done, 0)));

  it('wait in its field, also when it was opened again and written in meanwhile', async () => {
    const chat = createDemoChatController(demoChatState(NOW), () => NOW);
    const coming: ((media: CapturedMedia) => void)[] = [];
    const keep = () => new Promise<CapturedMedia>((done) => coming.push(done));
    const first = opened(chat, () => NOW, keep);
    act(() => first.result.current.bring(pictures(3)));
    await settled();
    coming[0]!(photo());
    await settled();
    expect(first.result.current.photos).toHaveLength(1);
    first.unmount();
    coming[1]!(photo());
    await settled();
    expect(stagedIn(chat.state(), DEMO_CHAT_DIRECT, NOW).staged.photos).toHaveLength(2);

    const again = opened(chat, () => NOW, keep);
    act(() => again.result.current.bring(pictures(1)));
    act(() => again.result.current.setText('LCD-nya'));
    act(() => again.result.current.reply({ messageId: 'x', author: 'Ani', text: 'Mana?' }));
    coming[2]!(photo());
    await settled();
    expect(again.result.current.photos).toHaveLength(3);
    coming[3]!(photo());
    await settled();
    expect(again.result.current.photos).toHaveLength(4);
    expect(again.result.current.replying?.author).toBe('Ani');
    again.unmount();
    expect(stagedIn(chat.state(), DEMO_CHAT_DIRECT, NOW).staged.photos).toHaveLength(4);
  });

  it('are not sent, and said to be gone, once the device has deleted them', async () => {
    let now = NOW;
    const chat = createDemoChatController(demoChatState(NOW), () => now);
    const send = vi.spyOn(chat, 'send');
    const open = opened(
      chat,
      () => NOW,
      () => Promise.resolve(photo()),
    );
    act(() => open.result.current.bring(pictures(1)));
    await settled();
    now += 20 * 60 * 60 * 1000;
    // Kept again hours later: the photo's day still runs from when it was added.
    act(() => open.result.current.reply({ messageId: 'x', author: 'Ani', text: 'Mana?' }));
    now += 5 * 60 * 60 * 1000;
    act(() => open.result.current.setText('Ini fotonya'));
    act(() => open.result.current.submit());
    expect(send).not.toHaveBeenCalled();
    expect(open.result.current).toMatchObject({
      photos: [],
      photoNote: 'gone',
      text: 'Ini fotonya',
    });
    act(() => open.result.current.submit());
    expect(send).toHaveBeenCalledTimes(1);
  });
});
