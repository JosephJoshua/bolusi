// What leaving a half-filled payment, Titip jual visit or other small form asks: a sentence that fits
// any of them, where an order, a bill or a return names itself.
import { t } from '@bolusi/i18n';

export function entryDiscardCopy(): {
  readonly title: string;
  readonly message: string;
  readonly confirm: string;
  readonly keep: string;
} {
  return {
    title: t('core.discard.title'),
    message: t('core.discard.message'),
    confirm: t('core.discard.confirm'),
    keep: t('core.discard.keep'),
  };
}
