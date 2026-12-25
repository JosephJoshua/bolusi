// The approval PIN prompt's line on what is being approved, the same on the phone and the PC:
// "Menyetujui: Diskon Rp 50.000": the decision by its approval kind's name and the amount its limit
// was checked for. Without a kind, the op being recorded ("Untuk menyetujui: Servisan dibatalkan").
import type { DecisionAbout } from '@bolusi/core';
import { formatMoney, hasKey, t, translateOpType, type TranslationKey } from '@bolusi/i18n';
import { MONEY_OP } from '@bolusi/modules/money';

/** `repair.discount` → `approvals.kind.repairDiscount`, the name an approval of it goes by. */
function decisionKey(permissionId: string): TranslationKey | null {
  const [module = '', decision = ''] = permissionId.split('.');
  const camel = decision.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
  const key = `approvals.kind.${module}${camel.charAt(0).toUpperCase()}${camel.slice(1)}`;
  return hasKey(key) ? (key as TranslationKey) : null;
}

/** Ops checked against the refund limit though no money goes back; they go by their own name. */
const OWN_NAME: ReadonlySet<string> = new Set([MONEY_OP.chargeReduced]);

function moduleOf(id: string): string {
  return id.split('.')[0] ?? '';
}

export function decisionAboutText(about: DecisionAbout | null): string | null {
  if (about === null) return null;
  const action = translateOpType(about.opType);
  const key = about.permissionId === null ? null : decisionKey(about.permissionId);
  if (key === null) return t('auth.approval.ask.about', { action });
  // A decision another module's permission covers (a sale's return checked against the refund
  // limit) goes by its own op: "Barang diretur", not "Kembalikan uang".
  const sameModule = moduleOf(about.permissionId ?? '') === moduleOf(about.opType);
  const name = sameModule && !OWN_NAME.has(about.opType) ? t(key) : action;
  const decision =
    about.amount === null || about.amount <= 0 ? name : `${name} ${formatMoney(about.amount)}`;
  return t('auth.approval.ask.aboutDecision', { decision });
}
