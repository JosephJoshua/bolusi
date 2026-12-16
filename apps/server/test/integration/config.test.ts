// Zod-validated boot config (security-guide §10): read once, fail loud on a missing required var.
import { describe, expect, test } from 'vitest';

import { loadConfig } from '../../src/config.js';

describe('loadConfig', () => {
  test('parses DATABASE_URL and defaults PORT to 3000', () => {
    const config = loadConfig({ DATABASE_URL: 'postgres://u:p@localhost:5432/db' });
    expect(config).toEqual({
      databaseUrl: 'postgres://u:p@localhost:5432/db',
      port: 3000,
      secureCookies: true,
    });
  });

  test('an empty value is unset, as an env file with blank optional lines writes them', () => {
    const config = loadConfig({
      DATABASE_URL: 'postgres://x',
      PORT: '',
      ALERT_URL: '',
      AI_GEMINI_API_KEY: '',
      AI_RP_PER_USD: '',
    });
    expect(config).toEqual({ databaseUrl: 'postgres://x', port: 3000, secureCookies: true });
    expect(() => loadConfig({ DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
  });

  test('takes the Web Push keys and subject together or not at all', () => {
    const keys = {
      WEB_PUSH_PUBLIC_KEY: `B${'A'.repeat(86)}`,
      WEB_PUSH_PRIVATE_KEY: 'A'.repeat(43),
      WEB_PUSH_SUBJECT: 'mailto:ops@example.com',
    };
    expect(loadConfig({ DATABASE_URL: 'postgres://x', ...keys }).webPush).toEqual({
      publicKey: keys.WEB_PUSH_PUBLIC_KEY,
      privateKey: keys.WEB_PUSH_PRIVATE_KEY,
      subject: keys.WEB_PUSH_SUBJECT,
    });
    expect(loadConfig({ DATABASE_URL: 'postgres://x' }).webPush).toBeUndefined();
    expect(() =>
      loadConfig({ DATABASE_URL: 'postgres://x', ...keys, WEB_PUSH_SUBJECT: '' }),
    ).toThrow(/together/);
    expect(() =>
      loadConfig({ DATABASE_URL: 'postgres://x', ...keys, WEB_PUSH_SUBJECT: 'ops@example.com' }),
    ).toThrow(/WEB_PUSH_SUBJECT/);
  });

  test('takes an https ALERT_URL only', () => {
    expect(
      loadConfig({ DATABASE_URL: 'postgres://x', ALERT_URL: 'https://ntfy.sh/t' }).alertUrl,
    ).toBe('https://ntfy.sh/t');
    expect(() =>
      loadConfig({ DATABASE_URL: 'postgres://x', ALERT_URL: 'http://ntfy.sh/t' }),
    ).toThrow(/ALERT_URL/);
  });

  test('coerces a PORT string to an integer', () => {
    const config = loadConfig({ DATABASE_URL: 'postgres://x', PORT: '8080' });
    expect(config.port).toBe(8080);
  });

  test('marks cookies Secure unless PUBLIC_URL is a plain-http origin', () => {
    const at = (PUBLIC_URL?: string) =>
      loadConfig({
        DATABASE_URL: 'postgres://x',
        ...(PUBLIC_URL === undefined ? {} : { PUBLIC_URL }),
      }).secureCookies;
    expect(at()).toBe(true);
    expect(at('https://api.example.com')).toBe(true);
    expect(at('http://192.168.1.5:3000')).toBe(false);
    expect(() => at('not a url')).toThrow(/Invalid server configuration/);
  });

  test('reads TRUSTED_PROXY_CIDRS, and refuses to boot on a malformed one', () => {
    expect(loadConfig({ DATABASE_URL: 'postgres://x' }).trustedProxies).toBeUndefined();
    const config = loadConfig({ DATABASE_URL: 'postgres://x', TRUSTED_PROXY_CIDRS: '10.0.0.0/8' });
    expect(config.trustedProxies?.check('10.9.9.9', 'ipv4')).toBe(true);
    expect(() =>
      loadConfig({ DATABASE_URL: 'postgres://x', TRUSTED_PROXY_CIDRS: 'proxy' }),
    ).toThrow(/TRUSTED_PROXY_CIDRS/);
  });

  test('throws when DATABASE_URL is absent', () => {
    expect(() => loadConfig({})).toThrow(/Invalid server configuration/);
  });

  test('throws on an out-of-range PORT', () => {
    expect(() => loadConfig({ DATABASE_URL: 'postgres://x', PORT: '70000' })).toThrow();
  });
});
