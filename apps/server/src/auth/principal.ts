// Who a request authenticated as (api/00 §3): a device token or a control session, exactly one.
import type { Context } from 'hono';

import type { AppEnv, DevicePrincipal } from '../env.js';
import { ApiError } from '../errors.js';

/** The device a device-only route acts for; a control session there is `401 AUTH_TOKEN_INVALID`. */
export function requireDevice(c: Context<AppEnv>): DevicePrincipal {
  const device = c.get('device');
  if (device === undefined) throw new ApiError('AUTH_TOKEN_INVALID');
  return device;
}
