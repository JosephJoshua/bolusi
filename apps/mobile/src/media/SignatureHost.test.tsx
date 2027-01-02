// A signature on paper, from the pad to the form that asked: the camera opens, the signature is taken
// from the photo, and the form gets both the signature and the photo of the paper.
import type { MediaClient } from '@bolusi/device/media/client';
import type { PaperPhoto } from '@bolusi/device/media/paper-signature';
import type { CapturedSignature } from '@bolusi/modules/screen-kit';
import type { MediaRef } from '@bolusi/schemas';
import { View } from 'react-native';
import { act } from 'react';
import { afterEach, expect, test, vi } from 'vitest';

import { render } from '../../../../packages/ui/test/render.js';

import type { CapturePlatform } from './CaptureHost.js';
import { useSignatureHost, type SignatureHost } from './SignatureHost.js';

let mounted: ReturnType<typeof render> | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const ref = (mediaId: string): MediaRef => ({ mediaId, type: 'image' }) as unknown as MediaRef;

/** White paper, signed with one thick wave. */
function signedPaper(): PaperPhoto {
  const [width, height] = [300, 200];
  const data = new Uint8Array(width * height * 3).fill(230);
  for (let x = 90; x < 210; x += 1) {
    const middle = Math.round(100 + 25 * Math.sin(x / 9));
    for (let y = middle - 2; y <= middle + 2; y += 1) {
      data.fill(30, (y * width + x) * 3, (y * width + x + 1) * 3);
    }
  }
  const read = () => Promise.resolve({ width, height, channels: 3 as const, data });
  return { uri: 'paper', width, height, read };
}

function host(
  openStill: CapturePlatform['openStill'] = () => Promise.resolve(signedPaper()),
  keep: () => Promise<unknown> = () => Promise.resolve({ kind: 'captured', ref: ref('signature') }),
) {
  const takePhoto = vi.fn((): Promise<{ mediaRef: MediaRef } | null> =>
    Promise.resolve({ mediaRef: ref('paper') }),
  );
  const keepPaperSignature = vi.fn(keep);
  const media = {
    keepPaperSignature,
    loadForRender: () => Promise.resolve({ kind: 'local', uri: 'file:///paper.jpg' }),
  } as unknown as MediaClient;
  const platform = { renderStill: () => <View />, openStill } as unknown as CapturePlatform;
  const identity = { tenantId: 't', storeId: 's', userId: 'u', deviceId: 'd' };
  const seen: { now: SignatureHost | null } = { now: null };
  function Probe(): null {
    seen.now = useSignatureHost({ media, platform, identity, takePhoto });
    return null;
  }
  mounted = render(<Probe />);
  const ask = () => {
    const asked: { result: CapturedSignature | null | 'open' } = { result: 'open' };
    act(() => {
      void seen
        .now!.captureSignature({ title: 'Tanda tangan' })
        .then((given) => (asked.result = given));
    });
    return asked;
  };
  const first = ask();
  return {
    surface: () => seen.now!.surface!,
    result: () => first.result,
    ask,
    takePhoto,
    keepPaperSignature,
  };
}

/** Lets the photo be opened, and the signature found and taken out. */
const wait = async (until: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !until(); i += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  }
  expect(until()).toBe(true);
};
const read = (h: ReturnType<typeof host>) => (): boolean => {
  const state = h.surface().paper?.state;
  return state?.kind === 'open' && !state.paper.snapshot().reading;
};

test('the paper is photographed, its signature taken out, and both are handed over', async () => {
  const h = host();
  act(() => h.surface().onPaper!());
  expect(h.takePhoto).toHaveBeenCalledWith(expect.objectContaining({ unreviewed: true }));
  await wait(read(h));
  // Shown first: nothing is kept until the person says so.
  expect(h.keepPaperSignature).not.toHaveBeenCalled();
  act(() => h.surface().paper!.onSave());
  await wait(() => h.result() !== 'open');
  expect(h.result()).toEqual({ mediaRef: ref('signature'), paper: ref('paper') });
});

test('back from the camera or from the check is back at the pad, with nothing handed over', async () => {
  const h = host();
  h.takePhoto.mockResolvedValueOnce(null);
  act(() => h.surface().onPaper!());
  await wait(() => h.takePhoto.mock.calls.length === 1);
  expect(h.surface().paper).toBeNull();

  act(() => h.surface().onPaper!());
  await wait(read(h));
  act(() => h.surface().paper!.onBack());
  expect(h.surface().paper).toBeNull();
  expect(h.surface().state).toEqual({ kind: 'ready' });
  expect(h.result()).toBe('open');
});

test('a save left with Back hands nothing over, not even to the signature asked for next', async () => {
  let kept: (outcome: unknown) => void = () => undefined;
  const h = host(undefined, () => new Promise((resolve) => (kept = resolve)));
  act(() => h.surface().onPaper!());
  await wait(read(h));
  act(() => h.surface().paper!.onSave());
  act(() => h.surface().paper!.onBack());
  act(() => h.surface().onBack());
  await wait(() => h.result() === null);
  const next = h.ask();
  kept({ kind: 'captured', ref: ref('signature') });
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
  expect(next.result).toBe('open');
  expect(h.surface().paper).toBeNull();
});

test('a photo that cannot be opened, or a signature that cannot be kept, is said', async () => {
  const unreadable = host(() => Promise.reject(new Error('no pixels')));
  act(() => unreadable.surface().onPaper!());
  await wait(() => unreadable.surface().paper?.state.kind === 'failed');
  mounted?.unmount();

  const full = host(undefined, () => Promise.resolve({ kind: 'refused_low_storage' }));
  act(() => full.surface().onPaper!());
  await wait(read(full));
  act(() => full.surface().paper!.onSave());
  await wait(() => full.surface().paper?.state.kind === 'refused_low_storage');
  expect(full.result()).toBe('open');
});
