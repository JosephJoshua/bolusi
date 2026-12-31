/**
 * The D14 auth-lookup QUERIES — shared SQL, not shared execution (task 204, approach 1).
 *
 * WHY THIS SHAPE, AND NOT A FUNCTION THAT TAKES A HANDLE. `auth-entry.ts` keeps `getDb` deliberately
 * unexported so that "an arbitrary cross-tenant query is impossible to express" through this package
 * (08 §3.2 / D7 / FR-1039). The obvious dedup — hoisting the three bodies into functions
 * parameterised over a `Kysely<DB>` — would thread an external handle straight into db-server's
 * authz path, which task 204 calls out as a §6 security-control change requiring an owner decision.
 *
 * So only the QUERY is shared. Each builder returns an unexecuted Kysely `sql` fragment; the caller
 * supplies its own handle at `.execute()`. `@bolusi/db-server` still exports no handle and no way to
 * obtain one, the SECURITY DEFINER gating stays exactly where it was, and the thing that actually
 * drifted — the column list, the quoted aliases, the int8 coercion — now lives once.
 *
 * What this fixes: the aliases were string literals duplicated between `auth-entry.ts` and the
 * harness's `production-auth.ts` mirror. Renaming a definer column on one side left the other
 * silently selecting the old name with NO compile error, so the emulator lane would keep reporting a
 * "production-auth" path that no longer mirrored production.
 */
import { sql } from 'kysely';

/** Raw device row as the definer function returns it. */
export interface DeviceAuthRow {
  readonly tenantId: string;
  readonly storeId: string | null;
  readonly deviceId: string;
  readonly status: string;
}

/** Raw control-session row. `int8` columns arrive as string or number depending on the driver. */
export interface ControlSessionAuthRow {
  readonly tenantId: string;
  readonly userId: string;
  readonly sessionId: string;
  readonly expiresAt: string | number;
  readonly revokedAt: string | number | null;
}

/** Raw login-credential row. */
export interface LoginCredentialRow {
  readonly tenantId: string;
  readonly userId: string;
  readonly passwordVerifier: string | null;
  readonly status: string;
}

/**
 * Resolve a device by SHA-256 token hash (hex). Cross-tenant, definer-gated.
 *
 * Every column carries an explicit quoted alias so the result shape is correct whether or not the
 * executing handle has the `CamelCasePlugin` (the server's does; the harness's PGlite handle does
 * too — the aliases make it independent of that).
 */
export function deviceByTokenHashQuery(tokenHashHex: string) {
  return sql<DeviceAuthRow>`
    SELECT tenant_id AS "tenantId", store_id AS "storeId", device_id AS "deviceId", status
      FROM auth_find_device_by_token_hash(${tokenHashHex})
  `;
}

/** Resolve a control session by SHA-256 token hash (hex). Cross-tenant, definer-gated. */
export function controlSessionByTokenHashQuery(tokenHashHex: string) {
  return sql<ControlSessionAuthRow>`
    SELECT tenant_id AS "tenantId", user_id AS "userId", session_id AS "sessionId",
           expires_at AS "expiresAt", revoked_at AS "revokedAt"
      FROM auth_find_control_session_by_token_hash(${tokenHashHex})
  `;
}

/** Resolve a user by globally-unique loginIdentifier. Cross-tenant, definer-gated. */
export function loginCredentialQuery(loginIdentifier: string) {
  return sql<LoginCredentialRow>`
    SELECT tenant_id AS "tenantId", user_id AS "userId",
           password_verifier AS "passwordVerifier", status
      FROM auth_find_login_credential(${loginIdentifier})
  `;
}

/** Raw status-link row: the servisan a customer's link code names. */
export interface StatusLinkRow {
  readonly tenantId: string;
  readonly storeId: string;
  readonly ticketId: string;
}

/** Resolve a customer's status link code to its servisan. Cross-tenant, definer-gated. */
export function statusLinkQuery(code: string) {
  return sql<StatusLinkRow>`
    SELECT tenant_id AS "tenantId", store_id AS "storeId", ticket_id AS "ticketId"
      FROM public_find_status_link(${code})
  `;
}

/** Raw order-link row: the customer a reseller's order link code names, in one store. */
export interface OrderLinkRow {
  readonly tenantId: string;
  readonly storeId: string;
  readonly customerId: string;
}

/** Resolve a reseller's order link code to its customer and store. Cross-tenant, definer-gated. */
export function orderLinkQuery(code: string) {
  return sql<OrderLinkRow>`
    SELECT tenant_id AS "tenantId", store_id AS "storeId", customer_id AS "customerId"
      FROM public_find_order_link(${code})
  `;
}

/** Raw booking-link row: the store whose booking page a code opens. */
export interface BookingLinkRow {
  readonly tenantId: string;
  readonly storeId: string;
}

/** Resolve a booking page's code to its store. Cross-tenant, definer-gated. */
export function bookingLinkQuery(code: string) {
  return sql<BookingLinkRow>`
    SELECT tenant_id AS "tenantId", store_id AS "storeId"
      FROM public_find_booking_link(${code})
  `;
}

/** Resolve the code on a store's counter sign to its store. Cross-tenant, definer-gated. */
export function reportLinkQuery(code: string) {
  return sql<BookingLinkRow>`
    SELECT tenant_id AS "tenantId", store_id AS "storeId"
      FROM public_find_report_link(${code})
  `;
}

/** Raw unpaid-QR row: a QRIS charge the server should still check with Xendit. */
export interface UnpaidQrisChargeRow {
  readonly tenantId: string;
  readonly chargeId: string;
}

/**
 * Unpaid QRIS charges whose QR expires after `expiresAfter` and that were not looked at `settleMs`
 * past their expiry, the longest unchecked first. Cross-tenant, definer-gated.
 */
export function unpaidQrisChargesQuery(expiresAfter: number, settleMs: number) {
  return sql<UnpaidQrisChargeRow>`
    SELECT tenant_id AS "tenantId", charge_id AS "chargeId"
      FROM qris_find_unpaid_charges(${expiresAfter}, ${settleMs})
  `;
}

/** Businesses with an active device, for the evening summary and AI look (migration 0078). */
export function eveningTenantsQuery() {
  return sql<{ readonly tenantId: string }>`
    SELECT tenant_id AS "tenantId" FROM ai_evening_tenants()
  `;
}

/**
 * Normalise a control-session row's `int8` columns to numbers.
 *
 * Shared for the same reason as the SQL: this coercion was duplicated logic, and dropping or
 * changing it on one side alone would red nothing until a token actually expired on the lane.
 */
export function mapControlSessionRow(row: ControlSessionAuthRow) {
  return {
    tenantId: row.tenantId,
    userId: row.userId,
    sessionId: row.sessionId,
    expiresAt: Number(row.expiresAt),
    revokedAt: row.revokedAt === null ? null : Number(row.revokedAt),
  };
}
