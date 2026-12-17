// The production-auth emulator lane server entry (task 201-B, subtask d). Spawned as a SEPARATE Node
// process so the real `@bolusi/server` (Hono on PGlite) and its loopback socket OUTLIVE the lane
// driver's blocking `adb`/`maestro` calls — the server must stay up for the whole Maestro run, which a
// `spawnSync` in the driver could not hold (the exact shape `harness-chaos-server.mjs` uses for CHAOS).
//
// On boot it: (1) stands the production-auth server up on host loopback (`127.0.0.1`, fixed LANE_PORT by
// default, `--port 0` for an ephemeral port in tests), asserting the bind is loopback (§2.5: this server
// mints REAL control-session + device tokens, so it MUST NOT listen on the LAN — the guest reaches it via
// the `10.0.2.2` NAT alias, the emulator's alias for the host's IPv4 `127.0.0.1`, so loopback is both
// sufficient and safe; no `adb reverse`); (2) provisions the lane owner (deterministic LANE_OTP) and seeds
// the owner's LANE_PIN verifier (real argon2id) so the enroll bundle carries it; (3) prints ONE ready-marker
// line the driver waits on before it runs `maestro`. Then it stays alive on the open socket until
// SIGTERM/SIGINT, tearing the socket + PGlite down cleanly.
//
// Process scaffold (tsx loader, shutdown lifecycle, failure reporting) is shared with
// `harness-chaos-server.mjs` — see `harness-server-entry.mjs`, which also documents why these imports
// are relative `dist/` paths rather than `@bolusi/harness`.
import { createECDH } from 'node:crypto';

import { installShutdownHandlers, registerTsLoader, runEntry } from './harness-server-entry.mjs';

import {
  formatLaneReady,
  LANE_PORT,
  provisionLaneOwner,
  seedLaneCatalog,
  seedLaneManager,
  startHarnessServer,
  systemSignerKeyStore,
} from '../packages/harness/dist/index.js';

registerTsLoader();

/** Parse `--port <n>` (default LANE_PORT). `0` ⇒ ephemeral. Rejects anything outside a TCP port range. */
function parsePort(argv) {
  const flag = argv.indexOf('--port');
  if (flag === -1) return LANE_PORT;
  const raw = argv[flag + 1];
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`harness-serve-lane: invalid --port ${String(raw)}`);
  }
  return port;
}

async function main() {
  const port = parsePort(process.argv.slice(2));

  // Tear the server (socket + PGlite) down on SIGTERM/Ctrl-C. The closure reads `running` at signal
  // time, not registration time, so a signal arriving mid-boot still releases whatever came up.
  let running;
  installShutdownHandlers(async () => running?.close());

  // §2.5 — the loopback bind is enforced at the BIND SITE, inside `listen()` (packages/harness/src/
  // server.ts): under `productionAuth` it runs `assertLaneLoopbackBind(hostname)` and throws BEFORE the
  // socket opens, so a token-minting server can never reach the LAN. There is deliberately no second
  // check on `running.address` here: `startHarnessServer` cannot return unless that guard already
  // passed, so a re-check would be unreachable code that reads like protection (task 209).
  //
  // That guard is load-bearing, watched go red: disabling it makes this server bind `0.0.0.0` and
  // `production-auth-boot.test.ts` fails with `promise resolved "{ url: 'http://0.0.0.0:…' }" instead
  // of rejecting`. Restore before trusting any of this.
  // Real time: the app stamps its changes with the phone's clock, and the server refuses a change
  // dated more than 10 minutes ahead of its own.
  // With the tenant's system key, as production runs: the server writes its own records after a
  // push (an arrival priced at harga kirim, a delivery at its bill's price, a closed charge).
  const systemSecrets = new Map();
  // `--web-push`: a VAPID public key, so the web app's browsers may turn notifications on.
  const webPushPublicKey = process.argv.includes('--web-push')
    ? createECDH('prime256v1').generateKeys().toString('base64url')
    : undefined;
  running = await startHarnessServer({
    productionAuth: true,
    wallClock: true,
    port,
    systemKeyStore: systemSignerKeyStore(systemSecrets),
    ...(webPushPublicKey === undefined ? {} : { webPushPublicKey }),
  });

  const credentials = await provisionLaneOwner(running.server, (tenantId, seed) =>
    systemSecrets.set(tenantId, seed),
  );
  // A few catalog phones, so model search, the brand fill and the photo preview have something to show.
  await seedLaneCatalog(running.server);
  // `--manager`: a Manajer with a web sign-in, for the web app's browser requests.
  const manager = process.argv.includes('--manager')
    ? await seedLaneManager(running.server, credentials)
    : undefined;
  console.log(
    formatLaneReady({
      url: running.url,
      address: running.address,
      port: running.port,
      credentials,
      ...(manager === undefined ? {} : { manager }),
    }),
  );

  // QA: `kill -USR2 <pid>` makes the server forget every enrolled phone's token (tenant and data
  // kept), so a phone sees what it would after a server restore that lost it.
  process.on('SIGUSR2', () => {
    running.server.forgetDeviceTokens().then(
      (ids) =>
        console.log(
          `harness-serve-lane: forgot ${String(ids.length)} device token(s): ${ids.join(', ')}`,
        ),
      (error) => console.error('harness-serve-lane: forgetting device tokens failed', error),
    );
  });

  // Do NOT exit here: the open socket keeps the event loop alive so the emulator can reach the host for
  // the whole Maestro run. The process ends ONLY via `shutdown()` above.
}

runEntry('harness-serve-lane', main);
