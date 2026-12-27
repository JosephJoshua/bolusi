// What an idle lock does to work under way on the page it hides (App.tsx keeps the page in a hidden
// `Activity`): an answer still lands, a wait goes on, a recording is thrown away, a PIN is not kept.
import { initI18n } from '@bolusi/i18n';
import {
  hushable,
  useOnChange,
  usePaperPages,
  useStaffChatActive,
  useStaffChatPresence,
  useStaffChatRoom,
  useVoice,
  type VoiceDeck,
  type VoiceRecorder,
} from '@bolusi/modules/screen-kit';
import type { ReadNotaRes, ThumbnailRef } from '@bolusi/schemas';
import { ForgottenWhenHidden, TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Activity, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useDecisionPrompt, type ApprovalPinPort } from '../src/renderer/approval-pin.js';
import {
  InventoryRuntimeProvider,
  type InventoryRuntime,
} from '../../../packages/modules/src/inventory/runtime.js';
import type { OrderDetailRow } from '../../../packages/modules/src/purchasing/queries.js';
import { useReceiveForm } from '../../../packages/modules/src/purchasing/receive-form.js';
import {
  PurchasingRuntimeProvider,
  type PurchasingRuntime,
} from '../../../packages/modules/src/purchasing/runtime.js';
import { useKtpForm } from '../../../packages/modules/src/sales/customer-ktp.js';
import {
  SalesRuntimeProvider,
  type SalesRuntime,
} from '../../../packages/modules/src/sales/runtime.js';

const REF: ThumbnailRef = { kind: 'legacy', mediaId: 'm' };

beforeEach(() => initI18n({ locale: 'id' }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

/** A hook on a page the idle lock can hide and give back. */
async function onPage<T>(useIt: () => T, wrap: (page: ReactNode) => ReactNode = (page) => page) {
  vi.useFakeTimers();
  const seen: { now: T | null } = { now: null };
  function Page(): null {
    seen.now = useIt();
    return null;
  }
  const page = (locked: boolean) => (
    <Activity mode={locked ? 'hidden' : 'visible'}>{wrap(<Page />)}</Activity>
  );
  const view = render(page(false));
  await settle();
  return {
    now: () => seen.now as T,
    lock: async () => {
      view.rerender(page(true));
      await settle();
    },
    unlock: async () => {
      view.rerender(page(false));
      await settle();
    },
  };
}

/** An answer the test gives when it likes. */
function later<T>() {
  let answer: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => (answer = resolve));
  return { promise, answer };
}

const notaOf = (qty: number): ReadNotaRes => ({
  reading: {
    supplier: null,
    number: null,
    date: null,
    lines: [
      {
        text: 'LCD iPhone 11 Incell Hitam',
        qty,
        unitRp: 100_000,
        lineRp: qty * 100_000,
        sure: true,
      },
    ],
    totalRp: null,
  },
  lineChecks: [true],
  totalCheck: null,
});

it('a lock ends being here, typing and asking who is there, until the PIN', async () => {
  const unwatch = vi.fn();
  const chat = {
    setActive: vi.fn(),
    typing: vi.fn(),
    watchPresence: vi.fn(() => unwatch),
    send: vi.fn(() => 'm1'),
    edit: vi.fn(),
    setDraft: vi.fn(),
    stage: vi.fn(),
    filesGone: vi.fn(() => false),
    markRead: vi.fn(),
    loadOlder: vi.fn(() => Promise.resolve('none' as const)),
  };
  const page = await onPage(() => {
    useStaffChatActive(chat, true);
    useStaffChatPresence(chat, 'c-1', true);
    return useStaffChatRoom({
      actions: chat,
      conversationId: 'c-1',
      draft: '',
      unread: 0,
      lastSeq: 1,
      seen: true,
      here: true,
    });
  });
  act(() => page.now().setText('Siap'));
  expect(chat.typing).toHaveBeenLastCalledWith('c-1', true);

  await page.lock();
  expect(chat.setActive).toHaveBeenLastCalledWith(false);
  expect(chat.typing).toHaveBeenLastCalledWith('c-1', false);
  expect(unwatch).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
  expect(chat.setActive).toHaveBeenCalledTimes(2);
  expect(chat.watchPresence).toHaveBeenCalledTimes(1);

  await page.unlock();
  expect(chat.setActive).toHaveBeenLastCalledWith(true);
  expect(chat.watchPresence).toHaveBeenCalledTimes(2);
});

describe('a voice recording', () => {
  it('is thrown away and nothing of it is sent', async () => {
    const recorder = {
      start: vi.fn(() => Promise.resolve('recording' as const)),
      stop: vi.fn(() => Promise.resolve({ mimeType: 'audio/webm' as const, base64: 'AAAA' })),
      cancel: vi.fn(),
      level: () => 0,
    } satisfies VoiceRecorder;
    const transcribe = vi.fn(() => Promise.resolve('kata'));
    const textOf = (text: string) => text;
    const onText = vi.fn();
    const page = await onPage(() => useVoice({ recorder, transcribe, textOf, onText }));
    act(() => page.now().start());
    await settle();
    expect(page.now().state.kind).toBe('recording');

    await page.lock();
    expect(recorder.cancel).toHaveBeenCalled();
    // The longest a recording may run, which ends one still going by itself.
    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
    await page.unlock();
    expect(page.now().state.kind).toBe('idle');
    expect(transcribe).not.toHaveBeenCalled();
    expect(onText).not.toHaveBeenCalled();
  });

  it('that is playing stops, and none starts until someone is in', () => {
    const deck = {
      play: vi.fn(),
      pause: vi.fn(),
      state: () => ({ uri: null, playing: false, progress: 0, ended: false }),
      subscribe: () => () => undefined,
    } satisfies VoiceDeck;
    const quiet = hushable(deck);
    quiet.hush(true);
    expect(deck.pause).toHaveBeenCalledTimes(1);
    quiet.play('file:///pesan.m4a');
    expect(deck.play).not.toHaveBeenCalled();
    quiet.hush(false);
    quiet.play('file:///pesan.m4a');
    expect(deck.play).toHaveBeenCalledTimes(1);
  });

  it('stops before the microphone opens, and none starts until it has closed', async () => {
    const steps: string[] = [];
    const deck: VoiceDeck = {
      play: () => steps.push('play'),
      pause: () => steps.push('pause'),
      state: () => ({ uri: null, playing: true, progress: 0, ended: false }),
      subscribe: () => () => undefined,
    };
    const start = vi.fn<VoiceRecorder['start']>(() => {
      steps.push('record');
      return Promise.resolve('recording');
    });
    const quiet = hushable(deck);
    const recorder = quiet.quietFor({
      start,
      stop: () => Promise.resolve(null),
      cancel: () => undefined,
      level: () => 0,
    });
    await recorder.start();
    quiet.play('file:///pesan.m4a');
    expect(steps).toEqual(['pause', 'record']);
    await recorder.stop();
    quiet.play('file:///pesan.m4a');
    expect(steps).toEqual(['pause', 'record', 'play']);
    // No microphone after all: notes play on.
    start.mockResolvedValueOnce('denied');
    await recorder.start();
    quiet.play('file:///pesan.m4a');
    expect(steps.at(-1)).toBe('play');
  });
});

describe('a photo of paper being read', () => {
  it('is asked about again once the page is back, and its answer lands', async () => {
    const first = later<{ kind: 'read'; result: ReadNotaRes }>();
    const read = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue({ kind: 'read', result: notaOf(2) });
    const page = await onPage(() => usePaperPages<ReadNotaRes>(read, () => false));
    act(() => page.now().add('m-1', REF));
    await page.lock();
    first.answer({ kind: 'read', result: notaOf(2) });
    await settle();
    await page.unlock();
    expect(page.now().pages[0]?.stage).toBe('read');
    // Read: it is not asked about at the next lock.
    const asked = read.mock.calls.length;
    await page.lock();
    await page.unlock();
    expect(read).toHaveBeenCalledTimes(asked);
  });

  it("keeps the receive form's reading, and the count corrected after it", async () => {
    const first = later<{ kind: 'read'; result: ReadNotaRes }>();
    const readNota = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue({ kind: 'read', result: notaOf(2) });
    const runtime = {
      capturePhoto: () => Promise.resolve(null),
      readNota,
      hasPermission: () => true,
      run: () => Promise.resolve({}),
    } as unknown as PurchasingRuntime;
    // Someone who sees no buy prices, so none is compared with the last one.
    const inventory = {
      hasPermission: () => false,
      subscribe: () => () => undefined,
    } as unknown as InventoryRuntime;
    const order = {
      id: 'o-1',
      lines: [
        {
          itemId: 'lcd',
          name: 'LCD iPhone 11 Incell Hitam',
          qty: 3,
          received: 0,
          inPack: null,
          itemPack: null,
        },
      ],
      unordered: [],
      receipts: [],
      notaPhotos: [{ mediaId: 'm-1', addedAt: 1, ref: REF }],
      supplierWords: [],
    } as unknown as OrderDetailRow;
    const page = await onPage(
      () => useReceiveForm(order, () => undefined),
      (form) => (
        <InventoryRuntimeProvider runtime={inventory}>
          <PurchasingRuntimeProvider runtime={runtime}>{form}</PurchasingRuntimeProvider>
        </InventoryRuntimeProvider>
      ),
    );
    expect(page.now().nota?.pages[0]?.stage).toBe('reading');
    await page.lock();
    await page.unlock();
    expect(page.now().nota?.pages[0]?.stage).toBe('read');
    expect(page.now().counts).toEqual({ lcd: 2 });

    act(() => page.now().setCount('lcd', 1));
    await page.lock();
    await page.unlock();
    expect(page.now().counts).toEqual({ lcd: 1 });
  });

  it("lands a KTP's reading that comes back behind the lock", async () => {
    const reading = later<{
      kind: 'read';
      result: { nik: string; name: string };
    }>();
    const runtime = {
      capturePhoto: () => Promise.resolve({ mediaRef: { mediaId: 'ktp-1' } }),
      readKtp: () => reading.promise,
    } as unknown as SalesRuntime;
    const page = await onPage(
      () => useKtpForm('c-1', null, { onDone: () => undefined, onCancel: () => undefined }),
      (form) => <SalesRuntimeProvider runtime={runtime}>{form}</SalesRuntimeProvider>,
    );
    expect(page.now().reading).toBe(true);
    await page.lock();
    reading.answer({ kind: 'read', result: { nik: '9271011203900001', name: 'YOHANIS' } });
    await settle();
    await page.unlock();
    expect(page.now().reading).toBe(false);
    expect(page.now().name).toBe('YOHANIS');
  });
});

it('a form filled from what was read is not filled again over an edit', async () => {
  const page = await onPage(() => {
    const [saved, setSaved] = useState(1);
    const [draft, setDraft] = useState(0);
    useOnChange(() => setDraft(saved), [saved]);
    return { draft, setDraft, setSaved };
  });
  expect(page.now().draft).toBe(1);
  act(() => page.now().setDraft(7));
  await page.lock();
  await page.unlock();
  expect(page.now().draft).toBe(7);
  act(() => page.now().setSaved(2));
  expect(page.now().draft).toBe(2);
});

it('a password being typed is gone from the page, and the rest of the page stays', () => {
  function Secret(): React.JSX.Element {
    const [text, setText] = useState('');
    return <input data-testid="secret" value={text} onChange={(e) => setText(e.target.value)} />;
  }
  function Name(): React.JSX.Element {
    const [text, setText] = useState('');
    return <input data-testid="name" value={text} onChange={(e) => setText(e.target.value)} />;
  }
  const page = (locked: boolean) => (
    <Activity mode={locked ? 'hidden' : 'visible'}>
      <Name />
      <ForgottenWhenHidden>
        <Secret />
      </ForgottenWhenHidden>
    </Activity>
  );
  const view = render(page(false));
  const box = (id: string) => screen.getByTestId(id) as HTMLInputElement;
  fireEvent.change(box('secret'), { target: { value: 'rahasia-toko' } });
  fireEvent.change(box('name'), { target: { value: 'Yakobus' } });
  expect(box('secret').value).toBe('rahasia-toko');
  view.rerender(page(true));
  expect(box('secret').value).toBe('');
  view.rerender(page(false));
  expect([box('secret').value, box('name').value]).toEqual(['', 'Yakobus']);
});

it('an approval waiting for a PIN is answered "not approved", and its prompt is gone', async () => {
  let ask: () => Promise<boolean> = () => Promise.resolve(true);
  const port = { isSet: () => Promise.resolve(true) } as unknown as ApprovalPinPort;
  const person = { userId: 'u-1', name: 'Andi' };
  function Page(): React.JSX.Element | null {
    const decision = useDecisionPrompt({ person, port, proofKinds: [], owners: [] });
    ask = () => decision.ask(null);
    return decision.prompt;
  }
  const page = (locked: boolean) => (
    <TooltipProvider>
      <Activity mode={locked ? 'hidden' : 'visible'}>
        <Page />
      </Activity>
    </TooltipProvider>
  );
  const view = render(page(false));
  let answer: Promise<boolean> = Promise.resolve(true);
  await act(async () => {
    answer = ask();
    await Promise.resolve();
  });
  expect(screen.queryByRole('dialog')).not.toBeNull();
  view.rerender(page(true));
  await expect(answer).resolves.toBe(false);
  await act(async () => view.rerender(page(false)));
  expect(screen.queryByRole('dialog')).toBeNull();
});
