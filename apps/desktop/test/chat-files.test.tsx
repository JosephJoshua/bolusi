// Files in a question to Tanya AI (screen-kit/chat-files.tsx): what is sent, and what is not.
import { STOP_READY_MS, useChat, type PickedFile } from '@bolusi/modules/screen-kit';
import { ASK_FILE_MAX_BYTES } from '@bolusi/schemas';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

const bytes = (head: string, size = 16) => {
  const all = new Uint8Array(size);
  all.set([...head].map((char) => char.charCodeAt(0)));
  return all;
};
const XLSX = { name: 'harga.xlsx', bytes: bytes('PK') };

/** Stop answers only once a tap on it can no longer be the second half of one on Send. */
const stopReady = () => act(() => new Promise<void>((done) => setTimeout(done, STOP_READY_MS)));

function chat() {
  const asked: { question: string; files: readonly string[]; offered: boolean }[] = [];
  let next: Promise<PickedFile | null> = Promise.resolve(XLSX);
  const hook = renderHook(() =>
    useChat<string>({
      ask: (question, _conversation, { files, offered }) => {
        asked.push({ question, files: files.map(({ name }) => name), offered });
        return new Promise(() => undefined);
      },
      newId: () => 'id',
      keptOf: () => null,
      rate: () => Promise.resolve(),
      maxLength: 500,
      photoParts: {
        load: () => Promise.resolve({ kind: 'unavailable' }),
        read: () => Promise.resolve(null),
        pickFile: () => next,
      },
      photoQuestion: 'foto?',
      fileQuestion: 'dokumen?',
    }),
  );
  const now = () => hook.result.current;
  const add = (file: PickedFile | null | Promise<PickedFile | null>) =>
    act(async () => {
      next = Promise.resolve(file);
      now().files.add?.();
      await Promise.resolve();
    });
  return { now, add, asked };
}

describe('files in a question', () => {
  it('go with the words typed, or are asked about without any, and only once', async () => {
    const { now, add, asked } = chat();
    await add(XLSX);
    expect(now().canAsk).toBe(true);
    act(() => now().submit());
    expect(asked).toEqual([{ question: 'dokumen?', files: ['harga.xlsx'], offered: true }]);
    expect(now().files.staged).toEqual([]);
    expect(now().turns[0]?.files).toMatchObject([{ name: 'harga.xlsx', kind: 'sheet' }]);
    // Asked again after stopping, it goes along again.
    await stopReady();
    act(() => now().stop());
    act(() => now().again(now().turns[0]!.key));
    expect(asked[1]).toEqual(asked[0]);
  });

  it('are at most three', async () => {
    const { now, add } = chat();
    for (let i = 0; i < 3; i += 1) await add({ name: 'a.pdf', bytes: bytes('%PDF') });
    expect(now().full).toBe(true);
    expect(now().files.add).toBeUndefined();
    expect(now().files.bring(() => Promise.resolve(XLSX))).toBe(false);
    act(() => now().files.remove(now().files.staged[0]!.key));
    expect(now().files.add).toBeDefined();
  });

  it('are at most three when more are dropped at once', async () => {
    const { now } = chat();
    let taken: boolean[] = [];
    await act(async () => {
      const { files } = now();
      taken = [1, 2, 3, 4, 5].map(() => files.bring(() => Promise.resolve(XLSX)));
      await Promise.resolve();
    });
    expect(taken).toEqual([true, true, true, false, false]);
    expect(now().files.staged).toHaveLength(3);
    // One that turns out unreadable leaves its place, and sending frees them all.
    act(() => now().files.remove(now().files.staged[0]!.key));
    await act(async () => {
      now().files.bring(() => Promise.resolve({ name: 'a.docx', bytes: bytes('PK') }));
      await Promise.resolve();
    });
    act(() => now().submit());
    await act(async () => {
      const { files } = now();
      taken = [1, 2, 3, 4].map(() => files.bring(() => Promise.resolve(XLSX)));
      await Promise.resolve();
    });
    expect(taken).toEqual([true, true, true, false]);
  });

  it.each<[string, PickedFile, string]>([
    ['too large', { name: 'a.pdf', bytes: null }, 'tooLarge'],
    ['a Word document', { name: 'a.docx', bytes: bytes('PK') }, 'unreadable'],
    ['a program named as a sheet', { name: 'a.xlsx', bytes: bytes('MZ') }, 'unreadable'],
    ['empty', { name: 'a.csv', bytes: new Uint8Array() }, 'empty'],
  ])('one that is %s is not sent, and says why', async (_, file, trouble) => {
    const { now, add } = chat();
    await add(file);
    expect(now().files.trouble).toBe(trouble);
    expect(now().canAsk).toBe(false);
    await add(null);
    expect(now().files.trouble).toBeNull();
  });

  it('are counted together against the most a question carries', async () => {
    const { now, add } = chat();
    await add({ name: 'a.pdf', bytes: bytes('%PDF', ASK_FILE_MAX_BYTES - 10) });
    await add(XLSX);
    expect(now().files.staged).toHaveLength(1);
    expect(now().files.trouble).toBe('tooLarge');
  });

  it('one still being read is dropped with the conversation it was for', async () => {
    const { now, add } = chat();
    let read: (file: PickedFile) => void = () => undefined;
    await add(new Promise((resolve) => (read = resolve)));
    expect(now().files.reading).toBe(true);
    act(() => now().setQuestion('Ini apa?'));
    expect(now().canAsk).toBe(false);
    act(() => now().reset());
    await act(async () => read(XLSX));
    expect(now().files.staged).toEqual([]);
  });
});
