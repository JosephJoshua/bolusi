// The fetch adapter for "Gaji saya" (apps/server/src/routes/pay.ts): the signed-in person's own pay,
// read as them (`X-Acting-User`, with their person session on a shared device) on this device's
// bearer, the same shape as `qris-transport.ts`. No device keeps a colleague's pay for them, so this
// is always a live read; with no connection it says so and the screen offers to try again. The days
// a store's people were at another store are read the same way, for the store's Absensi.
import {
  monthOf,
  type ElsewhereDay,
  type ElsewhereDays,
  type OwnPayResult,
  type PayStatement,
} from '@bolusi/modules/pay';
import { PERSON_SESSION_HEADER } from '@bolusi/schemas';

import { fetchWhole } from './transport.js';

export interface OwnPayTransportConfig {
  /** Base URL of the server, no trailing slash. */
  readonly baseUrl: string;
  /** The `bdt_` device token, read at call time, never cached. */
  readonly deviceToken: () => Promise<string | null>;
  /** The signed-in person's session (device person-access.ts `sessionFor`), or null for none. */
  readonly personSession?: (actingUserId: string) => Promise<string | null>;
  /** Injected for tests; defaults to the global. */
  readonly fetchImpl?: typeof fetch;
}

/** On a weak signal a read can hang far longer than anyone waits at a screen. */
export const OWN_PAY_TIMEOUT_MS = 15_000;

function isStatement(value: unknown): value is { statement: PayStatement } {
  if (typeof value !== 'object' || value === null) return false;
  const statement = (value as { statement?: unknown }).statement;
  return (
    typeof statement === 'object' &&
    statement !== null &&
    typeof (statement as { userId?: unknown }).userId === 'string' &&
    Array.isArray((statement as { payouts?: unknown }).payouts)
  );
}

type PayRead =
  | { readonly ok: true; readonly body: unknown }
  | { readonly ok: false; readonly reason: 'offline' | 'failed' };

/** A pay read as one signed-in person, on this device's bearer. */
async function readAs(
  config: OwnPayTransportConfig,
  actingUserId: string,
  path: string,
): Promise<PayRead> {
  const token = await config.deviceToken();
  if (token === null) return { ok: false, reason: 'failed' };
  const proof = (await config.personSession?.(actingUserId)) ?? null;
  let response: Response;
  try {
    response = await fetchWhole(
      config.fetchImpl ?? fetch,
      `${config.baseUrl}${path}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Acting-User': actingUserId,
          ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
        },
      },
      OWN_PAY_TIMEOUT_MS,
    );
  } catch {
    return { ok: false, reason: 'offline' };
  }
  if (!response.ok) return { ok: false, reason: 'failed' };
  return { ok: true, body: await response.json().catch(() => undefined) };
}

function isElsewhereDays(value: unknown): value is ElsewhereDays {
  if (typeof value !== 'object' || value === null) return false;
  const { userIds, days } = value as { userIds?: unknown; days?: unknown };
  return (
    Array.isArray(userIds) &&
    Array.isArray(days) &&
    days.every((day: Partial<ElsewhereDay> | null) => typeof day?.store === 'string')
  );
}

/** The days a store's people were at another one, for whoever keeps its Absensi (`elsewhereDays`). */
export function createFetchElsewhereDays(
  config: OwnPayTransportConfig,
): (actingUserId: string, storeId: string) => (month: string) => Promise<ElsewhereDays | null> {
  return (actingUserId, storeId) => async (month) => {
    const read = await readAs(
      config,
      actingUserId,
      `/v1/pay/elsewhere-days?storeId=${storeId}&month=${month}`,
    );
    return read.ok && isElsewhereDays(read.body) ? read.body : null;
  };
}

/** The read for one signed-in person; a switch of user binds a new one. */
export function createFetchOwnPay(
  config: OwnPayTransportConfig,
): (actingUserId: string) => (at: number) => Promise<OwnPayResult> {
  return (actingUserId) => async (at) => {
    const read = await readAs(config, actingUserId, `/v1/pay/own?at=${Math.trunc(at)}`);
    if (!read.ok) return read;
    const { body } = read;
    if (!isStatement(body) || body.statement.userId !== actingUserId) {
      return { ok: false, reason: 'failed' };
    }
    // The month is the store's, as this device tells time, as everywhere else in pay.
    const month = monthOf(at);
    return {
      ok: true,
      statement: {
        ...body.statement,
        month,
        paidThisMonth: body.statement.payouts.some(
          (row) => row.month === month && row.voidedAt === null,
        ),
      },
    };
  };
}
