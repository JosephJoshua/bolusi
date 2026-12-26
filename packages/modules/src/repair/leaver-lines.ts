// What someone who stops working at a store still holds there, in the confirm's words.
import { formatMoney } from '@bolusi/i18n';

import { tn } from './i18n.js';

/** What someone still holds in a store; 0 also where the reader may not see it. */
export interface LeaverHolds {
  readonly servisan: number;
  readonly kasbon: number;
  /** Cash they took out of a drawer for the owner that no owner says they got. */
  readonly handedCash: number;
}

/** `holds` as the confirm says it, a line each; none for nothing. */
export function leaverLines({ servisan, kasbon, handedCash }: LeaverHolds): readonly string[] {
  return [
    ...(servisan === 0 ? [] : [tn('repair.leaver.servisan', { count: servisan })]),
    ...(kasbon <= 0 ? [] : [tn('repair.leaver.kasbon', { amount: formatMoney(kasbon) })]),
    ...(handedCash <= 0
      ? []
      : [tn('repair.leaver.handedCash', { amount: formatMoney(handedCash) })]),
  ];
}
