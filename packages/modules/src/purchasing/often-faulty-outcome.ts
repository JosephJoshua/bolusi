// What reading the parts and suppliers that keep coming back faulty can answer (GET
// /v1/ai/stock/often-faulty).
import type { OftenFaultyRes } from '@bolusi/schemas';

export type OftenFaultyOutcome =
  | { readonly kind: 'listed'; readonly res: OftenFaultyRes }
  | { readonly kind: 'offline' | 'denied' | 'unavailable' };
