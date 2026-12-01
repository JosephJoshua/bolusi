// JSON for a projection column, in canonical key order.
import { canonicalizeJcs, type JsonValue } from '@bolusi/core';

/**
 * An op's payload reaches an applier with its keys in whatever order its path produced: the order
 * the command built them on the writing device, sorted on a device that rebuilt it from the signed
 * text or pulled it. Plain `JSON.stringify` would store different bytes for the same op, and
 * devices would not converge (`bolusi/canonical-json-in-appliers`).
 */
export function canonicalJson(value: unknown): string {
  return canonicalizeJcs(value as JsonValue);
}
