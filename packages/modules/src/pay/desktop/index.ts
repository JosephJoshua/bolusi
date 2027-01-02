// The pay module's React DOM pieces for the counter PC app (apps/desktop only).
export { registerPayCatalog, tpay } from '../i18n.js';
export { PayRuntimeProvider, usePayRuntime, type PayRuntime } from '../runtime.js';
export { opensOwnPay, opensPay } from '../access.js';
export { GajiPage, OwnPayDialog, type GajiPageProps } from './GajiPage.js';
export { PAY_PERMISSION } from '../constants.js';
export { AttendancePage, ClockDialog, type AttendancePageProps } from './AttendancePage.js';
export { WeekPage, type WeekPageProps } from './WeekPage.js';
export { ClockAsk } from './ClockAsk.js';
export { ClockReminder } from './ClockReminder.js';
export { noteSignIn } from '../attendance-view.js';
export { opensAttendance, opensClock } from '../access.js';
