// The page behind a store's counter sign talks to the server that serves it. The answers' shapes
// are the server's contract (@bolusi/schemas PublicReportPage); they are not re-validated here, to
// keep the page small for mobile data.
import type { PublicReport, PublicReportPage, ReportRefusal } from '@bolusi/schemas';

import { fetchInTime } from '../in-time.js';

export type PageResult =
  | { readonly kind: 'found'; readonly page: PublicReportPage }
  | { readonly kind: 'notFound' }
  /** No connection, a server fault or an answer this page cannot read: worth trying again. */
  | { readonly kind: 'failed'; readonly server: boolean };

export type SendResult =
  | { readonly kind: 'sent' }
  | { readonly kind: 'refused'; readonly reason: ReportRefusal }
  | { readonly kind: 'tooFast' }
  | { readonly kind: 'notFound' }
  | { readonly kind: 'failed'; readonly server: boolean };

const REASONS: Readonly<Record<ReportRefusal, true>> = {
  phoneInvalid: true,
  photoInvalid: true,
  alreadySent: true,
  busy: true,
};

/** A photo over a slow line takes longer than words do. */
const PHOTO_LIMIT_MS = 60_000;

const address = (code: string) => `/v1/public/report/${encodeURIComponent(code)}`;

export async function fetchReportPage(
  code: string,
  fetcher: typeof fetch = fetch,
): Promise<PageResult> {
  try {
    const res = await fetchInTime(fetcher, address(code), {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (res.status === 404) return { kind: 'notFound' };
    if (!res.ok) return { kind: 'failed', server: true };
    const page = (await res.json()) as Partial<PublicReportPage> | null;
    return page?.store === undefined
      ? { kind: 'failed', server: true }
      : { kind: 'found', page: { store: page.store } };
  } catch {
    return { kind: 'failed', server: false };
  }
}

export async function sendReport(
  code: string,
  report: PublicReport,
  fetcher: typeof fetch = fetch,
): Promise<SendResult> {
  try {
    const res = await fetchInTime(
      fetcher,
      address(code),
      {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
        cache: 'no-store',
      },
      report.photo === null ? undefined : PHOTO_LIMIT_MS,
    );
    if (res.ok) return { kind: 'sent' };
    if (res.status === 404) return { kind: 'notFound' };
    if (res.status === 429) return { kind: 'tooFast' };
    if (res.status !== 409) return { kind: 'failed', server: true };
    const answer = (await res.json()) as {
      error?: { details?: { reason?: string } };
    } | null;
    const reason = answer?.error?.details?.reason;
    return reason !== undefined && reason in REASONS
      ? { kind: 'refused', reason: reason as ReportRefusal }
      : { kind: 'failed', server: true };
  } catch {
    return { kind: 'failed', server: false };
  }
}
