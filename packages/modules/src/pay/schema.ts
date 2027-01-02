// The dialect-neutral shape the `pay` appliers and queries are typed against, as repair's
// schema.ts: no boolean columns, times are ms epoch integers, money is integer IDR. Column order is
// the DDL order in both migrations and the manifest.
//
// Terms and rates are kept as history, one row per change: commission is worked out at the rate in
// force when it was earned, so a rate changed mid-month does not rewrite what was already earned.

/** One change to an employee's terms at a store. Keyed by the op; the entity is the employee. */
export interface PayTermsTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  /** Integer IDR a month. */
  salary: number;
  /** Their own commission rate in percent, or null for the store's. */
  commissionTenths: number | null;
  setBy: string;
  setAt: number;
}

/** One change to a store's commission. Keyed by the op; the entity is the store. */
export interface PayStoreRatesTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** Percent, or null: commission off at this store. */
  commissionTenths: number | null;
  setBy: string;
  setAt: number;
}

/** Commission on sales at a store (owner decision 2026-12-09): off unless an owner turns it on. */
export interface PayStoreSalesRatesTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** Percent, or null: no commission on sales at this store. */
  commissionTenths: number | null;
  setBy: string;
  setAt: number;
}

/**
 * The technician's percentage of the fee on "Beli + pasang sparepart" at a store (owner decision
 * 2027-01-01).
 */
export interface PayStoreInstallRatesTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** Tenths of a percent, or null: the technician's ordinary percentage counts on the fee. */
  commissionTenths: number | null;
  setBy: string;
  setAt: number;
}

/** One change to the business's BPJS setting. Keyed by the op; the entity is the tenant. */
export interface PayBpjsSettingsTable {
  id: string;
  tenantId: string;
  /** 1 on, 0 off. */
  enabled: number;
  /** `BpjsRates` (bpjs.ts) in canonical JSON. */
  ratesJson: string;
  setBy: string;
  setAt: number;
}

/** One change to someone's BPJS at a store. Keyed by the op; the entity is the employee. */
export interface PayBpjsTermsTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  /** The programmes they are in, a JSON array in `BPJS_PROGRAMMES` order. */
  programmesJson: string;
  /** The wage reported for them, integer IDR; null for their salary. */
  wage: number | null;
  setBy: string;
  setAt: number;
}

/** One change to the business's PPh 21 setting. Keyed by the op; the entity is the tenant. */
export interface PayTaxSettingsTable {
  id: string;
  tenantId: string;
  /** 1 on, 0 off. */
  enabled: number;
  setBy: string;
  setAt: number;
}

/** One change to someone's PTKP status at a store. Keyed by the op; the entity is the employee. */
export interface PayTaxTermsTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  /** `PtkpStatus` (pph21.ts), such as `K/1`. */
  ptkp: string;
  setBy: string;
  setAt: number;
}

/** What someone earned in the first months of a year, before Bolusi counted their PPh 21. */
export interface PayTaxOpeningsTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  /** `2026`. */
  year: string;
  /** How many months it covers, from January; 0 takes it away. */
  months: number;
  gross: number;
  /** Their own JHT and JP held back then. */
  pension: number;
  /** The PPh 21 held back then. */
  held: number;
  setBy: string;
  setAt: number;
}

/** What comes off someone's pay each month for the kasbon they owed when it was set. */
export interface PayKasbonCutsTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  installment: number;
  setBy: string;
  setAt: number;
}

export interface PayAdvancesTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  amount: number;
  /** The payment account it was paid from (`cash`, `account:<id>`). */
  account: string;
  reason: string;
  /** What comes off each month's pay, as agreed when it was given. */
  installment: number;
  createdBy: string;
  createdAt: number;
  voidedBy: string | null;
  voidedAt: number | null;
  voidReason: string | null;
}

export interface PayRepaymentsTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  amount: number;
  /** A payment account (`cash`, `account:<id>`), `salary` (off a payout) or `written_off`. */
  via: string;
  /** The payout it came off, for `salary`. */
  payoutId: string | null;
  note: string | null;
  createdBy: string;
  createdAt: number;
  voidedBy: string | null;
  voidedAt: number | null;
  voidReason: string | null;
}

export interface PayPayoutsTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  /** `2026-11`: one payout per person per month. */
  month: string;
  salary: number;
  /** Commission paid with it; negative when take-backs came off the salary. */
  commission: number;
  /** Kasbon taken off it (its repayment is `repaymentId`). */
  deduction: number;
  repaymentId: string | null;
  /** salary + commission + bonus − deduction − bpjs − pph21: what left the account. */
  paid: number;
  account: string;
  note: string | null;
  createdBy: string;
  createdAt: number;
  voidedBy: string | null;
  voidedAt: number | null;
  voidReason: string | null;
  /** The worker's BPJS share held back from it (0 before BPJS, or with it off). */
  bpjs: number;
  /** The store's BPJS share for the month, owed with the worker's to BPJS. */
  bpjsStore: number;
  /** PPh 21 held back (negative: paid back when the year was held back too much); 0 while off. */
  pph21: number;
  /** The gross PPh 21 was counted on: pay plus the store's Kesehatan, JKK and JKM; 0 while off. */
  taxGross: number;
  /** The worker's own JHT and JP held back, which the year's tax is counted after. */
  taxPension: number;
  /** Bonus paid with it, on top of the salary. */
  bonus: number;
  /** The THR and bonus records it settles (`PayoutExtras`), their ids in a JSON array. */
  extrasJson: string;
}

/** One change to someone's THR terms at a store. Keyed by the op; the entity is the employee. */
export interface PayThrTermsTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  /** `ThrHoliday` (thr.ts). */
  holiday: string;
  /** Their first day of work, `2026-01-05`. */
  startDay: string;
  setBy: string;
  setAt: number;
}

/** One THR or bonus. */
export interface PayExtrasTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  /** `thr` or `bonus`. */
  kind: string;
  amount: number;
  /** The drawer or account it was paid from; null while it waits for a month's pay. */
  account: string | null;
  /** Why: a bonus always says; a THR only when it is not the rule's amount. */
  note: string | null;
  /** A THR's holiday (`ThrHoliday`) and its day; null for a bonus. */
  holiday: string | null;
  holidayDay: string | null;
  /**
   * The PPh 21 held back when it was handed over, its year settled already (negative: paid back);
   * null when a month's pay counts it.
   */
  pph21: number | null;
  createdBy: string;
  createdAt: number;
  voidedBy: string | null;
  voidedAt: number | null;
  voidReason: string | null;
}

export interface PayAdjustmentsTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  /** Signed integer IDR: added (positive) or taken off (negative). */
  amount: number;
  reason: string;
  createdBy: string;
  createdAt: number;
  voidedBy: string | null;
  voidedAt: number | null;
  voidReason: string | null;
}

/** One clock in or out ("Absen"). Keyed by the clock's own id. */
export interface PayAttendanceTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  /** `in` or `out` (attendance.ts). */
  kind: string;
  at: number;
  /** The photo of whoever clocked: a `MediaRef` in canonical JSON. */
  photoJson: string;
  /** Where the device was, from the op's signed envelope; null where it had no fix. */
  latE6: number | null;
  lngE6: number | null;
  accuracyM: number | null;
}

/** One change to a store's start time and spot. Keyed by the op; the entity is the store. */
export interface PayStoreAttendanceTable {
  id: string;
  tenantId: string;
  storeId: string;
  /** Minutes after midnight, store time; null: no start time, nobody is late. */
  startMinutes: number | null;
  /** Minutes after the start time before a clock in counts as late. */
  graceMinutes: number;
  /** The store's spot in millionths of a degree; null: not set, nothing is far. */
  latE6: number | null;
  lngE6: number | null;
  setBy: string;
  setAt: number;
}

/** One leave ("Cuti", "Izin", "Sakit", "Libur") of one person at a store. Keyed by its own id. */
export interface PayLeavesTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  /** `cuti`, `izin`, `sakit` or `libur` (attendance.ts). */
  kind: string;
  /** Its first and last store day, `2026-12-16`: compared as text. */
  fromDay: string;
  toDay: string;
  /** An izin of part of a day, in minutes after midnight; null for whole days. */
  fromMinutes: number | null;
  toMinutes: number | null;
  note: string | null;
  createdBy: string;
  createdAt: number;
  voidedBy: string | null;
  voidedAt: number | null;
}

/** One schedule set for a person; the last one is in force. Keyed by the op that set it. */
export interface PaySchedulesTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  /** Seven days from Monday: "off", minutes after midnight, or null for the store's (schedule.ts). */
  weekJson: string;
  setBy: string;
  setAt: number;
}

/** One store day set for a person apart from their week; the last one is in force. Keyed by its op. */
export interface PayWorkDaysTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  /** The store day, `2026-12-24`. */
  day: string;
  /** "off", minutes after midnight, null for the store's start, or "usual" (schedule.ts). */
  workJson: string;
  setBy: string;
  setAt: number;
}

/** One clock added for someone who forgot it. Keyed by its own id. */
export interface PayClockCorrectionsTable {
  id: string;
  tenantId: string;
  storeId: string;
  userId: string;
  /** `in` or `out`. */
  kind: string;
  /** When they came or went. */
  at: number;
  note: string;
  createdBy: string;
  createdAt: number;
  voidedBy: string | null;
  voidedAt: number | null;
}

export interface PayDatabase {
  payTerms: PayTermsTable;
  payStoreRates: PayStoreRatesTable;
  payStoreSalesRates: PayStoreSalesRatesTable;
  payStoreInstallRates: PayStoreInstallRatesTable;
  payBpjsSettings: PayBpjsSettingsTable;
  payBpjsTerms: PayBpjsTermsTable;
  payTaxSettings: PayTaxSettingsTable;
  payTaxTerms: PayTaxTermsTable;
  payAdvances: PayAdvancesTable;
  payRepayments: PayRepaymentsTable;
  payPayouts: PayPayoutsTable;
  payAdjustments: PayAdjustmentsTable;
  payKasbonCuts: PayKasbonCutsTable;
  payTaxOpenings: PayTaxOpeningsTable;
  payThrTerms: PayThrTermsTable;
  payExtras: PayExtrasTable;
  payAttendance: PayAttendanceTable;
  payStoreAttendance: PayStoreAttendanceTable;
  payLeaves: PayLeavesTable;
  paySchedules: PaySchedulesTable;
  payWorkDays: PayWorkDaysTable;
  payClockCorrections: PayClockCorrectionsTable;
}
