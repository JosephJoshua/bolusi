// Client push-registration triggers (api/04-push §2), with expo-notifications MOCKED — no native
// module, no real network. The POST + persistence are injected ports; the test asserts the seam was
// called (or not), never a real HTTP call.
import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getExpoPushTokenAsync: vi.fn() }));
vi.mock('expo-notifications', () => ({ getExpoPushTokenAsync: mocks.getExpoPushTokenAsync }));

import {
  registerPushTokenOnAppStart,
  registerPushTokenOnEnrollment,
  REGISTERED_FOR_MS,
  registeredTone,
  type PhoneFacts,
  type PushRegistrationPorts,
} from './registration.js';

interface FakePorts extends PushRegistrationPorts {
  readonly posted: string[];
  readonly errors: unknown[];
  last: string | null;
  onRegistered?(): void;
  at: number;
  facts: PhoneFacts;
}

function makePorts(lastRegistered: string | null = null): FakePorts {
  const posted: string[] = [];
  const errors: unknown[] = [];
  return {
    projectId: 'test-project',
    posted,
    errors,
    last: lastRegistered,
    at: 1_000,
    facts: { platform: 'android', chatTone: 'ting', personalUserId: null },
    phone() {
      return Promise.resolve(this.facts);
    },
    now() {
      return this.at;
    },
    readLastRegistered() {
      return Promise.resolve(this.last);
    },
    writeLastRegistered(token: string) {
      this.last = token;
      return Promise.resolve();
    },
    postToken(token: string) {
      posted.push(token);
      return Promise.resolve();
    },
    onError(err: unknown) {
      errors.push(err);
    },
  };
}

function tokenValue(data: string) {
  return { data, type: 'expo' as const };
}

beforeEach(() => {
  mocks.getExpoPushTokenAsync.mockReset();
});

describe('app-start trigger (api/04-push §2 (a): diff-gated)', () => {
  test('an identical token issues ZERO requests within the day, and one after it', async () => {
    // The server deletes a token Expo refused, and only a new registration brings it back.
    mocks.getExpoPushTokenAsync.mockResolvedValue(tokenValue('ExponentPushToken[same]'));
    const ports = makePorts();
    expect(await registerPushTokenOnAppStart(ports)).toBe('sent');
    ports.at += REGISTERED_FOR_MS - 1;
    expect(await registerPushTokenOnAppStart(ports)).toBe('unchanged');
    expect(ports.posted).toHaveLength(1);
    ports.at += 1;
    expect(await registerPushTokenOnAppStart(ports)).toBe('sent');
    expect(ports.posted).toHaveLength(2);
  });

  test('tones chosen quickly go one after the other, the last one last', async () => {
    mocks.getExpoPushTokenAsync.mockResolvedValue(tokenValue('ExponentPushToken[same]'));
    const ports = makePorts();
    const tones: string[] = [];
    let slow: () => void = () => undefined;
    ports.postToken = async (_token, phone) => {
      // The first request takes longer than the second.
      if (tones.length === 0 && phone.chatTone === 'ting') {
        await new Promise<void>((resolve) => (slow = resolve));
      }
      tones.push(phone.chatTone);
    };
    const first = registerPushTokenOnAppStart(ports);
    await vi.waitFor(() => expect(mocks.getExpoPushTokenAsync).toHaveBeenCalledOnce());
    ports.facts = { ...ports.facts, chatTone: 'ketuk' };
    const second = registerPushTokenOnAppStart(ports);
    await new Promise((resolve) => setTimeout(resolve, 5));
    slow();
    await Promise.all([first, second]);
    expect(tones).toEqual(['ting', 'ketuk']);
    expect(registeredTone(ports.last)).toBe('ketuk');
  });

  test('a phone that kept only the token, or whose clock was set back, registers once more', async () => {
    mocks.getExpoPushTokenAsync.mockResolvedValue(tokenValue('ExponentPushToken[same]'));
    const ports = makePorts('ExponentPushToken[same]');
    expect(await registerPushTokenOnAppStart(ports)).toBe('sent');
    expect(await registerPushTokenOnAppStart(ports)).toBe('unchanged');
    ports.at = 0;
    expect(await registerPushTokenOnAppStart(ports)).toBe('sent');
  });

  test("another chat tone, or a phone that became its person's own, registers again", async () => {
    mocks.getExpoPushTokenAsync.mockResolvedValue(tokenValue('ExponentPushToken[same]'));
    const ports = makePorts();
    let told = 0;
    ports.onRegistered = () => (told += 1);
    await registerPushTokenOnAppStart(ports);
    expect(registeredTone(ports.last)).toBe('ting');
    ports.facts = { ...ports.facts, chatTone: 'ketuk' };
    expect(await registerPushTokenOnAppStart(ports)).toBe('sent');
    expect(registeredTone(ports.last)).toBe('ketuk');
    ports.facts = { ...ports.facts, personalUserId: 'u1' };
    expect(await registerPushTokenOnAppStart(ports)).toBe('sent');
    expect(await registerPushTokenOnAppStart(ports)).toBe('unchanged');
    expect(told).toBe(3);
  });

  test('what an app from before the tones kept names no tone: the older channels are still used', () => {
    expect(registeredTone('ExponentPushToken[old] 1700000000000')).toBeNull();
    expect(registeredTone(null)).toBeNull();
  });

  test('a rotated token POSTs and persists the new value', async () => {
    mocks.getExpoPushTokenAsync.mockResolvedValue(tokenValue('ExponentPushToken[new]'));
    const ports = makePorts('ExponentPushToken[old]');
    const outcome = await registerPushTokenOnAppStart(ports);
    expect(outcome).toBe('sent');
    expect(ports.posted).toEqual(['ExponentPushToken[new]']);
    expect(ports.last).toContain('ExponentPushToken[new]');
    expect(mocks.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'test-project' });
  });

  test('the first-ever registration (no persisted value) POSTs', async () => {
    mocks.getExpoPushTokenAsync.mockResolvedValue(tokenValue('ExponentPushToken[first]'));
    const ports = makePorts(null);
    expect(await registerPushTokenOnAppStart(ports)).toBe('sent');
    expect(ports.posted).toEqual(['ExponentPushToken[first]']);
  });

  test('a token-acquisition failure is swallowed to skipped — startup is never blocked', async () => {
    mocks.getExpoPushTokenAsync.mockRejectedValue(new Error('offline'));
    const ports = makePorts('ExponentPushToken[old]');
    expect(await registerPushTokenOnAppStart(ports)).toBe('skipped');
    expect(ports.posted).toEqual([]);
    expect(ports.errors).toHaveLength(1);
  });

  test('a POST failure leaves the last-registered value untouched, so the next start retries', async () => {
    mocks.getExpoPushTokenAsync.mockResolvedValue(tokenValue('ExponentPushToken[new]'));
    const ports = makePorts('ExponentPushToken[old]');
    ports.postToken = () => Promise.reject(new Error('500'));
    expect(await registerPushTokenOnAppStart(ports)).toBe('skipped');
    expect(ports.last).toBe('ExponentPushToken[old]'); // NOT advanced
  });
});

describe('enrollment trigger (api/04-push §2 (b): always registers)', () => {
  test('registers even when the token equals the last-registered value (to stamp user_id)', async () => {
    mocks.getExpoPushTokenAsync.mockResolvedValue(tokenValue('ExponentPushToken[same]'));
    const ports = makePorts('ExponentPushToken[same]');
    const outcome = await registerPushTokenOnEnrollment(ports);
    expect(outcome).toBe('sent');
    expect(ports.posted).toEqual(['ExponentPushToken[same]']);
  });
});
