// The code of a link that stands in for an account: a customer's servisan page (repair
// status-link.ts) or a reseller's order page (sales order-link.ts).
//
// The code is the only credential, so it is random, never derived from a number or a phone. It is a
// hash of a random nonce and the ids the link belongs to, under a domain naming the kind of link.
// The op carries the nonce and the code, and its rule checks the one against the other on the device
// and on the server, so a code copied off paper cannot be recorded anywhere else; that would take a
// 60-bit hash preimage.
//
// Twelve Crockford base32 characters: 60 bits, no I, L, O or U, so a code typed from paper survives
// a misread 0/O or 1/I/L, and fits a small QR code in alphanumeric mode.
import { utf8ToBytes } from '@bolusi/core';

/** Crockford's base32 alphabet. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export const LINK_CODE_LENGTH = 12;

/** A code as stored and as the link carries it. */
export const LINK_CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{12}$/;

/** Random bytes in a link's nonce (`ctx.randomBytes(LINK_NONCE_BYTES)`). */
export const LINK_NONCE_BYTES = 16;

/** A nonce as the op carries it: lowercase hex. */
export const LINK_NONCE_PATTERN = /^[0-9a-f]{32}$/;

export function linkNonceFrom(bytes: Uint8Array): string {
  if (bytes.length < LINK_NONCE_BYTES) throw new RangeError('linkNonceFrom: too few bytes');
  return Array.from(bytes.subarray(0, LINK_NONCE_BYTES), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

/**
 * The code for a link's nonce: the first 60 bits of a SHA-256 over the domain, the ids it belongs
 * to and the nonce, by the injected crypto port (`ctx.sha256`).
 */
export function linkCodeFor(
  domain: string,
  ids: readonly string[],
  nonce: string,
  sha256: (data: Uint8Array) => Uint8Array,
): string {
  const digest = sha256(utf8ToBytes([domain, ...ids, nonce].join('\n')));
  let bits = 0n;
  for (const byte of digest.subarray(0, 8)) bits = (bits << 8n) | BigInt(byte);
  let code = '';
  for (let i = 0; i < LINK_CODE_LENGTH; i += 1) {
    code += ALPHABET[Number((bits >> BigInt(64 - 5 * (i + 1))) & 31n)];
  }
  return code;
}

/**
 * A code as someone typed it: any case, with spaces or dashes, and the letters Crockford reads as
 * digits (O as 0; I and L as 1), alone or as the end of the address under `pathPrefix`
 * (`bolusi.id/c/K7M2Q9XA4BRS`). Null when it cannot be a code.
 */
export function normalizeLinkCode(typed: string, pathPrefix: string): string | null {
  const path = pathPrefix.replace(/^\/|\/$/g, '');
  const code = typed
    .trim()
    .replace(new RegExp(`^.*/${path}/(.*?)/?$`, 'i'), '$1')
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return LINK_CODE_PATTERN.test(code) ? code : null;
}

/** The code in three groups of four, for reading aloud or typing from paper: `K7M2-Q9XA-4BRS`. */
export function displayLinkCode(code: string): string {
  return code.match(/.{1,4}/g)?.join('-') ?? code;
}

/** A link's page under `site` (e.g. `https://bolusi.id`), without a trailing slash. */
export function linkUrl(site: string, pathPrefix: string, code: string): string {
  return `${site.replace(/\/+$/, '')}${pathPrefix}${code}`;
}
