// A servisan's status link: the code printed on the slip (and sent on WhatsApp) that lets the
// customer follow the repair on the web without an account (product-scope.md, "Customers follow
// their repair online").
//
// The code is made on the device at intake so it works offline, and the page shows it once the
// servisan has synced. How a code is made and checked: shared/link-code.ts.
import {
  displayLinkCode,
  LINK_CODE_PATTERN,
  LINK_NONCE_BYTES,
  LINK_NONCE_PATTERN,
  linkCodeFor,
  linkNonceFrom,
  linkUrl,
  normalizeLinkCode,
} from '../shared/link-code.js';

/** A code as stored and as the link carries it. */
export const STATUS_CODE_PATTERN = LINK_CODE_PATTERN;

/** The path of the customer's page, under the site that serves it. */
export const STATUS_PATH_PREFIX = '/c/';

/** Random bytes in a link's nonce (`ctx.randomBytes(STATUS_NONCE_BYTES)`). */
export const STATUS_NONCE_BYTES = LINK_NONCE_BYTES;

/** A nonce as the op carries it: lowercase hex. */
export const STATUS_NONCE_PATTERN = LINK_NONCE_PATTERN;

/** Separates this hash from any other the app takes over the same ids. */
const DOMAIN = 'bolusi/repair-status-link/v1';

export const statusNonceFrom = linkNonceFrom;

/** Where a servisan lives: what its code is bound to. */
export interface StatusLinkOwner {
  readonly tenantId: string;
  readonly storeId: string;
  readonly ticketId: string;
}

/** The code for a servisan's link nonce (shared/link-code.ts). */
export function statusCodeFor(
  owner: StatusLinkOwner,
  nonce: string,
  sha256: (data: Uint8Array) => Uint8Array,
): string {
  return linkCodeFor(DOMAIN, [owner.tenantId, owner.storeId, owner.ticketId], nonce, sha256);
}

/** A code as someone typed it, alone or as the end of `bolusi.id/c/K7M2Q9XA4BRS`. */
export function normalizeStatusCode(typed: string): string | null {
  return normalizeLinkCode(typed, STATUS_PATH_PREFIX);
}

/**
 * The code in a slip's link, as its QR code scans; null for anything else, a bare code included: 12
 * digits typed in a search are a phone number.
 */
export function statusCodeInLink(text: string): string | null {
  return text.toLowerCase().includes(STATUS_PATH_PREFIX) ? normalizeStatusCode(text) : null;
}

/** The code in three groups of four, for reading aloud or typing from paper: `K7M2-Q9XA-4BRS`. */
export const displayStatusCode = displayLinkCode;

/** The customer's link under `site` (e.g. `https://bolusi.id`), without a trailing slash. */
export function statusLink(site: string, code: string): string {
  return linkUrl(site, STATUS_PATH_PREFIX, code);
}

/**
 * The link as its QR code carries it: in capitals, so it packs into the code's alphanumeric mode
 * and makes a smaller code. The site and the page both read the path in any case.
 */
export function statusQrText(site: string, code: string): string {
  return statusLink(site, code).toUpperCase();
}

/** The link without its scheme, to type from paper: `bolusi.id/c/K7M2Q9XA4BRS`. */
export function statusAddress(site: string, code: string): string {
  return statusLink(site, code).replace(/^https?:\/\//i, '');
}
