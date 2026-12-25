// What leaving a half-filled bill, delivery, payment or other form asks: a sentence that fits any of
// them. Only a new order and a new return name themselves.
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
