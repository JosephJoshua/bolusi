// The web page where a store's customers ask for a booking (product-scope.md, "Bookings and the
// technician queue"). One page per store. The code in its address is not a secret: the store gives
// it to anyone, and the page only takes a request. It is still random and bound to the store
// (shared/link-code.ts), so a new address ends an old one that was misused. Platform-free.
import {
  linkCodeFor,
  linkNonceFrom,
  linkUrl,
  LINK_NONCE_BYTES,
  normalizeLinkCode,
} from '../shared/link-code.js';

/** The path of the page, under the site that serves it. */
export const BOOKING_PATH_PREFIX = '/j/';

/** Separates this hash from any other the app takes over the same ids. */
const DOMAIN = 'bolusi/repair-booking-link/v1';

export const BOOKING_NONCE_BYTES = LINK_NONCE_BYTES;
export const bookingNonceFrom = linkNonceFrom;

export function bookingCodeFor(
  owner: { readonly tenantId: string; readonly storeId: string },
  nonce: string,
  sha256: (data: Uint8Array) => Uint8Array,
): string {
  return linkCodeFor(DOMAIN, [owner.tenantId, owner.storeId], nonce, sha256);
}

/** A code as typed, alone or as the end of `bolusi.id/j/K7M2Q9XA4BRS`. */
export function normalizeBookingCode(typed: string): string | null {
  return normalizeLinkCode(typed, BOOKING_PATH_PREFIX);
}

/** The store's page under `site` (e.g. `https://bolusi.id`). */
export function bookingLink(site: string, code: string): string {
  return linkUrl(site, BOOKING_PATH_PREFIX, code);
}
