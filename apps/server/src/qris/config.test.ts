import { describe, expect, test } from 'vitest';

import { loadConfig } from '../config.js';
import { qrisFromConfig } from './config.js';

const base = { databaseUrl: 'postgres://x', port: 3000, secureCookies: true };
const key = Buffer.alloc(32, 3).toString('base64');

describe('QRIS through Xendit from the boot config', () => {
  test('is off when neither setting is given', () => {
    expect(qrisFromConfig(base)).toBeUndefined();
  });

  test('refuses half a setup, or one with no system key to sign payments with', () => {
    expect(() => qrisFromConfig({ ...base, paymentSecretsKey: key })).toThrow(/both/);
    expect(() =>
      qrisFromConfig({ ...base, paymentSecretsKey: key, publicUrl: 'https://api.test' }),
    ).toThrow(/SYSTEM_KEY_DIR/);
  });

  test('is on with all three', () => {
    const qris = qrisFromConfig({
      ...base,
      paymentSecretsKey: key,
      publicUrl: 'https://api.test',
      systemKeyDir: '/keys',
    });
    expect(qris?.publicUrl).toBe('https://api.test');
    // No business may use Xendit test mode unless named.
    expect(qris?.testTenants.size).toBe(0);
  });

  test('lets only the named test businesses use Xendit test mode', () => {
    const tenant = '01920000-0000-7000-8000-00000000abcd';
    const config = loadConfig({
      DATABASE_URL: 'postgres://x',
      PAYMENT_SECRETS_KEY: key,
      PUBLIC_URL: 'https://api.test',
      SYSTEM_KEY_DIR: '/keys',
      QRIS_TEST_TENANTS: ` ${tenant.toUpperCase()} `,
    });
    expect([...(qrisFromConfig(config)?.testTenants ?? [])]).toEqual([tenant]);
    expect(() => loadConfig({ DATABASE_URL: 'postgres://x', QRIS_TEST_TENANTS: 'all' })).toThrow();
  });
});
