// What a store of each kind offers (docs/product-scope.md, "Gudang"): the shells on phone and PC
// show Servisan and the Kas drawer only where they are kept.
import { worksIn } from '@bolusi/core';
import { keepsCounter, type StoreKind } from '@bolusi/schemas';

import { repairModule } from './manifest.js';

export interface StorePlaces {
  /** Servisan, with its price list: a shop's alone. */
  readonly servisan: boolean;
  /** The Kas drawer and sales: everywhere but a pure Gudang. */
  readonly counter: boolean;
}

export function placesAt(kind: StoreKind): StorePlaces {
  return { servisan: worksIn(repairModule, kind), counter: keepsCounter(kind) };
}
