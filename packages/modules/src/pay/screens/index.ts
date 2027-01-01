// The pay module's React Native surface: importable only from apps/mobile (screens split).
export { registerPayCatalog, tpay } from '../i18n.js';
export { PaySurface, type PaySurfaceProps } from './PaySurface.js';
export { OwnPay, type OwnPayProps } from './PayScreens.js';
export {
  PayRuntimeProvider,
  usePayRuntime,
  type OwnPayResult,
  type PayRuntime,
  type PayPort,
} from '../runtime.js';
export { opensOwnPay, opensPay, payAbilities } from '../access.js';
export { PAY_PERMISSION } from '../constants.js';
export { describePayApproval, isPayApproval } from '../approval-copy.js';
export {
  AttendanceSurface,
  ClockScreen,
  type AttendanceSurfaceProps,
  type ClockScreenProps,
} from './Attendance.js';
export { WeekSurface, type WeekSurfaceProps } from './Week.js';
export { opensAttendance, opensClock } from '../access.js';
export { useClock } from '../attendance-view.js';
export { ClockAsk } from './ClockAsk.js';
export { ClockReminder } from './ClockReminder.js';
export { noteSignIn } from '../attendance-view.js';
