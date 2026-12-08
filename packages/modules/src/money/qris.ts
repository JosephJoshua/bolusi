// QRIS through Xendit, as a device sees it (server: apps/server/src/qris). A QRIS method can be
// connected to the store's Xendit account; the counter then shows the customer a QR for the exact
// amount, and once Xendit confirms the payment the server records it as an ordinary money record
// that reaches this device by sync. Online only: offline, or with Xendit down, the counter takes
// QRIS by hand as before. Platform-free: the phone and the PC bind the same port over HTTP.
import { needsApprovalPin } from '@bolusi/core';
import type { QrisCharge, QrisChargeBody, QrisConnection } from '@bolusi/schemas';

import { MONEY_PERMISSION } from './constants.js';
import type { MoneyKey } from './i18n.js';

/** Why a QRIS call did not go through, as the counter can act on it. */
export type QrisFailure =
  | 'offline'
  | 'denied'
  /** The method or the servisan has not reached the server yet. */
  | 'notFound'
  | 'notConnected'
  /** Xendit refused the key: wrong, revoked, or without QRIS. */
  | 'keyRefused'
  /** A Xendit test key, which only a test business may use. */
  | 'testKey'
  | 'amountRefused'
  /** The bill already has a QR that can still be paid: cancel it first. */
  | 'chargeOpen'
  /** QRIS through Xendit is not set up on the server, or Xendit did not answer. */
  | 'unavailable'
  /** The payment itself would be refused (its document, the method switched off). */
  | 'refused'
  /** An owner's change to the account from a shared device: the approval PIN was not given. */
  | 'needsApprovalPin'
  | 'unexpected';

export class QrisError extends Error {
  constructor(readonly reason: QrisFailure) {
    super(`QRIS call failed: ${reason}`);
    this.name = 'QrisError';
  }
}

export const QRIS_FAILURES: readonly QrisFailure[] = [
  'offline',
  'denied',
  'notFound',
  'notConnected',
  'keyRefused',
  'testKey',
  'amountRefused',
  'chargeOpen',
  'unavailable',
  'refused',
  'needsApprovalPin',
  'unexpected',
];

export function qrisFailure(error: unknown): QrisFailure {
  if (needsApprovalPin(error)) return 'needsApprovalPin';
  return error instanceof QrisError ? error.reason : 'unexpected';
}

/** What the counter reads for a failure. */
export const QRIS_FAILURE_KEY: Record<QrisFailure, MoneyKey> = {
  offline: 'money.qris.failure.offline',
  denied: 'money.qris.failure.denied',
  notFound: 'money.qris.failure.notFound',
  notConnected: 'money.qris.failure.notConnected',
  keyRefused: 'money.qris.failure.keyRefused',
  testKey: 'money.qris.failure.testKey',
  amountRefused: 'money.qris.failure.amountRefused',
  chargeOpen: 'money.qris.failure.chargeOpen',
  unavailable: 'money.qris.failure.unavailable',
  refused: 'money.qris.failure.refused',
  needsApprovalPin: 'money.qris.failure.needsApprovalPin',
  unexpected: 'money.qris.failure.unexpected',
};

/** The server calls, as the person signed in on this device. Each rejects with a {@link QrisError}. */
export interface QrisPort {
  /** The connected methods this store can use or manage. */
  connections(): Promise<readonly QrisConnection[]>;
  connect(accountId: string, secretKey: string): Promise<QrisConnection>;
  disconnect(accountId: string): Promise<void>;
  /** A QR for one payment; the same body again returns the same QR. */
  createCharge(body: QrisChargeBody): Promise<QrisCharge>;
  /** Paid yet? */
  charge(id: string): Promise<QrisCharge>;
  /** The bill's QRs, shown from any device of the store, that can still be paid and were not cancelled. */
  openCharges(documentId: string): Promise<readonly QrisCharge[]>;
  /**
   * Give up on a QR to take the bill another way. The server asks Xendit first, so a QR already
   * paid comes back `paid`; otherwise `cancelled` (a customer can still pay it until it expires,
   * and that payment is recorded as money to give back).
   */
  cancel(id: string): Promise<QrisCharge>;
  /** Test mode only, for someone who manages the method: Xendit pays the QR. */
  simulate(id: string): Promise<QrisCharge>;
}

/**
 * Whether to offer test mode's "pay it": the server lets someone who manages the method do it
 * (a store's own method or a central one), and checks which.
 */
export function canSimulateQris(hasPermission: (permission: string) => boolean): boolean {
  return (
    hasPermission(MONEY_PERMISSION.manageAccounts) ||
    hasPermission(MONEY_PERMISSION.manageCentralAccounts)
  );
}
