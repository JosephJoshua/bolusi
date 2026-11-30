// The approval PIN prompt's line on what is being approved, the same on the phone and the PC:
// "Untuk mencatat: Servisan diterima · Diskon Rp 50.000". The op names the record; the decision it
// used, by its approval kind's name and the amount its limit was checked for, names the decision.
import type { DecisionAbout } from '@bolusi/core';
import { formatMoney, hasKey, t, translateOpType, type TranslationKey } from '@bolusi/i18n';

/** `repair.discount` → `approvals.kind.repairDiscount`, the name an approval of it goes by. */
function decisionKey(permissionId: string): TranslationKey | null {
  const [module = '', decision = ''] = permissionId.split('.');
  const camel = decision.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
  const key = `approvals.kind.${module}${camel.charAt(0).toUpperCase()}${camel.slice(1)}`;
  return hasKey(key) ? (key as TranslationKey) : null;
}

export function decisionAboutText(about: DecisionAbout | null): string | null {
  if (about === null) return null;
  const action = translateOpType(about.opType);
  const key = about.permissionId === null ? null : decisionKey(about.permissionId);
  if (key === null) return t('auth.approval.ask.about', { action });
  const decision =
    about.amount === null || about.amount <= 0 ? t(key) : `${t(key)} ${formatMoney(about.amount)}`;
  return t('auth.approval.ask.aboutDecision', { action, decision });
}
