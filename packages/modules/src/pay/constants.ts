// Identifiers for the `pay` module: what the business pays its staff (product-scope.md, "Staff
// pay"). A fixed monthly salary, commission on servisan, kasbon (advances), and one payout per
// person per month, with BPJS held back when the business has it on (bpjs.ts).
//
// Two readers, two sets of records. Kasbon is what an owner or a Manajer hands out and takes back,
// so it is read with "Kasbon" (`pay.advances`). Salaries, commission and payouts are the owners'
// (`pay.read`). A payout's kasbon installment is recorded as a kasbon repayment of its own, so
// whoever keeps kasbon sees every rupiah that came off a balance without seeing anyone's salary.

export const PAY_MODULE_ID = 'pay' as const;

/** One employee's pay terms at one store: their salary and their commission rate. Id = user id. */
export const PAY_EMPLOYEE_ENTITY = 'pay_employee' as const;
/** Someone's kasbon as a whole, by their user id. */
export const PAY_KASBON_ENTITY = 'pay_kasbon' as const;
/** A store's commission setting. Id = store id. */
export const PAY_STORE_ENTITY = 'pay_store' as const;
/** The business's BPJS setting. Id = tenant id. */
export const PAY_BUSINESS_ENTITY = 'pay_business' as const;
/** One kasbon handed out. */
export const PAY_ADVANCE_ENTITY = 'pay_advance' as const;
/** Kasbon coming back: paid into Kas, taken off a payout, or written off. */
export const PAY_REPAYMENT_ENTITY = 'pay_repayment' as const;
/** One month's pay to one person. */
export const PAY_PAYOUT_ENTITY = 'pay_payout' as const;
/** Commission an owner added or took off by hand, with a reason. */
export const PAY_ADJUSTMENT_ENTITY = 'pay_adjustment' as const;
/** A THR or a bonus given to one person. */
export const PAY_EXTRA_ENTITY = 'pay_extra' as const;
/** One clock in or out ("Absen"), with its photo. */
export const PAY_ATTENDANCE_ENTITY = 'pay_attendance' as const;
/** A store's attendance setting: its start time and its spot. Id = store id. */
export const PAY_STORE_ATTENDANCE_ENTITY = 'pay_store_attendance' as const;
/** Days someone is away with leave ("Cuti", "Izin", "Sakit", "Libur"), so they are not missing. */
export const PAY_LEAVE_ENTITY = 'pay_leave' as const;
/** Someone's own week at a store: their days off and start times. Id = user id. */
export const PAY_SCHEDULE_ENTITY = 'pay_schedule' as const;
/** A clock someone forgot or got wrong, added for them with its time and why. */
export const PAY_CLOCK_CORRECTION_ENTITY = 'pay_clock_correction' as const;

export const PAY_TABLE = {
  terms: 'pay_terms',
  storeRates: 'pay_store_rates',
  storeSalesRates: 'pay_store_sales_rates',
  storeInstallRates: 'pay_store_install_rates',
  bpjsSettings: 'pay_bpjs_settings',
  bpjsTerms: 'pay_bpjs_terms',
  taxSettings: 'pay_tax_settings',
  taxTerms: 'pay_tax_terms',
  advances: 'pay_advances',
  repayments: 'pay_repayments',
  payouts: 'pay_payouts',
  adjustments: 'pay_adjustments',
  kasbonCuts: 'pay_kasbon_cuts',
  taxOpenings: 'pay_tax_openings',
  thrTerms: 'pay_thr_terms',
  extras: 'pay_extras',
  attendance: 'pay_attendance',
  storeAttendance: 'pay_store_attendance',
  leaves: 'pay_leaves',
  schedules: 'pay_schedules',
  workDays: 'pay_work_days',
  clockCorrections: 'pay_clock_corrections',
} as const;

export const PAY_OP = {
  /** An owner sets someone's monthly salary and commission rate (null: the store's). */
  termsSet: 'pay.terms_set',
  /** An owner turns commission on at a store with a percentage, or off (null). */
  storeCommissionSet: 'pay.store_commission_set',
  /** An owner turns commission on sales on at a store with a percentage, or off (null). */
  storeSalesCommissionSet: 'pay.store_sales_commission_set',
  /** An owner sets a percentage of its own for "Beli + pasang sparepart", of the fee; null clears it. */
  storeInstallCommissionSet: 'pay.store_install_commission_set',
  /** The main owner turns BPJS on for the business with its rates, or off. */
  bpjsSet: 'pay.bpjs_set',
  /** An owner sets which BPJS programmes someone is in, and the wage reported for them. */
  bpjsTermsSet: 'pay.bpjs_terms_set',
  /** The main owner turns PPh 21 on for the business, or off. */
  taxSet: 'pay.tax_set',
  /** An owner sets someone's PTKP status. */
  taxTermsSet: 'pay.tax_terms_set',
  /** An owner enters what someone earned, and had held back, earlier in the year. */
  taxOpeningSet: 'pay.tax_opening_set',
  advanceGranted: 'pay.advance_granted',
  /** An owner changes what comes off someone's pay each month for the kasbon they owe now. */
  kasbonCutSet: 'pay.kasbon_cut_set',
  /** Kasbon back into Kas, off a payout (`salary`), or written off by an owner. */
  advanceSettled: 'pay.advance_settled',
  /** A repayment cancelled: with its payout, or one recorded by mistake. */
  repaymentVoided: 'pay.repayment_voided',
  /** A kasbon cancelled: handed out by mistake, before anything came back off it. */
  advanceVoided: 'pay.advance_voided',
  /** A month's pay: salary + commission − installment, from a drawer or a bank account. */
  salaryPaid: 'pay.salary_paid',
  payoutVoided: 'pay.payout_voided',
  commissionAdjusted: 'pay.commission_adjusted',
  /** A commission correction made by mistake, taken away before a payout counted it. */
  adjustmentVoided: 'pay.adjustment_voided',
  /** An owner sets whose holiday someone's THR goes with, and their first day of work. */
  thrTermsSet: 'pay.thr_terms_set',
  /** THR paid, or a bonus: paid now, or waiting for the next month's pay. */
  extraRecorded: 'pay.extra_recorded',
  /** A THR or bonus given by mistake, cancelled. */
  extraVoided: 'pay.extra_voided',
  /** Someone clocks in or out at the store with a photo of themselves ("Absen"). */
  clocked: 'pay.attendance_clocked',
  /** An owner sets the store's start time and its spot, which clocking is compared to. */
  attendanceSet: 'pay.attendance_set',
  /** Someone with Absensi records a person's leave: its kind, first day and how many days. */
  leaveRecorded: 'pay.leave_recorded',
  /** Leave recorded by mistake, taken away: those days count as missing again where nobody came. */
  leaveVoided: 'pay.leave_voided',
  /** Someone with Absensi sets a person's weekly days off and start times. */
  scheduleSet: 'pay.schedule_set',
  /** Someone with Absensi sets one day of a person apart from their week: off, or a start time. */
  workDaySet: 'pay.work_day_set',
  /** A clock in or out added for someone who forgot it, at the time they came or went. */
  clockCorrected: 'pay.clock_corrected',
  /** A clock added by mistake, taken away. */
  clockCorrectionVoided: 'pay.clock_correction_voided',
} as const;

/**
 * Not two devices: the server flags a clock in or out made far from the store's spot, and one that
 * reached it long after the time its device stamped on it.
 */
export const PAY_CONFLICT_KEY = {
  clockFar: 'pay_attendance.far',
  clockTimeOff: 'pay_attendance.time_off',
  /** Kasbon paid back beyond what was handed out: the store owes it back (advances.ts). */
  kasbonOverpaid: 'pay_repayment.overpaid',
  /**
   * A month's pay that paid more commission than was owed: made on a PC that had not heard of a
   * return, refund or cancel since. It stands; the next payout takes the difference back.
   */
  commissionOverpaid: 'pay_payout.overpaid',
} as const;

export const PAY_APPROVAL_KIND = {
  /** Kasbon above a Manajer's store limit, asked of an owner. */
  advance: 'pay.advance',
  /** Someone's own forgotten clock in or out, asked of whoever keeps Absensi. */
  clockCorrection: 'pay.clockCorrection',
  /** Someone's own cuti, izin, sakit or libur, asked of whoever keeps Absensi. */
  leave: 'pay.leave',
} as const;

export const PAY_PERMISSION = {
  /** Each person's own pay statement. Every role holds it. */
  own: 'pay.own',
  /** Everyone's salaries, commission and payouts at the store. */
  read: 'pay.read',
  /** Kasbon: see the balances, hand one out, take a repayment. */
  advances: 'pay.advances',
  /** "Bayar gaji": pay someone their month. */
  pay: 'pay.pay',
  /** Salaries, commission rates, commission by hand, writing kasbon off. Owners only. */
  manage: 'pay.manage',
  /** BPJS for the whole business: on or off, and its rates. The main owner's. */
  managePayroll: 'pay.manage_payroll',
  /** Clocking in and out ("Absen"), and seeing who is in today. Every role holds it. */
  clock: 'pay.clock',
  /** "Absensi": everyone's clocks, late list and far clocks. Owners and Manajer. */
  attendance: 'pay.attendance',
} as const;

/** How kasbon came back: through a payment account, off a payout, or written off by an owner. */
export const SALARY_REPAYMENT = 'salary' as const;
export const WRITTEN_OFF = 'written_off' as const;

/** The highest commission rate, in percent. A rate has one decimal at most ("7,5"). */
export const MAX_COMMISSION_PERCENT = 100;
/** A rate as an op carries it, which holds no fractions: a whole number, or "7.5". */
export type WrittenPercent = number | string;
export function percentWritten(percent: number | null): WrittenPercent | null {
  return percent === null || Number.isInteger(percent) ? percent : String(percent);
}
/** A rate as the records hold it, in whole tenths of a percent: projections hold no fractions. */
export function tenthsOf(percent: WrittenPercent | null): number | null {
  return percent === null ? null : Math.round(Number(percent) * 10);
}
/** The rate a record holds, in percent. */
export function percentStored(tenths: number | null): number | null {
  return tenths === null ? null : Number(tenths) / 10;
}
/** The largest rupiah amount one pay record may carry. */
export const MAX_PAY_AMOUNT = 10_000_000_000;
export const MAX_PAY_NOTE = 500;

/** A month as payouts name it: `2026-11`. */
export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
