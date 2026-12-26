// The customer's pages on a bad line: each ends in a reason and "Coba lagi", never a white page or
// grey blocks for good.
import { initI18n } from '@bolusi/i18n';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import { registerRepairCatalog } from '@bolusi/modules/repair/customer-page';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { fetchBookingPage, sendBookingRequest } from '../src/booking/api.js';
import { ANSWER_LIMIT_MS } from '../src/in-time.js';
import { fetchOrderPage, sendOrder } from '../src/order/api.js';
import { PageCode } from '../src/PageCode.js';
import { answerPrice, fetchStatus } from '../src/status/api.js';
import { StatusPage } from '../src/status/StatusPage.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// They fill in their copy as they load, which needs the language first.
initI18n({ locale: 'id' });
registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
const { BookingPage } = await import('../src/booking/BookingPage.js');
const { OrderPage } = await import('../src/order/OrderPage.js');

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** A line that takes a request and never answers; like the browser's, it ends when told to stop. */
const hanging = vi.fn<typeof fetch>(
  (_url, init) =>
    new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
    }),
);

describe('a server that never answers', () => {
  test.each([
    ['status', StatusPage],
    ['booking', BookingPage],
    ['order', OrderPage],
  ])('the %s page offers to try again', async (_name, Page) => {
    render(<Page code="K7Q-0042" fetcher={hanging} />);
    await pass(ANSWER_LIMIT_MS - 1);
    expect(screen.queryByRole('button')).toBeNull();
    await pass(1);
    const asked = hanging.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    expect(hanging.mock.calls.length).toBe(asked + 1);
  });

  test('every request of theirs ends', async () => {
    const answers = Promise.all([
      fetchStatus('c', hanging),
      answerPrice('c', 'l', 'agree', hanging),
      fetchBookingPage('c', hanging),
      sendBookingRequest('c', {} as never, hanging),
      fetchOrderPage('c', hanging),
      sendOrder('c', {} as never, hanging),
    ]);
    await pass(ANSWER_LIMIT_MS);
    expect((await answers).map((answer) => answer.kind)).toEqual(Array(6).fill('failed'));
  });
});

describe('a page whose code does not load', () => {
  const Page = ({ code }: { readonly code: string }) => <p>halaman {code}</p>;

  test('says so at once when it fails, and tries again', async () => {
    const onRetry = vi.fn();
    const load = () => Promise.reject(new TypeError('dropped'));
    render(<PageCode load={load} code="x" onRetry={onRetry} />);
    await pass(0);
    fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  test('says so when it hangs, and still opens if it comes after all', async () => {
    let bring: (page: typeof Page) => void = () => undefined;
    const code = new Promise<typeof Page>((resolve) => {
      bring = resolve;
    });
    const load = () => code;
    render(<PageCode load={load} code="x" />);
    await pass(ANSWER_LIMIT_MS);
    expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeTruthy();
    bring(Page);
    await pass(0);
    expect(screen.getByText('halaman x')).toBeTruthy();
  });
});
