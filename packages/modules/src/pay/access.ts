// Who sees each pay place: platform-free, so the shells' place map (repair/place-map.ts) reads the
// same rules as the screens.
import { PAY_PERMISSION } from './constants.js';

type Permissions = { hasPermission(permissionId: string): boolean };

/** What this person may see and do with pay here; for showing actions, the rules decide. */
export interface PayAbilities {
  /** Salaries, commission and payouts. */
  readonly view: boolean;
  /** See kasbon and their balances. */
  readonly kasbon: boolean;
  /** Give kasbon and take repayments. */
  readonly givesKasbon: boolean;
  /** Pay the month. */
  readonly pay: boolean;
  /** Salaries and rates, writing off kasbon, commission by hand, cancelling a payout. */
  readonly manage: boolean;
  /** BPJS for the whole business: the main owner's. */
  readonly bpjs: boolean;
}

export function payAbilities(hasPermission: (permissionId: string) => boolean): PayAbilities {
  return {
    view: hasPermission(PAY_PERMISSION.read),
    kasbon: hasPermission(PAY_PERMISSION.advances),
    givesKasbon: hasPermission(PAY_PERMISSION.advances),
    pay: hasPermission(PAY_PERMISSION.pay),
    manage: hasPermission(PAY_PERMISSION.manage),
    bpjs: hasPermission(PAY_PERMISSION.managePayroll),
  };
}

/** Whether the Gaji section shows: for whoever reads pay or keeps kasbon. */
export function opensPay(runtime: { hasPermission(permissionId: string): boolean }): boolean {
  const can = payAbilities((id) => runtime.hasPermission(id));
  return can.view || can.kasbon;
}

/**
 * Whether "Gaji saya" shows: for whoever is paid here, where a server can be asked. Owners are not
 * paid through Gaji, so they have none.
 */
export function opensOwnPay(runtime: {
  readonly own?: unknown;
  hasPermission(permissionId: string): boolean;
}): boolean {
  return (
    runtime.own !== undefined &&
    runtime.hasPermission(PAY_PERMISSION.own) &&
    !runtime.hasPermission(PAY_PERMISSION.manage)
  );
}

/** Whether "Absen" shows: for whoever clocks in at this store. */
export function opensClock(runtime: Permissions): boolean {
  return runtime.hasPermission(PAY_PERMISSION.clock);
}

/** Whether "Absensi" shows: for owners and Manajer, who see everyone's clocks. */
export function opensAttendance(runtime: Permissions): boolean {
  return runtime.hasPermission(PAY_PERMISSION.attendance);
}

/** Whether this person sets the start time and the store's spot. */
export function setsAttendance(runtime: Permissions): boolean {
  return runtime.hasPermission(PAY_PERMISSION.manage);
}
