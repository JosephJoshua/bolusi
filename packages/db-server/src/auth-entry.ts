// 10-db-schema §6.4 (D14) — the ONLY cross-tenant read path in @bolusi/db-server.
//
// Token verification (every request) and login must resolve the tenant FROM an opaque credential
// — a bdt_/bcs_ bearer token, or a globally-unique loginIdentifier — BEFORE the tenant is known,
// which forTenant cannot express (it requires the tenant and scopes RLS to it). So must a
// customer's status page, whose link code is its only credential. These four functions are the
// narrow, sanctioned exception: each invokes a SECURITY DEFINER SQL function
// (owner bolusi_auth, BYPASSRLS) whose fixed body does ONE keyed lookup and returns the minimal
// fields of the single matched row, nothing on no-match (fail closed). The connecting role stays
// NOBYPASSRLS and can read no byte beyond what the function body returns — an arbitrary
// cross-tenant SELECT on these tables still fails closed (auth-entry.test.ts proves it).
//
// This module holds getDb (internal) but exposes only these fixed lookups — it is NOT a raw
// handle, and there is no way through it to run an arbitrary cross-tenant query.

import {
  controlSessionByTokenHashQuery,
  deviceByTokenHashQuery,
  loginCredentialQuery,
  mapControlSessionRow,
  statusLinkQuery,
  bookingLinkQuery,
  reportLinkQuery,
  orderLinkQuery,
  eveningTenantsQuery,
  unpaidQrisChargesQuery,
} from './auth-lookup-queries.js';

import { getDb } from './db.js';

/** Minimal device auth row for `verifyToken` (bdt_) — api/02-auth §8. */
export interface DeviceAuthRecord {
  readonly tenantId: string;
  readonly storeId: string | null;
  readonly deviceId: string;
  /** Device.status — 'active' | 'revoked' (03-state-machines §5). */
  readonly status: string;
}

/** Minimal control-session auth row for `verifyToken` (bcs_) — api/02-auth §8. */
export interface ControlSessionAuthRecord {
  readonly tenantId: string;
  readonly userId: string;
  readonly sessionId: string;
  /** ms-epoch expiry. */
  readonly expiresAt: number;
  /** ms-epoch revocation, or null. */
  readonly revokedAt: number | null;
}

/** Minimal login credential row for `POST /v1/auth/login` — api/02-auth §4.2. */
export interface LoginCredentialRecord {
  readonly tenantId: string;
  readonly userId: string;
  /** argon2id verifier JSON, or null (PIN-only user — login still runs the dummy KDF). */
  readonly passwordVerifier: string | null;
  /** User.status — 'active' | 'deactivated'. */
  readonly status: string;
}

/** Resolve a device by its SHA-256 token hash (hex). Cross-tenant, definer-gated. */
export async function findDeviceByTokenHash(
  tokenHashHex: string,
): Promise<DeviceAuthRecord | undefined> {
  const { rows } = await deviceByTokenHashQuery(tokenHashHex).execute(getDb());
  return rows[0];
}

/** Resolve a control session by its SHA-256 token hash (hex). Cross-tenant, definer-gated. */
export async function findControlSessionByTokenHash(
  tokenHashHex: string,
): Promise<ControlSessionAuthRecord | undefined> {
  const { rows } = await controlSessionByTokenHashQuery(tokenHashHex).execute(getDb());
  const row = rows[0];
  return row === undefined ? undefined : mapControlSessionRow(row);
}

/** Resolve a user by globally-unique loginIdentifier. Cross-tenant, definer-gated. */
export async function findLoginCredential(
  loginIdentifier: string,
): Promise<LoginCredentialRecord | undefined> {
  const { rows } = await loginCredentialQuery(loginIdentifier).execute(getDb());
  return rows[0];
}

/** Where a customer's status link points: the servisan and its tenant (migration 0028). */
export interface StatusLinkRecord {
  readonly tenantId: string;
  readonly storeId: string;
  readonly ticketId: string;
}

/**
 * Resolve a customer's status link code (the only credential the public page has) to its servisan.
 * Cross-tenant, definer-gated. Undefined when no servisan, or more than one, carries the code.
 */
export async function findStatusLink(code: string): Promise<StatusLinkRecord | undefined> {
  const { rows } = await statusLinkQuery(code).execute(getDb());
  return rows.length === 1 ? rows[0] : undefined;
}

/** Where a reseller's order link points: the customer, their store and tenant (migration 0163). */
export interface OrderLinkRecord {
  readonly tenantId: string;
  readonly storeId: string;
  readonly customerId: string;
}

/**
 * Resolve a reseller's order link code (the only credential their page has) to its customer.
 * Cross-tenant, definer-gated. Undefined when no link, or more than one, carries the code.
 */
export async function findOrderLink(code: string): Promise<OrderLinkRecord | undefined> {
  const { rows } = await orderLinkQuery(code).execute(getDb());
  return rows.length === 1 ? rows[0] : undefined;
}

/** Where a booking page belongs: its store and tenant (migration 0174). */
export interface BookingLinkRecord {
  readonly tenantId: string;
  readonly storeId: string;
}

/**
 * Resolve the code of a store's booking page. Cross-tenant, definer-gated. Undefined when no link,
 * or more than one, carries the code.
 */
export async function findBookingLink(code: string): Promise<BookingLinkRecord | undefined> {
  const { rows } = await bookingLinkQuery(code).execute(getDb());
  return rows.length === 1 ? rows[0] : undefined;
}

/**
 * Resolve the code on a store's counter sign, where a customer reports a repair without a slip.
 * Cross-tenant, definer-gated. Undefined when no sign carries the code.
 */
export async function findReportLink(code: string): Promise<BookingLinkRecord | undefined> {
  const { rows } = await reportLinkQuery(code).execute(getDb());
  return rows[0];
}

/** A QRIS charge still unpaid (migration 0037): its tenant and id, nothing else. */
export interface UnpaidQrisChargeRecord {
  readonly tenantId: string;
  readonly chargeId: string;
}

/**
 * The unpaid QRIS charges whose QR expires after `expiresAfter`, not yet settled (`settleMs`), for the server's own check with
 * Xendit (qris/service.ts sweep). Cross-tenant, definer-gated; at most 500.
 */
export async function findUnpaidQrisCharges(
  expiresAfter: number,
  settleMs: number,
): Promise<readonly UnpaidQrisChargeRecord[]> {
  const { rows } = await unpaidQrisChargesQuery(expiresAfter, settleMs).execute(getDb());
  return rows;
}

/**
 * The businesses with an active device, for the evening summary and AI look (ai/summary-push.ts).
 * Cross-tenant, definer-gated; ids only.
 */
export async function findEveningTenants(): Promise<readonly string[]> {
  const { rows } = await eveningTenantsQuery().execute(getDb());
  return rows.map((row) => row.tenantId);
}
