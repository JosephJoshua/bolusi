// A signature on paper at the PC: photographed by the paired phone or picked from a file, checked
// here, then stored together with the photo of the paper.
import { initI18n } from '@bolusi/i18n';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { HandoffEvent } from '../src/core/api.js';
import { createCaptureDialogs } from '../src/renderer/capture-dialogs.js';
import { openPaperPicture } from '../src/renderer/paper-picture.js';
import type { HandoffBridge } from '../src/renderer/phone-handoff.js';

const JPEG = new Uint8Array([0xff, 0xd8]);

// jsdom decodes no pictures: the photo picked or taken is this signed paper.
vi.mock('../src/renderer/paper-picture.js', () => ({ openPaperPicture: vi.fn() }));
vi.mock('../src/renderer/capture.js', async (original) => ({
  ...(await original<object>()),
  compressPhoto: () => Promise.resolve({ bytes: JPEG, mime: 'image/jpeg' }),
  pickPhotoFile: () => Promise.resolve({ bytes: new Uint8Array([9]), mime: 'image/png' }),
}));

/** White paper, signed with one thick wave. */
function signedPaper(uri: string) {
  const [width, height] = [300, 200];
  const data = new Uint8Array(width * height * 3).fill(230);
  for (let x = 90; x < 210; x += 1) {
    const middle = Math.round(100 + 25 * Math.sin(x / 9));
    for (let y = middle - 2; y <= middle + 2; y += 1) {
      data.fill(30, (y * width + x) * 3, (y * width + x + 1) * 3);
    }
  }
  const read = () => Promise.resolve({ width, height, channels: 3 as const, data });
  return Promise.resolve({ uri, width, height, read });
}

beforeEach(() => {
  initI18n({ locale: 'id' });
  vi.mocked(openPaperPicture).mockImplementation(signedPaper);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function ask(handoff?: HandoffBridge) {
  const dialogs = createCaptureDialogs(handoff);
  render(
    <TooltipProvider>
      <dialogs.Host />
    </TooltipProvider>,
  );
  const store = vi.fn((taken: unknown) => Promise.resolve(taken));
  const signed: { value: unknown } = { value: 'pending' };
  act(() => {
    void dialogs.capture
      .signature({ title: 'Tanda tangan pelanggan' }, store)
      .then((value) => (signed.value = value));
  });
  return { store, signed };
}

const press = async (testId: string): Promise<void> => {
  const button = await screen.findByTestId(testId);
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
  fireEvent.click(button);
};

/** There is no webcam here: the picture comes from a file, offered once that is known. */
const pickFile = async (): Promise<void> => {
  await screen.findByTestId('desktop.camera.problem');
  await press('desktop.camera.file');
};

const TAKEN = {
  paper: { bytes: JPEG, mime: 'image/jpeg' },
  signature: expect.objectContaining({ width: 800, height: 400 }),
};

it('takes the signature out of a picked picture, and stores it only once it is checked', async () => {
  const { store, signed } = ask();
  await press('desktop.signature.paper');
  await pickFile();
  await screen.findByTestId('desktop.paper.signature');
  expect(store).not.toHaveBeenCalled();
  await press('desktop.paper.use');
  await waitFor(() => expect(signed.value).toEqual(TAKEN));
  expect(screen.queryByTestId('desktop.paper')).toBeNull();
});

it('closing the camera or the check goes back to the pad, and a retake to the camera', async () => {
  const { signed } = ask();
  await press('desktop.signature.paper');
  fireEvent.keyDown(await screen.findByTestId('desktop.camera'), { key: 'Escape' });
  await screen.findByTestId('desktop.signature.pad');

  await press('desktop.signature.paper');
  await pickFile();
  await press('desktop.paper.retake');
  await pickFile();
  fireEvent.keyDown(await screen.findByTestId('desktop.paper'), { key: 'Escape' });
  await screen.findByTestId('desktop.signature.pad');
  expect(signed.value).toBe('pending');
});

it('says when the picture cannot be opened, and offers another', async () => {
  vi.mocked(openPaperPicture).mockRejectedValueOnce(new Error('not a picture'));
  ask();
  await press('desktop.signature.paper');
  await pickFile();
  await waitFor(() =>
    expect(screen.getByTestId('desktop.paper').textContent).toMatch(/Foto.tidak.bisa.dibaca/),
  );
  expect(screen.queryByTestId('desktop.paper.use')).toBeNull();
  await press('desktop.paper.retake');
  await screen.findByTestId('desktop.camera');
});

it('asks the paired phone for a photo of the paper instead of a signature', async () => {
  const listeners = new Set<(event: HandoffEvent) => void>();
  const asks: unknown[] = [];
  const handoff: HandoffBridge = {
    available: () => Promise.resolve(true),
    pair: () =>
      Promise.resolve({ ok: true, id: 'h1', urls: ['https://api.bolusi.test/h/abcdefgh'] }),
    ask: (_id, asked) => {
      asks.push(asked);
      return Promise.resolve(asks.length);
    },
    withdraw: () => Promise.resolve(),
    unpair: () => Promise.resolve(),
    onEvent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const { signed } = ask(handoff);
  await screen.findByTestId('desktop.handoff.qr');
  await press('desktop.signature.paper');
  await waitFor(() =>
    expect(asks.at(-1)).toEqual({ kind: 'photo', title: 'Foto tanda tangan di kertas' }),
  );
  act(() => {
    for (const tell of listeners) tell({ id: 'h1', type: 'photo', seq: asks.length, bytes: JPEG });
  });
  await press('desktop.paper.use');
  await waitFor(() => expect(signed.value).toEqual(TAKEN));
});
