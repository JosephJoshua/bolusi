// The web page behind a store's counter sign, where a customer who got no slip tells the owner
// (product-scope.md, "Servisan staff did not record"). One code per store, made by the server and
// printed on the sign, so it is no secret; it is still random (shared/link-code.ts), and a new one
// ends an old one that was misused. Platform-free.
import { linkCodeFor, linkUrl, normalizeLinkCode } from '../shared/link-code.js';

/** The path of the page, under the site that serves it. */
export const REPORT_PATH_PREFIX = '/lapor/';

/** Separates this hash from any other the app takes over the same ids. */
const DOMAIN = 'bolusi/repair-report-link/v1';

export function reportCodeFor(
  owner: { readonly tenantId: string; readonly storeId: string },
  nonce: string,
  sha256: (data: Uint8Array) => Uint8Array,
): string {
  return linkCodeFor(DOMAIN, [owner.tenantId, owner.storeId], nonce, sha256);
}

/** A code as typed, alone or as the end of `bolusi.id/lapor/K7M2Q9XA4BRS`. */
export function normalizeReportCode(typed: string): string | null {
  return normalizeLinkCode(typed, REPORT_PATH_PREFIX);
}

/** The store's page under `site` (e.g. `https://bolusi.id`). */
export function reportLink(site: string, code: string): string {
  return linkUrl(site, REPORT_PATH_PREFIX, code);
}
