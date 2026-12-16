// The server's identity limits for a journey that runs a shop's day in minutes (deviceRateLimits).
import type { WindowLimitStore } from '@bolusi/server/test-support';

/** `store`, with the per-device bundle cap `factor` times higher; every other limit as it is. */
export function scaledBundleLimits(store: WindowLimitStore, factor: number): WindowLimitStore {
  return {
    hit: (key, limit, windowMs, nowMs) =>
      store.hit(key, key.startsWith('bundle:') ? limit * factor : limit, windowMs, nowMs),
    refund: (key, windowMs, nowMs) => store.refund(key, windowMs, nowMs),
  };
}
