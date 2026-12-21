// The id of a record made on request (a reseller's order, a new karyawan), worked out from the key
// the asker minted for it (@bolusi/schemas `zRequestKey`). The same key in the same `scope` is the
// same record, so a request sent again after a lost answer finds what it already made, and no asker
// can name a record of its own choosing.
import { sha256Hex } from './crypto/index.js';

/** Shaped as a UUIDv7, as every record id. `scope` says what is made and for whom. */
export function idOfRequest(scope: readonly string[], key: string): string {
  const hex = sha256Hex(['bolusi/request/v1', ...scope, key].join(':'));
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
