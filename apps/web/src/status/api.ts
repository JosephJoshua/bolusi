// Reads a servisan's status from the server that serves this page. The answer's shape is the
// server's contract (@bolusi/schemas PublicRepairStatus); it is not re-validated here, to keep zod
// out of a page customers load over mobile data.
import type { PublicRepairStatus } from '@bolusi/schemas';

import { fetchInTime } from '../in-time.js';

export type StatusResult =
  | { readonly kind: 'found'; readonly status: PublicRepairStatus }
  | { readonly kind: 'notFound' }
  | { readonly kind: 'ended' }
  /** No connection, a server fault or an answer this page cannot read: worth trying again. */
  | { readonly kind: 'failed'; readonly server: boolean };

export async function fetchStatus(
  code: string,
  fetcher: typeof fetch = fetch,
): Promise<StatusResult> {
  try {
    const res = await fetchInTime(fetcher, `/v1/public/status/${encodeURIComponent(code)}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (res.status === 404) {
      const body = (await res.json().catch(() => null)) as {
        error?: { details?: { reason?: string } };
      } | null;
      return body?.error?.details?.reason === 'ended' ? { kind: 'ended' } : { kind: 'notFound' };
    }
    if (!res.ok) return { kind: 'failed', server: true };
    const status = (await res.json()) as PublicRepairStatus;
    return typeof status.status === 'string' && Array.isArray(status.steps)
      ? { kind: 'found', status }
      : { kind: 'failed', server: true };
  } catch {
    return { kind: 'failed', server: false };
  }
}

export type PriceAnswerResult =
  /** Recorded: the page as it now stands. */
  | { readonly kind: 'answered'; readonly status: PublicRepairStatus }
  /** Answered already, or the servisan moved on: reload to see how it stands. */
  | { readonly kind: 'decided' }
  /** No connection or a server fault: nothing was recorded, worth trying again. */
  | { readonly kind: 'failed'; readonly server: boolean };

/** Send the customer's yes or no to one waiting price change. */
export async function answerPrice(
  code: string,
  lineId: string,
  answer: 'agree' | 'decline',
  fetcher: typeof fetch = fetch,
): Promise<PriceAnswerResult> {
  try {
    const res = await fetchInTime(
      fetcher,
      `/v1/public/status/${encodeURIComponent(code)}/prices/${encodeURIComponent(lineId)}`,
      {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer }),
        cache: 'no-store',
      },
    );
    if (res.status === 409 || res.status === 404) return { kind: 'decided' };
    if (!res.ok) return { kind: 'failed', server: true };
    const status = (await res.json()) as PublicRepairStatus;
    return typeof status.status === 'string' && Array.isArray(status.steps)
      ? { kind: 'answered', status }
      : { kind: 'failed', server: true };
  } catch {
    return { kind: 'failed', server: false };
  }
}
