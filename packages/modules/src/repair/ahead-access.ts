// Who may read the cash forecast ("Perkiraan uang"): whoever keeps a store's books, holding every
// permission it is counted from there. One of them left out would make it wrong, so without it there
// is no forecast. The menus and the server's route ask this one rule.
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

export function opensAhead(runtime: { hasPermission(permissionId: string): boolean }): boolean {
  return AHEAD_PERMISSIONS.every((permission) => runtime.hasPermission(permission));
}
