import { describe, expect, test, vi } from 'vitest';

import { ALERT_REPEAT_MS, alertFromLog, alertOnErrorLogs, createAlerter } from './alerts.js';

function recorder() {
  const sent: { url: string; title: string; body: string }[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    sent.push({ url: String(url), title: headers['Title']!, body: String(init?.body) });
    return new Response('ok');
  });
  return { sent, fetch: fetch as unknown as typeof globalThis.fetch };
}

describe('error alerts', () => {
  test('posts the title and body, then holds repeats of one title for the window', async () => {
    const { sent, fetch } = recorder();
    let now = 0;
    const alert = createAlerter({
      url: 'https://ntfy.sh/x',
      host: 'api.bolusi.id',
      now: () => now,
      fetch,
    });
    await alert('qris sweep failed', 'boom');
    await alert('qris sweep failed', 'boom again');
    await alert('summary push failed', 'other');
    expect(sent.map((s) => s.title)).toEqual([
      'Bolusi api.bolusi.id: qris sweep failed',
      'Bolusi api.bolusi.id: summary push failed',
    ]);
    now += ALERT_REPEAT_MS;
    await alert('qris sweep failed', 'third');
    expect(sent.at(-1)?.body).toBe('third\n(+1 more like this in the last 10 min)');
  });

  test('a failing alert endpoint never throws into the server', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof globalThis.fetch;
    const alert = createAlerter({ url: 'https://ntfy.sh/x', host: 'h', now: () => 0, fetch });
    await expect(alert('t', 'b')).resolves.toBeUndefined();
  });

  test('console.error still logs and also alerts, titled by its message', async () => {
    const { sent, fetch } = recorder();
    const logged: unknown[][] = [];
    const target = { error: (...args: unknown[]) => logged.push(args) };
    alertOnErrorLogs(
      target,
      createAlerter({ url: 'https://ntfy.sh/x', host: 'h', now: () => 0, fetch }),
    );
    target.error('cost nota check failed', { tenantId: 't1' }, new Error('timeout'));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(logged).toHaveLength(1);
    expect(sent[0]!.title).toBe('Bolusi h: cost nota check failed');
    expect(sent[0]!.body).toMatch(/^\{"tenantId":"t1"\}\nError: timeout/);
  });

  test("Node's own warnings are logged but send nothing", () => {
    const logged: unknown[][] = [];
    const target = { error: (...args: unknown[]) => logged.push(args) };
    const alert = vi.fn(async () => undefined);
    alertOnErrorLogs(target, alert);
    target.error('(node:6728) ExperimentalWarning: SQLite is an experimental feature');
    expect(logged).toHaveLength(1);
    expect(alert).not.toHaveBeenCalled();
  });

  test('a non-string first argument is titled "error"', () => {
    expect(alertFromLog([new Error('x')]).title).toBe('error');
    expect(alertFromLog(['only a message']).body).toBe('only a message');
  });
});
