// What a count field says when it changed a typed number to the most or least allowed, the same on
// the phone's stepper (@bolusi/ui) and the PC's (inventory/desktop/fields.tsx).
import { formatNumber, t } from '@bolusi/i18n';

export function limitText(limit: number, kind: 'most' | 'least'): string {
  return t(kind === 'most' ? 'core.count.most' : 'core.count.least', {
    count: formatNumber(limit),
  });
}
