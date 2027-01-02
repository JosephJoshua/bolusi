// The screens of the app, one name each for the phone and the PC, so an answer of Tanya AI can say
// where something is and open it (docs/ai.md, "Help with Bolusi").

/** The two apps the screens are drawn in: some stand elsewhere, or are called otherwise. */
export const APPS = ['phone', 'pc'] as const;
export type App = (typeof APPS)[number];

/** The pages of Pengaturan and of Tim's Karyawan. */
export const SETTINGS_SCREENS = [
  /** The person's own PIN, approval PIN and password. */
  'account',
  'staff',
  'staffPins',
  'limits',
  'roles',
  'cancelFees',
  'uncollected',
  'storeHours',
  'messages',
  'whatsAppNumber',
  'skills',
  'slip',
  'intakeOptions',
  'paymentMethods',
  'moneyCategories',
  'moneyRecurring',
  'priceCategories',
  'warranties',
  'pakets',
  'cashRounding',
  'stores',
  'devices',
  'searchWords',
  'aiLimits',
  'idleLock',
  /** Servisan that may have been done without a record, and the counter sign. */
  'missedRepairs',
  /** This phone or PC: its name, printer, language and data status. */
  'device',
] as const;
export type SettingsScreen = (typeof SETTINGS_SCREENS)[number];

export const APP_SCREENS = [
  'start',
  'attention',
  'summary',
  /** Perkiraan uang: the money over the next 30 days. */
  'ahead',
  'reports',
  'sale',
  'quotes',
  'priceCheck',
  'salesHistory',
  'customers',
  'board',
  /** Terima HP: a new servisan. */
  'intake',
  'bookings',
  'repairPrices',
  'kas',
  'stock',
  /** Belanja, on its orders; its other three lists by name after it. */
  'orders',
  'supplierBills',
  'supplierReturns',
  'suppliers',
  'transfers',
  'opname',
  'attendance',
  'schedule',
  'payroll',
  'audit',
  'chat',
  /** Absen: the person's own clock. */
  'clock',
  'ownPay',
  /** Latihan: the store to practise in. */
  'practice',
  ...SETTINGS_SCREENS,
] as const;
export type AppScreen = (typeof APP_SCREENS)[number];
