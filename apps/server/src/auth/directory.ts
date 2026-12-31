// The AuthDirectory port — the server's seam over the ONLY cross-tenant reads in the system
// (10-db-schema §6.4 / D14). Token verification and login must resolve the tenant FROM an opaque
// credential before it is known, which forTenant cannot express; db-server exposes three narrow,
// definer-gated lookups for exactly this. This port lets the app depend on their SHAPE while the
// production binding wires the real db-server functions and tests inject a fake over a migrated
// real-PG16 DB (the auth bootstrap is inherently cross-tenant, so the fake reads as owner — that is
// correct, not a shortcut: RLS is precisely what these three reads do not rely on).
import {
  findControlSessionByTokenHash,
  findDeviceByTokenHash,
  findLoginCredential,
  findStatusLink,
  findBookingLink,
  findReportLink,
  findOrderLink,
  findEveningTenants,
  findUnpaidQrisCharges,
  type ControlSessionAuthRecord,
  type DeviceAuthRecord,
  type LoginCredentialRecord,
  type StatusLinkRecord,
  type BookingLinkRecord,
  type OrderLinkRecord,
  type UnpaidQrisChargeRecord,
} from '@bolusi/db-server';

export type {
  DeviceAuthRecord,
  ControlSessionAuthRecord,
  LoginCredentialRecord,
  StatusLinkRecord,
  BookingLinkRecord,
  OrderLinkRecord,
  UnpaidQrisChargeRecord,
};

export interface AuthDirectory {
  findDeviceByTokenHash(tokenHashHex: string): Promise<DeviceAuthRecord | undefined>;
  findControlSessionByTokenHash(
    tokenHashHex: string,
  ): Promise<ControlSessionAuthRecord | undefined>;
  findLoginCredential(loginIdentifier: string): Promise<LoginCredentialRecord | undefined>;
  /** A customer's status link code → its servisan (routes/public-status.ts). */
  findStatusLink(code: string): Promise<StatusLinkRecord | undefined>;
  /** A reseller's order link code → its customer and store (routes/public-order.ts). */
  findOrderLink(code: string): Promise<OrderLinkRecord | undefined>;
  findBookingLink(code: string): Promise<BookingLinkRecord | undefined>;
  /** The code on a store's counter sign → its store (routes/public-report.ts). */
  findReportLink(code: string): Promise<BookingLinkRecord | undefined>;
  /** Unpaid, unsettled QRIS charges whose QR expires after `expiresAfter` (qris/service.ts sweep). */
  findUnpaidQrisCharges(
    expiresAfter: number,
    settleMs: number,
  ): Promise<readonly UnpaidQrisChargeRecord[]>;
  /** Businesses with an active device, for the evening summary and AI look (ai/summary-push.ts). */
  findEveningTenants(): Promise<readonly string[]>;
}

/** Production binding — the db-server D14 exports (getDb → bolusi_app → definer functions). */
export const dbAuthDirectory: AuthDirectory = {
  findDeviceByTokenHash,
  findControlSessionByTokenHash,
  findLoginCredential,
  findStatusLink,
  findBookingLink,
  findReportLink,
  findOrderLink,
  findUnpaidQrisCharges,
  findEveningTenants,
};
