// Boot entry (08 §5.1 `pnpm dev`). Reads config once (security-guide §10), builds the app with
// the production per-IP key source (node-server's getConnInfo — a real socket address, read past
// X-Forwarded-For only when that address is a configured trusted proxy), and serves via
// @hono/node-server.
import { hostname } from 'node:os';
import { resolve } from 'node:path';

import {
  assertRowSecurityRole,
  createGuessWindowStore,
  findEveningTenants,
  forTenant as dbForTenant,
} from '@bolusi/db-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';

import { aiGatewayFromConfig } from './ai/config.js';
import { alertOnErrorLogs, alertFromLog, createAlerter } from './alerts.js';
import { createApp } from './app.js';
import { gitHubReleaseSource } from './app-updates/releases.js';
import { loadConfig } from './config.js';
import { defaultClientIp } from './deps.js';
import type { AppEnv } from './env.js';
import { PostgresWindowLimitStore } from './identity/rate-limits.js';
import { requireMediaStorage } from './media/config.js';
import { clientIpBehindProxies } from './middleware/client-ip.js';
import { serverCryptoPort } from './oplog/index.js';
import { pushPortFromConfig } from './push/expo-transport.js';
import { WebPushSender, withWebPush } from './push/web-push.js';
import { qrisFromConfig } from './qris/config.js';
import { createSecretSealer } from './qris/seal.js';
import { createDualhookClient, dualhookHealth } from './whatsapp/dualhook.js';
import { dualhookAccount } from './whatsapp/linking.js';
import { serveWithRealtime } from './realtime/serve.js';
import {
  assertSystemKeys,
  DirectorySystemKeyStore,
  requireSystemKeyDir,
} from './sync/system-key-store.js';

const config = loadConfig();

// ERROR ALERTS (alerts.ts): every console.error also goes to ALERT_URL. A crash is logged, alerted
// (waiting for the send) and exits non-zero, so systemd restarts the server.
if (config.alertUrl !== undefined) {
  const alert = createAlerter({
    url: config.alertUrl,
    host: config.publicUrl === undefined ? hostname() : new URL(config.publicUrl).host,
    now: () => Date.now(),
  });
  alertOnErrorLogs(console, alert);
  const crash = (error: unknown) => {
    const { body } = alertFromLog([error]);
    process.stderr.write(`server crashed\n${body}\n`);
    void alert('server crashed', body).finally(() => process.exit(1));
  };
  process.on('uncaughtException', crash);
  process.on('unhandledRejection', crash);
}
requireMediaStorage();

// Tenant isolation is RLS, and a superuser or BYPASSRLS login skips it even under FORCE. Refuse to
// listen on such a DATABASE_URL (10-db §6.3: the server connects as bolusi_app).
await assertRowSecurityRole();

// PUSH DELIVERY (task 134; api/04-push §7, 08 §8). This is the ONE production injection point for
// the push sender: build the real `ExpoPushSender` from `EXPO_ACCESS_TOKEN` and inject it, so a
// running server actually delivers what `POST /v1/push/tokens` collects. An absent token is NOT a graceful "push off" — `pushPortFromConfig` THROWS here, before `serve`,
// because a silent push port is the exact defect this task removed. resolveDeps's field default
// (`unconfiguredPushPort`) exists only for the type-derivation `createApp()` and tests (fakes).
// Browsers of the web back office get theirs by Web Push when VAPID keys are set (push/web-push.ts);
// a key pair that does not belong together stops the boot here.
const webPush = config.webPush === undefined ? null : new WebPushSender(config.webPush);
const pushPort = withWebPush(pushPortFromConfig(config), webPush);

// SYSTEM KEYS (review 2026-12-09): `SYSTEM_KEY_DIR` holds the `system-device-<tenantId>.key` files
// `provision-tenant` writes. The server signs its own records with them (conflicts, stock prices, a
// kept down payment's charge, QRIS payments), so a running server requires the directory, and every
// business with an active device must have a key there that matches its system device. Checked
// here, before serving: a missing key would otherwise fail that business's pushes, every retry.
const systemKeyStore = new DirectorySystemKeyStore(requireSystemKeyDir(config), serverCryptoPort);
await assertSystemKeys({
  tenants: findEveningTenants,
  forTenant: dbForTenant,
  keyStore: systemKeyStore,
  crypto: serverCryptoPort,
});

// Integrated QRIS (qris/service.ts): on when PAYMENT_SECRETS_KEY and PUBLIC_URL are both set.
const qris = qrisFromConfig(config);

// WhatsApp through Dualhook (whatsapp/): on with the same two, which seal each number's keys and make
// its address.
const sealer =
  config.paymentSecretsKey === undefined ? undefined : createSecretSealer(config.paymentSecretsKey);
const whatsapp =
  sealer === undefined || config.publicUrl === undefined
    ? {}
    : {
        whatsappSealer: sealer,
        whatsappHealth: dualhookHealth,
        whatsappLinkChecks: true,
        whatsapp: createDualhookClient({
          accountOf: (connection) =>
            dualhookAccount({ forTenant: dbForTenant, sealer }, connection),
        }),
      };

// The AI gateway (docs/ai.md): on when at least one AI provider key is set.
const ai = aiGatewayFromConfig(config, { forTenant: dbForTenant, now: () => Date.now() });

function productionClientIp(c: Context<AppEnv>): string {
  try {
    const address = getConnInfo(c).remote.address;
    if (address !== undefined && address !== '') {
      return clientIpBehindProxies(address, c.req.header('x-forwarded-for'), config.trustedProxies);
    }
  } catch {
    /* getConnInfo needs the node-server binding — fall back to the header source. */
  }
  return defaultClientIp(c);
}

const app = createApp({
  clientIp: productionClientIp,
  // Wrong-guess counters in Postgres (migration 0135): a restart hands out no fresh guesses.
  identityRateStore: new PostgresWindowLimitStore(createGuessWindowStore()),
  secureCookies: config.secureCookies,
  pushPort,
  ...(config.webPush === undefined ? {} : { webPushPublicKey: config.webPush.publicKey }),
  summaryPush: true,
  weekChecks: true,
  reminders: true,
  approvalPushSweep: true,
  runoutPush: true,
  aheadPush: true,
  bankFees: true,
  automaticMessages: true,
  ...(config.publicUrl === undefined ? {} : { publicUrl: config.publicUrl }),
  ...(config.webDir === undefined ? {} : { webDir: resolve(config.webDir) }),
  ...(config.copyDir === undefined ? {} : { copyDir: resolve(config.copyDir) }),
  systemKeyStore,
  ...(config.appUpdatesRepo === undefined
    ? {}
    : { appUpdates: gitHubReleaseSource({ repo: config.appUpdatesRepo }) }),
  ...(qris === undefined ? {} : { qris, qrisSweep: true }),
  ...(ai === undefined ? {} : { ai }),
  ...whatsapp,
});

// Attaches the `ws` server for the GET /v1/realtime upgrade (api/00 §12.1).
serveWithRealtime({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`@bolusi/server listening on :${info.port}`);
});
