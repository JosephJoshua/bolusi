// What can be done with a file somebody sent, and a place to send: the shared hooks, and what the
// window does with the bytes.
import {
  accuracyText,
  useStaffChatHand,
  useStaffChatPlace,
  type LocationAccess,
  type StaffChatHanded,
  type StaffChatHandoff,
  type StaffChatSentFile,
} from '@bolusi/modules/screen-kit';
import { initI18n } from '@bolusi/i18n';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import {
  clipMimeOf,
  forgetOpenedFiles,
  sentName,
  windowHandoff,
} from '../src/renderer/chat/files.js';

beforeAll(() => initI18n({ locale: 'id' }));

const base = { sha256: 'a'.repeat(64), sizeBytes: 3 };
const SHEET: StaffChatSentFile = {
  ...base,
  kind: 'file',
  mediaId: 'm-1',
  mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  name: 'Stok.xlsx',
};
const PHOTO: StaffChatSentFile = {
  ...base,
  kind: 'image',
  mediaId: '01920000-0000-7000-8000-000000abcdef',
  mime: 'image/jpeg',
};

describe('the buttons of a sent file', () => {
  it('do one thing at a time and say what it came to', async () => {
    let end: (outcome: StaffChatHanded) => void = () => undefined;
    const run = vi.fn(() => new Promise<StaffChatHanded>((done) => (end = done)));
    const handoff: StaffChatHandoff = { steps: () => ['open', 'save', 'share'], run };
    const { result } = renderHook(() => useStaffChatHand(handoff, SHEET));
    act(() => result.current.press('save'));
    act(() => result.current.press('open'));
    expect([run.mock.calls.length, result.current.busy]).toEqual([1, 'save']);
    await act(async () => end('savedPlace'));
    expect(result.current).toMatchObject({
      busy: null,
      note: { text: 'File disimpan.', failed: false },
    });
    act(() => result.current.press('open'));
    expect(result.current.note).toBeNull();
    await act(async () => end('noApp'));
    expect(result.current.note?.failed).toBe(true);
    act(() => result.current.press('share'));
    await act(async () => end('cancelled'));
    expect(result.current.note).toBeNull();
  });

  it('say nothing under another file than the one pressed', async () => {
    let end: (outcome: StaffChatHanded) => void = () => undefined;
    const handoff: StaffChatHandoff = {
      steps: () => ['save'],
      run: () => new Promise((done) => (end = done)),
    };
    const { result, rerender } = renderHook(({ file }) => useStaffChatHand(handoff, file), {
      initialProps: { file: PHOTO as StaffChatSentFile },
    });
    act(() => result.current.press('save'));
    rerender({ file: SHEET });
    await act(async () => end('failed'));
    expect(result.current).toMatchObject({ busy: null, note: null });
  });

  it('are none where the device can do nothing with it', () => {
    expect(renderHook(() => useStaffChatHand(undefined, SHEET)).result.current.steps).toEqual([]);
  });
});

describe('a sent file in the window', () => {
  const bytes = new Uint8Array([1, 2, 3]);

  it('goes to the PC under its own name, or a photo under one made for it', async () => {
    const bridge = {
      open: vi.fn(() => Promise.resolve('opened' as const)),
      saveAs: vi.fn(() => Promise.resolve('saved' as const)),
      clear: vi.fn(),
    };
    const handoff = windowHandoff(() => Promise.resolve(bytes), bridge);
    expect(handoff.steps(SHEET)).toEqual(['open', 'save']);
    expect(await handoff.run('open', SHEET)).toBe('opened');
    expect(bridge.open).toHaveBeenCalledWith('Stok.xlsx', bytes);
    expect(await handoff.run('save', PHOTO)).toBe('savedPlace');
    expect(bridge.saveAs).toHaveBeenCalledWith('Foto abcdef.jpg', bytes);
  });

  it('that this person may not read reaches nothing', async () => {
    const bridge = { open: vi.fn(), saveAs: vi.fn(), clear: vi.fn() };
    const handoff = windowHandoff(() => Promise.resolve('unavailable'), bridge);
    expect(await handoff.run('open', SHEET)).toBe('unavailable');
    expect(bridge.open).not.toHaveBeenCalled();
  });

  it('that is still loading as the person locks opens nowhere', async () => {
    const bridge = { open: vi.fn(), saveAs: vi.fn(), clear: vi.fn(() => Promise.resolve()) };
    for (const step of ['open', 'save'] as const) {
      let loaded: (bytes: Uint8Array) => void = () => undefined;
      const handoff = windowHandoff(() => new Promise((done) => (loaded = done)), bridge);
      const asked = handoff.run(step, SHEET);
      forgetOpenedFiles(bridge);
      loaded(bytes);
      expect(await asked).toBe('cancelled');
    }
    expect([bridge.open.mock.calls, bridge.saveAs.mock.calls]).toEqual([[], []]);
  });

  it('is only downloaded by a browser that cannot show its kind', () => {
    const handoff = windowHandoff(() => Promise.resolve(bytes));
    expect(handoff.steps(SHEET)).toEqual(['save']);
    expect(handoff.steps(PHOTO)).toEqual(['open', 'save']);
  });

  it('cannot carry a name that says another kind', () => {
    expect(sentName({ ...SHEET, name: 'Stok.exe' })).toMatch(/\.xlsx$/);
  });

  it('a clip is told by its type or its name', () => {
    expect(clipMimeOf({ type: 'video/quicktime', name: 'IMG_1.MOV' })).toBe('video/mp4');
    expect(clipMimeOf({ type: '', name: 'a.webm' })).toBe('video/webm');
    expect(clipMimeOf({ type: 'video/x-msvideo', name: 'a.avi' })).toBeNull();
  });
});

describe('a place to send', () => {
  const access = (over: Partial<LocationAccess>): LocationAccess => ({
    ask: () => Promise.resolve('granted'),
    fix: () => Promise.resolve({ lat: -0.88, lng: 131.25, accuracyMeters: 12, capturedAt: 1 }),
    ...over,
  });
  const at = async (over: Partial<LocationAccess>) => {
    const asked = access(over);
    const { result } = renderHook(() => useStaffChatPlace(asked, true));
    await waitFor(() => expect(result.current.at.kind).not.toBe('finding'));
    return result.current.at;
  };

  it('is read once with how sure it is', async () => {
    expect(await at({})).toEqual({
      kind: 'found',
      place: { lat: -0.88, lng: 131.25, accuracyMeters: 12 },
      rough: false,
    });
  });

  it('that the phone is unsure of is said to be rough', async () => {
    const unsure = await at({
      fix: () => Promise.resolve({ lat: 0, lng: 0, accuracyMeters: 0, capturedAt: 1 }),
    });
    expect(unsure).toMatchObject({ rough: true, place: { accuracyMeters: 100_000 } });
    expect(accuracyText(12.4)).toBe('Bisa meleset sekitar 12 meter');
    expect(accuracyText(2_340)).toBe('Bisa meleset sekitar 2,3 kilometer');
  });

  it.each([
    ['denied', { ask: () => Promise.resolve('denied') }],
    ['off', { ask: () => Promise.resolve('off') }],
    ['none', { fix: () => Promise.resolve(null) }],
    ['none', { ask: () => Promise.reject(new Error('gone')) }],
  ] as [string, Partial<LocationAccess>][])('that cannot be found says %s', async (kind, over) => {
    expect(await at(over)).toEqual({ kind });
  });
});
