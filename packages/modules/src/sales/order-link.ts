// "Link pesanan": a reseller's standing order link (Joseph 2026-12-16). One link per named customer
// with a phone in a store; the page it opens lists the store's goods at the customer's category
// prices and their open penawaran, and takes orders that wait in Pesanan.
//
// The code is the link's only credential (shared/link-code.ts): made on the device so it works
// offline, bound to the tenant, store and customer by its rule, and replaced or turned off by owner
// or Manajer. A replaced link's old code stops working on the next lookup.
import {
  displayLinkCode,
  LINK_NONCE_BYTES,
  linkCodeFor,
  linkNonceFrom,
  linkUrl,
  normalizeLinkCode,
} from '../shared/link-code.js';
import { ORDER_PATH_PREFIX } from './constants.js';

/** Separates this hash from any other the app takes over the same ids. */
const DOMAIN = 'bolusi/sales-order-link/v1';

export const ORDER_NONCE_BYTES = LINK_NONCE_BYTES;

export const orderNonceFrom = linkNonceFrom;

/** Whose link it is: what its code is bound to. */
export interface OrderLinkOwner {
  readonly tenantId: string;
  readonly storeId: string;
  readonly customerId: string;
}

export function orderCodeFor(
  owner: OrderLinkOwner,
  nonce: string,
  sha256: (data: Uint8Array) => Uint8Array,
): string {
  return linkCodeFor(DOMAIN, [owner.tenantId, owner.storeId, owner.customerId], nonce, sha256);
}

/** A code as typed, alone or as the end of `bolusi.id/p/K7M2Q9XA4BRS`. */
export function normalizeOrderCode(typed: string): string | null {
  return normalizeLinkCode(typed, ORDER_PATH_PREFIX);
}

export const displayOrderCode = displayLinkCode;

/** The reseller's page under `site` (e.g. `https://bolusi.id`). */
export function orderLink(site: string, code: string): string {
  return linkUrl(site, ORDER_PATH_PREFIX, code);
}
