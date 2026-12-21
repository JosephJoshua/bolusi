// Error alerts (docs/production.md "Alerts"). With ALERT_URL set, every error the server logs
// (an unhandled request error, a failed background sweep, a crash) is also POSTed there as plain
// text, the way ntfy.sh topics take it. The same URL receives the backup and restore drill
// failures from deploy/alert.sh, so one subscription on the owner's phone hears all of them.

/** Sends one alert; resolves when it was delivered or given up on. Never rejects. */
export type Alerter = (title: string, body: string) => Promise<void>;

/** One alert per title per window, so a failing sweep does not page every minute. */
export const ALERT_REPEAT_MS = 10 * 60_000;
const SEND_TIMEOUT_MS = 5_000;
const MAX_BODY = 2_000;

export function createAlerter(opts: {
  readonly url: string;
  readonly host: string;
  readonly now: () => number;
  readonly fetch?: typeof fetch;
}): Alerter {
  const send = opts.fetch ?? fetch;
  const lastSent = new Map<string, number>();
  const skipped = new Map<string, number>();
  return async (title, body) => {
    const at = opts.now();
    const last = lastSent.get(title);
    if (last !== undefined && at - last < ALERT_REPEAT_MS) {
      skipped.set(title, (skipped.get(title) ?? 0) + 1);
      return;
    }
    lastSent.set(title, at);
    const more = skipped.get(title) ?? 0;
    skipped.delete(title);
    const text =
      body.slice(0, MAX_BODY) +
      (more === 0 ? '' : `\n(+${more} more like this in the last 10 min)`);
    try {
      await send(opts.url, {
        method: 'POST',
        // ntfy reads Title and Priority; other endpoints ignore them. Header values must be ASCII.
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          Title: `Bolusi ${opts.host}: ${title}`.replace(/[^\x20-\x7e]/g, '?').slice(0, 200),
          Priority: 'high',
        },
        body: text,
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch {
      // The alert channel being down must not take the server with it; the journal still has it.
    }
  };
}

function describe(value: unknown): string {
  if (value instanceof Error) {
    const stack = value.stack ?? `${value.name}: ${value.message}`;
    return stack.split('\n').slice(0, 8).join('\n');
  }
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, (_key, inner: unknown) =>
      inner instanceof Error ? `${inner.name}: ${inner.message}` : inner,
    );
  } catch {
    return String(value);
  }
}

/** The title and body of an alert for one `console.error(...)` call. */
export function alertFromLog(args: readonly unknown[]): { title: string; body: string } {
  const [first, ...rest] = args;
  const title = typeof first === 'string' ? first.slice(0, 80) : 'error';
  const body = (typeof first === 'string' ? rest : args).map(describe).join('\n');
  return { title, body: body === '' ? title : body };
}

/** Node prints its own warnings through console.error, `(node:123) ExperimentalWarning: ...`. */
const NODE_WARNING = /^\(node:\d+\) /;

/**
 * Makes every `console.error` also send an alert, keeping the original output for the journal.
 * Production only (main.ts): every failure the server reports already goes through console.error.
 * Node's own warnings are logged only: one comes at every start, and a restart is not an error.
 */
export function alertOnErrorLogs(target: Pick<Console, 'error'>, alert: Alerter): void {
  const original = target.error.bind(target);
  target.error = (...args: unknown[]) => {
    original(...args);
    if (typeof args[0] === 'string' && NODE_WARNING.test(args[0])) return;
    const { title, body } = alertFromLog(args);
    void alert(title, body);
  };
}
