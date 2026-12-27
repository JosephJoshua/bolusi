// Where parts that arrive in a store come from, and who says whether they did.
//
// As with part uses (part-use.ts), stock never reads another workflow's records. The module that
// owns a source (purchasing, for a receipt from a supplier) supplies a check, and the composition
// root (`@bolusi/modules`) wires each kind to it. The receive rule runs it on the device and on the
// server, so only parts a receipt really lists can come into stock, once, and in its quantity.
import type { Kysely } from 'kysely';

import type { OpRuleContext } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import type { OutsideStockSinkKind, OutsideStockSourceKind, StockSourceKind } from './constants.js';

export interface StockSourceCheck {
  readonly op: SignedOperation;
  readonly sourceId: string;
  readonly itemId: string;
  readonly qty: number;
  /** The judging side's projection. A source reads only its own module's tables. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each source types its own tables
  readonly db: Kysely<any>;
  readonly holdsPermission: OpRuleContext<unknown>['holdsPermission'];
  /** The server writing the movement itself, signed as the business's system. */
  readonly bySystem?: boolean;
}

export interface StockSourceTarget {
  /**
   * Refuse (throw the owning module's refusal) unless this source brought `qty` of this part into
   * the op's store. Returns how the source reads in stock history (an order number), which the op
   * must carry.
   */
  check(input: StockSourceCheck): Promise<{
    readonly label: string;
    /** The phone it came out of: only a sparepart listed for that phone may come in. */
    readonly fits?: { readonly brand: string; readonly model: string };
  }>;
  /**
   * For a sink: refuse unless `qty` of this part may come back from it into the op's store (a
   * cancelled sale), returning its label as `check` does. Absent: nothing comes back from it.
   */
  checkBack?(input: StockSourceCheck): Promise<{ readonly label: string }>;
  /**
   * Who buys what this source brings in (`purchasing.buy` for a supplier's delivery): they may
   * price a delivery they received without reading costs. Absent: only those who read costs price.
   */
  readonly pricedBy?: string;
  /**
   * What a piece that came in from this source cost, by the source's own records, for the server
   * to price it itself (a delivery by its supplier's bill), or null when they do not say. Absent:
   * the server never prices this source.
   */
  systemCost?(input: SystemCostInput): Promise<SystemCost | null>;
  /**
   * The source's own price replaces one a person typed (a delivery's bill over the price typed at
   * receiving): the server reprices a priced movement too. Absent: a priced movement keeps its price.
   */
  readonly systemCostWins?: true;
  /**
   * Who voided this receipt (an owner taking a delivery recorded by mistake back out), or null while
   * it stands. Absent: this source is never voided.
   */
  voidedBy?(input: Omit<SystemCostInput, 'itemId' | 'movementId'>): Promise<string | null>;
  /**
   * Refuse (throw the owning module's refusal) voiding a receipt whose `qty` pieces of this part
   * have partly left again under the source's own records (returned to the supplier). Absent: the
   * stock on hand alone decides.
   */
  checkVoid?(input: Omit<SystemCostInput, 'movementId'> & { readonly qty: number }): Promise<void>;
}

/** A price for a received movement: a piece, and all its pieces when that is not a whole rupiah each. */
export interface SystemCost {
  readonly unitCost: number;
  readonly totalCost: number | null;
}

export interface SystemCostInput {
  readonly tenantId: string;
  /** The store the parts came into. */
  readonly storeId: string;
  readonly sourceId: string;
  readonly itemId: string;
  /** The received movement being priced. */
  readonly movementId: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each source types its own tables
  readonly db: Kysely<any>;
}

/** The sources other modules own, wired at the composition root. */
export type StockSourceTargets = Readonly<Record<OutsideStockSourceKind, StockSourceTarget>>;

/** Every source the receive rule checks: the outside ones and inventory's own (transfers). */
export type AllStockSourceTargets = Readonly<Record<StockSourceKind, StockSourceTarget>>;

/**
 * Where parts leave to outside the business (a return to a supplier), wired at the composition root
 * as the sources are. `check` refuses unless the record sent `qty` of this part from this store, in
 * the place the movement names, and returns the label the movement must carry.
 */
export type StockSinkTargets = Readonly<Record<OutsideStockSinkKind, StockSourceTarget>>;
