// The fetch adapter for "Gaji saya" (apps/server/src/routes/pay.ts): the signed-in person's own pay,
// read as them (`X-Acting-User`, with their person session on a shared device) on this device's
// bearer, the same shape as `qris-transport.ts`. No device keeps a colleague's pay for them, so this
// is always a live read; with no connection it says so and the screen offers to try again.
import { monthOf, type OwnPayResult, type PayStatement } from '@bolusi/modules/pay';
import { PERSON_SESSION_HEADER } from '@bolusi/schemas';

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

/** The read for one signed-in person; a switch of user binds a new one. */
export function createFetchOwnPay(
  config: OwnPayTransportConfig,
): (actingUserId: string) => (at: number) => Promise<OwnPayResult> {
  const doFetch = config.fetchImpl ?? fetch;
  return (actingUserId) => async (at) => {
    const token = await config.deviceToken();
    if (token === null) return { ok: false, reason: 'failed' };
    const proof = (await config.personSession?.(actingUserId)) ?? null;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), OWN_PAY_TIMEOUT_MS);
    let response: Response;
    try {
      response = await doFetch(`${config.baseUrl}/v1/pay/own?at=${Math.trunc(at)}`, {
        signal: abort.signal,
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Acting-User': actingUserId,
          ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
        },
      });
    } catch {
      return { ok: false, reason: 'offline' };
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) return { ok: false, reason: 'failed' };
    const body: unknown = await response.json().catch(() => undefined);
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
