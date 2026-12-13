// Erasing a personal browser nobody has used for a while. The web app keeps its person's data in the
// browser between visits; a laptop left behind, or a computer someone stopped using, must not keep
// it for good. Each PIN sign-in stamps the time, and a start long after the last one erases the
// device before any screen shows its data, the same way a blocked device is erased.
import { readMeta, writeMeta, type ClockPort } from '@bolusi/core';

import type { Bootstrapped } from './bootstrap.js';

/** `meta_kv` key: when someone last signed in with their PIN on this device, in ms. */
export const LAST_SIGN_IN_META_KEY = 'auth.lastSignInAt';

/** Stamp a PIN sign-in. */
export async function recordSignIn(app: Bootstrapped, clock: ClockPort): Promise<void> {
  await writeMeta(app.db.db as never, LAST_SIGN_IN_META_KEY, String(clock.now()));
}

export interface UnusedWipeDeps {
  /** The data-layer boot. Called again after the erase, to open the fresh empty database. */
  readonly boot: () => Promise<Bootstrapped>;
  /** Forget a cached boot, so the call after the erase opens a new database. */
  readonly forgetBoot?: () => void;
  /** Erase everything the app keeps on this device, the database closed. */
  readonly eraseDevice: () => Promise<void>;
  readonly clock: ClockPort;
  /** How long a device may go without a sign-in before it is erased. */
  readonly forgetAfterMs: number;
}

/**
 * Boot, and erase a registered device whose last sign-in is older than `forgetAfterMs`. A device
 * registered before the stamp existed gets one now, so it is counted from today.
 */
export async function bootErasingUnused(deps: UnusedWipeDeps): Promise<Bootstrapped> {
  const app = await deps.boot();
  if (app.deviceId === null) return app;
  const stamp = Number(await readMeta(app.db.db as never, LAST_SIGN_IN_META_KEY));
  if (!Number.isFinite(stamp) || stamp <= 0) {
    await recordSignIn(app, deps.clock);
    return app;
  }
  if (deps.clock.now() - stamp <= deps.forgetAfterMs) return app;
  await app.close();
  deps.forgetBoot?.();
  await deps.eraseDevice();
  return deps.boot();
}
