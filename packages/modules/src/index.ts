// @bolusi/modules — the defineModule manifests (04-module-contract), and THE ONE registration list
// both apps fold from.
//
// ── ONE LIST, NOT TWO LITERALS (task 90; CLAUDE.md §2.8) ──────────────────────────────────────────
//
// `registerModules(list)` derives a build's permission vocabulary, its op-type→applier map AND its
// operation registry from a single module list. Before task 90 that list was hand-maintained TWICE —
// `SERVER_MODULES` in `apps/server/src/deps.ts` and `CLIENT_MODULES` in `apps/mobile/src/bootstrap/
// modules.ts` — and NOTHING checked the two agreed. They agreed only by coincidence: a task that
// appended a module to one and not the other would ship a server that folds an op type the device
// answers `UNKNOWN_TYPE` to (or the reverse), and BOTH halves typecheck, because each list is
// independently well-formed (04 §1). Only a test could see it, and no test compared the two.
//
// `ALL_MODULES` is that single source. `apps/server` and `apps/mobile` both register from it, so
// there is exactly one place to add a module and one place a deletion can happen — and when it does,
// both apps' registration suites go red off the same edit (that is the property, falsified in
// `index.test.ts` and in each app's registration suite).
//
// ── PLATFORM-FREE, SO THE SERVER CARRIES NO RN EDGE (08 §3.2) ─────────────────────────────────────
//
// This entry (`@bolusi/modules`, the `.` export) imports the `platform`/`auth` manifests from
// `@bolusi/core` and the `notes` manifest from `./notes/manifest` — its definition module, not the
// `./notes` barrel (importing the barrel would pull its whole public surface into this entry's graph
// and mislabel the barrel's other re-exports as unused). All three are platform-free; this never
// touches `./notes/screens` (the RN-only surface, importable ONLY from apps/mobile —
// `bolusi/boundaries` rule 3), so the server importing `ALL_MODULES` puts no react-native edge on
// its graph. The split export is what keeps that true; do not re-export anything under `./screens`.
//
// ── THE CAST (04 §2; mirrors both apps' former per-element casts) ─────────────────────────────────
//
// `AnyModuleDefinition<DB>` is CONTRAVARIANT in `DB` (`apply(db: Kysely<DB>, …)`), so two concrete
// modules over different schemas are mutually unassignable and a heterogeneous list cannot be built
// without erasing `DB`. `never` is the shared bottom the client already used; the appliers are
// dialect-neutral (04 §2) and the T-8 applier-conformance suite is what proves each folds
// byte-identically on both engines. `apps/server` re-casts to its own generated `DB` at the import
// site. The cast lives ONCE here now, in the manifests' home, rather than per element in two apps.
import {
  authModule,
  platformModule,
  registerModules,
  type AnyModuleDefinition,
} from '@bolusi/core';

import { donorPhoneSource } from './repair/donor-phone.js';
import type { ApprovalKinds } from './approvals/kinds.js';
import { createApprovalsModule, type ApprovalsModule } from './approvals/manifest.js';
import { defineInventoryModule, type InventoryModule } from './inventory/index.js';
import { systemStockCost } from './inventory/system-cost.js';
import { brokenPiecesFollowUp } from './inventory/transfers/damage.js';
import { TRANSFER_STOCK_SOURCES } from './inventory/transfers/sources.js';
import { createMoneyApprovalKinds } from './money/approval-kinds.js';
import { createMoneyModule } from './money/manifest.js';
import { createPaidAfterCancel, type PaidAfterCancel } from './money/paid-after-cancel.js';
import { notesModule } from './notes/manifest.js';
import { payModule } from './pay/manifest.js';
import { purchasingModule } from './purchasing/manifest.js';
import { supplierPaymentPayout } from './purchasing/payments/payout.js';
import { gudangPaymentPayout } from './purchasing/gudang/payout.js';
import { supplierRefundPayout } from './purchasing/payments/refunds.js';
import { kasbonGrantedPayout, kasbonSettledPayout, salaryPaidPayout } from './pay/payout.js';
import {
  returnCancelledSource,
  returnRefusedSource,
  returnReplacementSource,
  supplierReturnSink,
} from './purchasing/returns/stock.js';
import { purchaseReceiptSource } from './purchasing/stock-source.js';
import {
  consignmentReceiptSource,
  consignmentReturnSink,
  supplierConsignor,
} from './purchasing/consignment/operations.js';
import { supplierOrderSupplies } from './purchasing/reorder-supplies.js';
import { payApprovalKinds } from './pay/approval-kinds.js';
import { repairApprovalKinds } from './repair/approval-kinds.js';
import { salesApprovalKinds } from './sales/approval-kinds.js';
import { repairModule } from './repair/manifest.js';
import { REPAIR_DOCUMENT_KIND, repairMoneyDocument } from './repair/money-document.js';
import { repairOutsideJobSource } from './repair/outside-jobs.js';
import { repairPartUse } from './repair/part-use.js';
import { salesModule } from './sales/manifest.js';
import { OPENING_BON_DOCUMENT_KIND, SALES_DOCUMENT_KIND } from './sales/constants.js';
import { salesMoneyDocument } from './sales/money-document.js';
import { openingBonMoneyDocument } from './sales/opening-bon-document.js';
import { depositMoneyDocument } from './sales/deposit-document.js';
import { DEPOSIT_DOCUMENT_KIND } from './money/constants.js';
import { saleStockSink, warrantyStockSink } from './sales/rules.js';
import {
  closedChargeFollowUp,
  stockOwnedFollowUp,
  stockPricingFollowUp,
  storeJobFollowUp,
  type SystemFollowUp,
} from './system-writes.js';

/**
 * The one `inventory` instance: stock rules ask the module that owns each use whether parts may be
 * drawn for it, each source whether parts came in from it, and each outside sink whether parts left
 * for it, so all are wired here, where every module is in reach.
 */
const STOCK_SOURCES = {
  purchase_receipt: purchaseReceiptSource,
  return_replacement: returnReplacementSource,
  return_refused: returnRefusedSource,
  return_cancelled: returnCancelledSource,
  consignment_receipt: consignmentReceiptSource,
  donor_phone: donorPhoneSource,
};
/** Where parts come from besides Kiriman, for smart reordering: supplier orders. */
export const REORDER_SUPPLIES = [supplierOrderSupplies];

export const inventoryModule: InventoryModule = defineInventoryModule(
  { repair_ticket: repairPartUse },
  STOCK_SOURCES,
  {
    supplier_return: supplierReturnSink,
    sale: saleStockSink,
    warranty: warrantyStockSink,
    consignment_return: consignmentReturnSink,
  },
  supplierConsignor,
  REORDER_SUPPLIES,
);

/**
 * The price the server gives a received movement by itself (a delivery at its bill's price), with
 * every source wired as the stock rules have them; null when there is none to give.
 */
export function serverStockCost(
  db: Parameters<typeof systemStockCost>[0],
  scope: Parameters<typeof systemStockCost>[2],
  movementId: string,
): ReturnType<typeof systemStockCost> {
  return systemStockCost(db, { ...STOCK_SOURCES, ...TRANSFER_STOCK_SOURCES }, scope, movementId);
}

/** Every record the server writes itself after a push (system-writes.ts), in the order it runs them. */
export const SERVER_FOLLOW_UPS: readonly SystemFollowUp[] = [
  // First: the stock it writes is owned and priced by the two after it.
  brokenPiecesFollowUp,
  // Then: whose goods a movement was decides whether its cost is frozen below.
  stockOwnedFollowUp,
  stockPricingFollowUp((db, scope, movementId) =>
    serverStockCost(db as unknown as Parameters<typeof serverStockCost>[0], scope, movementId),
  ),
  closedChargeFollowUp,
  // After it: a lost phone's charge is taken off first.
  storeJobFollowUp,
];
export type { SystemFollowUp, SystemWrite } from './system-writes.js';

export { purchasingModule, payModule, salesModule };

/**
 * The money ledger, checking each charge against the module that issued the document, and each
 * drawer payout against the record it pays out. A module that charges customers adds its document
 * source here.
 */
const moneyDocumentSources = {
  [REPAIR_DOCUMENT_KIND]: repairMoneyDocument,
  [SALES_DOCUMENT_KIND]: salesMoneyDocument,
  [DEPOSIT_DOCUMENT_KIND]: depositMoneyDocument,
  [OPENING_BON_DOCUMENT_KIND]: openingBonMoneyDocument,
};
export const moneyModule = createMoneyModule(
  moneyDocumentSources,
  {
    supplier_paid: supplierPaymentPayout,
    gudang_paid: gudangPaymentPayout,
    kasbon_granted: kasbonGrantedPayout,
    kasbon_settled: kasbonSettledPayout,
    salary_paid: salaryPaidPayout,
    supplier_refunded: supplierRefundPayout,
  },
  repairOutsideJobSource,
);

/** Whether an accepted payment landed on a called-off document and overpaid it (the server's flag). */
export const paidAfterCancel: PaidAfterCancel = createPaidAfterCancel(moneyDocumentSources);

/**
 * Approval requests, for the decisions each module lets an owner hand out. A module with such
 * decisions adds its kinds here.
 */
export const approvalKinds: ApprovalKinds = {
  ...repairApprovalKinds,
  ...createMoneyApprovalKinds(moneyDocumentSources),
  ...payApprovalKinds,
  ...salesApprovalKinds,
};

export const approvalsModule: ApprovalsModule = createApprovalsModule(approvalKinds);

/**
 * The modules every Bolusi build registers — the ONE list `SERVER_MODULES` and `CLIENT_MODULES`
 * both are (04 §1/§3/§4; 02 §3.2). Order is `platform`, `notes`, `repair`, `inventory`, `purchasing`, `money`, `approvals`, `pay`, `sales`, `auth`; a registration list's
 * failure mode is a silent omission, so the count is guarded in `index.test.ts` (T-14) and folded
 * on the real push path (server) and real bootstrap (client) — an empty list would fold nothing.
 */
export const ALL_MODULES = [
  platformModule,
  notesModule,
  repairModule,
  inventoryModule,
  purchasingModule,
  moneyModule,
  approvalsModule,
  payModule,
  salesModule,
  authModule,
] as unknown as readonly AnyModuleDefinition<never>[];

let homeStoreOnly: ((permission: string, closed: boolean) => boolean) | null = null;

/**
 * Whether a store visit offers a permission's actions, as the core's runtime judges it
 * (`OperationRegistry.homeStoreOnly`), for a preview that has no core (the demo's store visit).
 */
export function offeredOnVisit(permission: string, closed = false): boolean {
  homeStoreOnly ??= registerModules(ALL_MODULES).operations.homeStoreOnly;
  return !homeStoreOnly(permission, closed);
}
export * from './role-abilities.js';
