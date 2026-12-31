// How long the customer pages wait for the server: a line that takes a request and never answers
// ends in the same "try again" as no line at all.
export const ANSWER_LIMIT_MS = 15_000;

/** `fetcher`, giving up once the whole answer has not come within `limitMs`. */
export function fetchInTime(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  limitMs = ANSWER_LIMIT_MS,
): Promise<Response> {
  const stop = new AbortController();
  // Runs on while the body is read; once that is done it stops nothing.
  setTimeout(() => stop.abort(), limitMs);
  return fetcher(url, { ...init, signal: stop.signal });
}
