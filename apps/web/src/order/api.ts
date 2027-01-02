// A reseller's order page talks to the server that serves it. The answers' shapes are the server's
// contract (@bolusi/schemas PublicOrderPage); they are not re-validated here, to keep zod out of a
// page resellers load over mobile data.
import type { OrderRefusal, PublicOrderPage, PublicOrderRequest } from '@bolusi/schemas';

import { fetchInTime } from '../in-time.js';

export type PageResult =
  | { readonly kind: 'found'; readonly page: PublicOrderPage }
  | { readonly kind: 'notFound' }
  /** No connection, a server fault or an answer this page cannot read: worth trying again. */
  | { readonly kind: 'failed'; readonly server: boolean };

export type WriteResult =
  | { readonly kind: 'done'; readonly page: PublicOrderPage; readonly number?: string }
  /** The store's records did not allow it; the page as it now stands comes with the reason. */
  | {
      readonly kind: 'refused';
      readonly reason: OrderRefusal | 'decided';
      readonly page: PublicOrderPage;
    }
  | { readonly kind: 'tooFast' }
  | { readonly kind: 'notFound' }
  | { readonly kind: 'failed'; readonly server: boolean };

const base = (code: string) => `/v1/public/order/${encodeURIComponent(code)}`;

function isPage(value: unknown): value is PublicOrderPage {
  const page = value as Partial<PublicOrderPage> | null;
  return page !== null && Array.isArray(page.items) && Array.isArray(page.quotes);
}

export async function fetchOrderPage(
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
    const page: unknown = await res.json();
    return isPage(page) ? { kind: 'found', page } : { kind: 'failed', server: true };
  } catch {
    return { kind: 'failed', server: false };
  }
}

async function write(url: string, body: unknown, fetcher: typeof fetch): Promise<WriteResult> {
  try {
    const res = await fetchInTime(fetcher, url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? null : JSON.stringify(body),
      cache: 'no-store',
    });
    if (res.status === 404) return { kind: 'notFound' };
    if (res.status === 429) return { kind: 'tooFast' };
    if (res.status === 409) {
      const error = (await res.json().catch(() => null)) as {
        error?: { details?: { reason?: string; page?: unknown } };
      } | null;
      const details = error?.error?.details;
      const reason = details?.reason;
      if (
        isPage(details?.page) &&
        (reason === 'soldOut' ||
          reason === 'pricesChanged' ||
          reason === 'notOffered' ||
          reason === 'decided')
      ) {
        return { kind: 'refused', reason, page: details.page };
      }
      return { kind: 'failed', server: true };
    }
    if (!res.ok) return { kind: 'failed', server: true };
    const answer = (await res.json()) as unknown;
    if (isPage(answer)) return { kind: 'done', page: answer };
    const ordered = answer as { page?: unknown; number?: unknown } | null;
    return isPage(ordered?.page) && typeof ordered.number === 'string'
      ? { kind: 'done', page: ordered.page, number: ordered.number }
      : { kind: 'failed', server: true };
  } catch {
    return { kind: 'failed', server: false };
  }
}

export function sendOrder(
  code: string,
  request: PublicOrderRequest,
  fetcher: typeof fetch = fetch,
): Promise<WriteResult> {
  return write(`${base(code)}/orders`, request, fetcher);
}

export function agreeToQuote(
  code: string,
  quoteId: string,
  fetcher: typeof fetch = fetch,
): Promise<WriteResult> {
  return write(`${base(code)}/quotes/${encodeURIComponent(quoteId)}/agree`, undefined, fetcher);
}
