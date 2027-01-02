// A store's booking page talks to the server that serves it. The answers' shapes are the server's
// contract (@bolusi/schemas PublicBookingPage); they are not re-validated here, to keep the page
// small for mobile data.
import type {
  BookingRequestRefusal,
  PublicBookingPage,
  PublicBookingRequest,
} from '@bolusi/schemas';

import { fetchInTime } from '../in-time.js';

export type PageResult =
  | { readonly kind: 'found'; readonly page: PublicBookingPage }
  | { readonly kind: 'notFound' }
  /** No connection, a server fault or an answer this page cannot read: worth trying again. */
  | { readonly kind: 'failed'; readonly server: boolean };

export type SendResult =
  | { readonly kind: 'sent' }
  | { readonly kind: 'refused'; readonly reason: BookingRequestRefusal }
  | { readonly kind: 'tooFast' }
  | { readonly kind: 'notFound' }
  | { readonly kind: 'failed'; readonly server: boolean };

const REASONS: Readonly<Record<BookingRequestRefusal, true>> = {
  timePassed: true,
  phoneInvalid: true,
  alreadySent: true,
  busy: true,
};

const base = (code: string) => `/v1/public/booking/${encodeURIComponent(code)}`;

export async function fetchBookingPage(
  code: string,
  fetcher: typeof fetch = fetch,
): Promise<PageResult> {
  try {
    const res = await fetchInTime(fetcher, base(code), {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (res.status === 404) return { kind: 'notFound' };
    if (!res.ok) return { kind: 'failed', server: true };
    const page = (await res.json()) as Partial<PublicBookingPage> | null;
    return typeof page?.now === 'number' && page.store !== undefined && page.hours !== undefined
      ? { kind: 'found', page: { store: page.store, now: page.now, hours: page.hours } }
      : { kind: 'failed', server: true };
  } catch {
    return { kind: 'failed', server: false };
  }
}

export async function sendBookingRequest(
  code: string,
  request: PublicBookingRequest,
  fetcher: typeof fetch = fetch,
): Promise<SendResult> {
  try {
    const res = await fetchInTime(fetcher, `${base(code)}/requests`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      cache: 'no-store',
    });
    if (res.ok) return { kind: 'sent' };
    if (res.status === 404) return { kind: 'notFound' };
    if (res.status === 429) return { kind: 'tooFast' };
    if (res.status !== 409) return { kind: 'failed', server: true };
    const answer = (await res.json()) as {
      error?: { details?: { reason?: string } };
    } | null;
    const reason = answer?.error?.details?.reason;
    return reason !== undefined && reason in REASONS
      ? { kind: 'refused', reason: reason as BookingRequestRefusal }
      : { kind: 'failed', server: true };
  } catch {
    return { kind: 'failed', server: false };
  }
}
