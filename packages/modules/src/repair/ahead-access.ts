// Who may read the cash forecast ("Perkiraan uang"): whoever keeps a store's books, holding every
// permission it is counted from there. One of them left out would make it wrong, so without it there
// is no forecast. The menus and the server's route ask this one rule. And which of Laporan's reports
// have anything to show: the menus offer those, while the server judges each figure on its own.
import { REPORTS, type ReportId } from '@bolusi/schemas';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import { PAY_PERMISSION } from '../pay/constants.js';
import { PURCHASING_PERMISSION } from '../purchasing/constants.js';

export const AHEAD_PERMISSIONS = [
  MONEY_PERMISSION.recordAccountMoney,
  INVENTORY_PERMISSION.readCost,
  PURCHASING_PERMISSION.bills,
  PAY_PERMISSION.read,
  PAY_PERMISSION.advances,
] as const;

type Permissions = { hasPermission(permissionId: string): boolean };

export function opensAhead(runtime: Permissions): boolean {
  return AHEAD_PERMISSIONS.every((permission) => runtime.hasPermission(permission));
}

/** What a report is counted from as a whole; one with none here shows each figure to who reads it. */
const REPORT_PERMISSIONS: Partial<Record<ReportId, readonly string[]>> = {
  profit: [INVENTORY_PERMISSION.readCost],
  months: [INVENTORY_PERMISSION.readCost],
  balance: [INVENTORY_PERMISSION.readCost],
  cashflow: [INVENTORY_PERMISSION.readCost],
  accountant: [INVENTORY_PERMISSION.readCost],
  tax: [INVENTORY_PERMISSION.readCost, MONEY_PERMISSION.recordAccountMoney],
};

/**
 * The reports Laporan offers this person, in its order: the rest would always be empty for them.
 * Permissions here are those at the device's own store, so an owner with `otherStores` to open (the
 * store switch) is offered every report: it counts the stores they own as well.
 */
export function readableReports(runtime: Permissions, otherStores: boolean): readonly ReportId[] {
  return REPORTS.filter(
    (report) =>
      otherStores ||
      (REPORT_PERMISSIONS[report] ?? []).every((permission) => runtime.hasPermission(permission)),
  );
}
