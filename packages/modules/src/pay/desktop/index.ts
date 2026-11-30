// The pay module's React DOM pieces for the counter PC app (apps/desktop only).
export { registerPayCatalog, tpay } from '../i18n.js';
export { PayRuntimeProvider, usePayRuntime, type PayRuntime } from '../runtime.js';
export { opensOwnPay, opensPay } from '../forms.js';
export { GajiPage, OwnPayDialog, type GajiPageProps } from './GajiPage.js';
export { PAY_PERMISSION } from '../constants.js';
