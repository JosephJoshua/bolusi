// Photos in a question to Tanya AI (screen-kit/chat-photos.tsx): what goes with which question.
import {
  draftReceipt,
  STOP_READY_MS,
  useChat,
  type ChatPhotoParts,
  type QuestionPhoto,
} from '@bolusi/modules/screen-kit';
import type { AskPhoto, MediaRef } from '@bolusi/schemas';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

const PHOTO_QUESTION = 'Tolong jelaskan foto ini.';

const refOf = (mediaId: string): MediaRef => ({
  mediaId,
  sha256: 'a'.repeat(64),
  mime: 'image/jpeg',
  type: 'image',
  sizeBytes: 10,
  capturedAt: 0,
  location: null,
  userId: 'u',
  deviceId: 'd',
});

/** Stop answers only once a tap on it can no longer be the second half of one on Send. */
const stopReady = () => act(() => new Promise<void>((done) => setTimeout(done, STOP_READY_MS)));

function chat(over: Partial<ChatPhotoParts> = {}) {
  const asked: { question: string; photos: readonly string[]; offered: boolean }[] = [];
  const answers: ((outcome: string) => void)[] = [];
  let taken = 0;
  const take = () => {
    taken += 1;
    return Promise.resolve({ mediaRef: refOf(`foto-${String(taken)}`) });
  };
  const photoParts: ChatPhotoParts = {
    capture: take,
    pick: take,
    keep: take,
    load: () => Promise.resolve({ kind: 'ready', uri: 'x' }),
    read: ({ mediaId }) => Promise.resolve({ mimeType: 'image/jpeg', image: mediaId }),
    ...over,
  };
  const hook = renderHook(() =>
    useChat<string>({
      ask: (question, _conversation, { photos, offered }) => {
        asked.push({ question, photos: photos.map(({ image }) => image), offered });
        return new Promise((resolve) => answers.push(resolve));
      },
      newId: () => 'id',
      keptOf: () => null,
      rate: () => Promise.resolve(),
      maxLength: 500,
      photoParts,
      photoQuestion: PHOTO_QUESTION,
      fileQuestion: '',
    }),
  );
  const now = () => hook.result.current;
  const add = (source: 'camera' | 'file' = 'camera') =>
    act(async () => {
      now().photos.add(source);
      await Promise.resolve();
    });
  return { now, add, asked, answers };
}

describe('photos in a question', () => {
  it('go with the words typed, or are asked about without any, and only once', async () => {
    const { now, add, asked, answers } = chat();
    expect(now().canAsk).toBe(false);
    await add();
    expect(now().canAsk).toBe(true);
    act(() => now().submit());
    expect(asked).toEqual([{ question: PHOTO_QUESTION, photos: ['foto-1'], offered: true }]);
    expect(now().photos.staged).toEqual([]);
    expect(now().turns[0]?.photos.map(({ key }) => key)).toEqual(['foto-1']);
    await act(async () => answers[0]?.('ya'));
    act(() => now().setQuestion('Berapa totalnya?'));
    act(() => now().submit());
    expect(asked[1]).toEqual({ question: 'Berapa totalnya?', photos: [], offered: false });
  });

  it('are at most three, one leaving room for another', async () => {
    const { now, add } = chat();
    for (let i = 0; i < 3; i += 1) await add();
    expect(now().photos.sources).toEqual([]);
    expect(now().photos.paste(new Blob())).toBe(false);
    act(() => now().photos.remove('foto-2'));
    expect(now().photos.staged.map(({ key }) => key)).toEqual(['foto-1', 'foto-3']);
    expect(now().photos.sources).toEqual(['camera', 'file']);
  });

  it('wait for one still being read, which a new conversation drops', async () => {
    let read: (photo: AskPhoto) => void = () => undefined;
    const { now, add } = chat({ read: () => new Promise((resolve) => (read = resolve)) });
    act(() => now().setQuestion('Ini apa?'));
    await add();
    expect(now().photos.reading).toBe(true);
    expect(now().canAsk).toBe(false);
    act(() => now().reset());
    await act(async () => read({ mimeType: 'image/jpeg', image: 'x' }));
    expect(now().photos.staged).toEqual([]);
    expect(now().photos.reading).toBe(false);
  });

  it('are waited for from the moment they are pasted, all of them', async () => {
    const kept: (() => void)[] = [];
    const { now, asked } = chat({
      keep: () =>
        new Promise((resolve) => {
          const mediaRef = refOf(`tempel-${String(kept.length + 1)}`);
          kept.push(() => resolve({ mediaRef }));
        }),
    });
    act(() => now().setQuestion('Ini apa?'));
    for (let i = 0; i < 3; i += 1) act(() => void now().photos.paste(new Blob()));
    let fourth = true;
    act(() => void (fourth = now().photos.paste(new Blob())));
    expect(fourth).toBe(false);
    for (const done of kept) {
      act(() => now().submit());
      expect(asked).toEqual([]);
      await act(async () => done());
    }
    act(() => now().submit());
    expect(asked).toEqual([
      { question: 'Ini apa?', photos: ['tempel-1', 'tempel-2', 'tempel-3'], offered: false },
    ]);
  });

  it('say when one cannot be read, and backing out says nothing', async () => {
    const unreadable = chat({ read: () => Promise.resolve(null) });
    await unreadable.add();
    expect(unreadable.now().photos.failed).toBe(true);
    const backed = chat({ capture: () => Promise.resolve(null) });
    await backed.add();
    expect(backed.now().photos.failed).toBe(false);
    expect(backed.now().photos.staged).toEqual([]);
  });

  it('go again with a question asked again', async () => {
    const { now, add, asked } = chat();
    await add();
    act(() => now().submit());
    await stopReady();
    act(() => now().stop());
    act(() => now().again(now().turns[0]!.key));
    expect(asked[1]).toEqual(asked[0]);
  });
});

describe('the receipt of a drafted cost', () => {
  const photo = (key: string, source: 'camera' | 'file'): QuestionPhoto => ({
    key,
    load: () => Promise.resolve({ kind: 'unavailable' }),
    own: { ref: refOf(key), source, sent: { mimeType: 'image/jpeg', image: 'x' } },
  });
  const cost = (replaces?: string[]) => ({
    turnId: 'b',
    draft: {
      kind: 'money.cost' as const,
      amountRp: 1,
      reason: 'x',
      categoryId: null,
      categoryName: null,
      ...(replaces === undefined ? {} : { replaces }),
    },
  });
  const turns = (a: readonly QuestionPhoto[], b: readonly QuestionPhoto[], askedBack = false) => [
    { key: 'a', photos: a, askedBack, work: [] },
    { key: 'b', photos: b, askedBack: false, work: [{ ...cost(), turnId: 'b' }] },
  ];

  it('is the one camera photo of its question, or of the one it corrects', () => {
    expect(draftReceipt(turns([], [photo('p', 'camera')]), cost())?.mediaId).toBe('p');
    expect(draftReceipt(turns([photo('q', 'camera')], []), cost(['a']))?.mediaId).toBe('q');
    expect(draftReceipt(turns([photo('q', 'camera')], []), cost())).toBeNull();
    // Tanya AI asked back about it first.
    expect(draftReceipt(turns([photo('q', 'camera')], [], true), cost())?.mediaId).toBe('q');
  });

  it('is found by a draft with its own id, and left out when two costs could own it', () => {
    const [before, asked] = turns([], [photo('p', 'camera')]);
    const order = { turnId: 'b', draft: { kind: 'purchasing.order' } };
    const second = { ...cost(), turnId: 'b2' };
    const among = (work: readonly (typeof second | typeof order)[]) => [
      before!,
      { ...asked!, work },
    ];
    expect(draftReceipt(among([order, second]), second)?.mediaId).toBe('p');
    expect(draftReceipt(among([cost(), second]), second)).toBeNull();
    expect(draftReceipt(among([cost(), second]), cost())).toBeNull();
    // Two filled in by the answer to a question back about the photo: neither has it.
    const back = turns([photo('q', 'camera')], [], true);
    const both = [back[0]!, { ...back[1]!, work: [cost(), second] }];
    expect(draftReceipt(both, second)).toBeNull();
    expect(draftReceipt(both, cost())).toBeNull();
    // Corrected later, it still is of one of the two.
    const later = { key: 'c', photos: [], askedBack: false, work: [] };
    expect(
      draftReceipt([...among([cost(), second]), later], { ...cost(['b2']), turnId: 'c' }),
    ).toBeNull();
  });

  it('is never a picked picture, one of several, or one read back from the server', () => {
    expect(draftReceipt(turns([], [photo('p', 'file')]), cost())).toBeNull();
    const two = [photo('p', 'camera'), photo('q', 'camera')];
    expect(draftReceipt(turns([], two), cost())).toBeNull();
    expect(draftReceipt(turns([], [{ ...photo('p', 'camera'), own: null }]), cost())).toBeNull();
  });
});
