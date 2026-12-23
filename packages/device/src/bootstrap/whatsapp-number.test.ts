// Linking a store's WhatsApp number over the wire: each refusal of the server's as the page says it.
// `fetch` is injected.
import { needsApprovalPin } from '@bolusi/core';
import { afterEach, expect, test, vi } from 'vitest';

import { createFetchWhatsAppNumber } from './whatsapp-transport.js';

const NUMBER = {
  id: '01920000-0000-7000-8000-0000000000c1',
  phoneNumber: '628111222333',
  step: 'key',
  setup: null,
  otherNumber: null,
  healthy: false,
  whose: 'store',
  personName: null,
  otherStores: [],
};
const answer = (status: number, body?: unknown) =>
  vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(body === undefined ? null : JSON.stringify(body), { status })),
  );
const port = (fetchImpl: unknown) =>
  createFetchWhatsAppNumber({
    baseUrl: 'https://api.example.com',
    deviceToken: () => Promise.resolve('bdt_secret'),
    fetchImpl: fetchImpl as typeof fetch,
  })('u-owner', 's-1');
const refusal = (code: string) => ({ error: { code, message: 'x' } });

afterEach(() => vi.useRealTimers());

test('a number is read, and none at all', async () => {
  const none = { number: null, own: null };
  const linked = { number: NUMBER, own: null };
  expect(await port(answer(200, linked)).read()).toEqual({ kind: 'done', ...linked });
  const own = { phoneNumber: '6281248005678', stores: ['Aimas'] };
  const offered = { number: null, own };
  expect(await port(answer(200, offered)).read()).toEqual({ kind: 'done', ...offered });
  const ended = answer(204);
  expect(await port(ended).unlink(NUMBER.id)).toEqual({ kind: 'done', ...none });
  // Which store leaves it: an owner's own number can serve several.
  expect(ended).toHaveBeenCalledWith(
    `https://api.example.com/v1/whatsapp/number/${NUMBER.id}?storeId=s-1`,
    expect.objectContaining({ method: 'DELETE' }),
  );
});

test.each([
  ['PERMISSION_DENIED', 403, 'denied'],
  ['NOT_FOUND', 404, 'changed'],
  ['WHATSAPP_ALREADY_LINKED', 409, 'taken'],
  ['WHATSAPP_KEY_REFUSED', 422, 'keyRefused'],
  ['WHATSAPP_NUMBER_IN_USE', 409, 'inUse'],
  ['WHATSAPP_NOT_HEARD', 409, 'notHeard'],
  ['WHATSAPP_NOT_SET_UP', 503, 'notReady'],
  ['WHATSAPP_UNAVAILABLE', 503, 'unavailable'],
  ['INTERNAL', 500, 'unexpected'],
])('%s is said as its own reason', async (code, status, reason) => {
  const said = await port(answer(status, refusal(code))).saveKey(NUMBER.id, 'dh_live_12345678');
  expect(said).toEqual({ kind: 'failed', reason });
});

test('the approval PIN is asked for, not explained', async () => {
  const asked = port(answer(403, refusal('DECISION_PIN_REQUIRED'))).begin('08111222333', false);
  await expect(asked).rejects.toSatisfy(needsApprovalPin);
});

test('no internet and a server that does not answer are told apart', async () => {
  const offline = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
  expect(await port(offline).read()).toEqual({ kind: 'failed', reason: 'offline' });
  vi.useFakeTimers();
  const silent = vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise((_done, fail) => {
        init.signal!.addEventListener('abort', () => fail(new Error('aborted')));
      }),
  );
  const said = port(silent).read();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await said).toEqual({ kind: 'failed', reason: 'slow' });
});
