// "WhatsApp otomatis" in Settings (product-scope.md): what the server says about the store's number
// and this month's messages, in words, and whether the switch can be turned on. Read live, never
// kept on the device; what is sent and the limit are the store's settings, which are.
import { formatMoney, formatNumber, formatPhone } from '@bolusi/i18n';
import type { AutomaticMessagesRes } from '@bolusi/schemas';

import { LIMIT_WARNING_PERCENT } from './constants.js';
import { tn } from './i18n.js';
import type { StoreMessages } from './queries.js';
import type { ReminderSettings } from './reminders.js';

/** What asking the server came to; `offline` when it cannot be reached now. */
export type AutomaticStatusOutcome =
  | { readonly kind: 'read'; readonly res: AutomaticMessagesRes }
  | { readonly kind: 'offline' | 'denied' | 'unavailable' };

/** The same while it is being asked. */
export type AutomaticStatus = AutomaticStatusOutcome | { readonly kind: 'loading' };

/**
 * Whether the switch is offered: always to turn it off, and to turn it on only once the server says
 * the store has a number, since every message would fail without one.
 */
export function offersSwitch(saved: StoreMessages, status: AutomaticStatus): boolean {
  return saved.sends || (status.kind === 'read' && status.res.phoneNumber !== null);
}

export interface MonthView {
  readonly spentText: string;
  readonly ofText: string;
  readonly countText: string;
  /** How much of the limit is used, 0 to 1. */
  readonly share: number;
  readonly level: 'ok' | 'near' | 'usedUp';
  readonly levelText: string | null;
  readonly numberText: string;
  /** Said when the store's number no longer sends. */
  readonly problem: string | null;
}

/** This month against the saved limit; null while the server has not said. */
export function monthView(saved: StoreMessages, status: AutomaticStatus): MonthView | null {
  if (status.kind !== 'read') return null;
  const { phoneNumber, connected, messages, spent } = status.res;
  const limit = saved.monthlyLimit;
  const level =
    spent + status.res.nextCost > limit
      ? 'usedUp'
      : spent * 100 >= limit * LIMIT_WARNING_PERCENT
        ? 'near'
        : 'ok';
  return {
    spentText: formatMoney(spent),
    ofText: tn('repair.messages.ofLimit', { limit: formatMoney(limit) }),
    countText: tn('repair.messages.count', { count: formatNumber(messages) }),
    share: Math.min(1, spent / limit),
    level,
    levelText: level === 'ok' ? null : tn(`repair.messages.level.${level}`),
    numberText:
      phoneNumber === null ? tn('repair.messages.notConnected') : formatPhone(phoneNumber),
    problem: phoneNumber !== null && connected ? null : tn('repair.messages.problem'),
  };
}

export interface SentRow {
  readonly key: 'price' | 'ready' | 'reminder' | 'hours';
  readonly label: string;
  readonly when: string;
}

/** What is sent and when, with the store's own reminder days. */
export function sentRows(reminders: ReminderSettings): readonly SentRow[] {
  const days = reminders.pickupDays;
  return [
    {
      key: 'price',
      label: tn('repair.messages.price'),
      when: tn('repair.messages.priceWhen'),
    },
    {
      key: 'ready',
      label: tn('repair.messages.ready'),
      when: tn('repair.messages.readyWhen'),
    },
    {
      key: 'reminder',
      label: tn('repair.messages.reminder'),
      when:
        days.length === 0
          ? tn('repair.messages.reminderNone')
          : days.length === 1
            ? tn('repair.messages.reminderWhen', { days: String(days[0]) })
            : tn('repair.messages.reminderWhenMany', {
                days: days.slice(0, -1).join(', '),
                last: String(days.at(-1)),
              }),
    },
    {
      key: 'hours',
      label: tn('repair.messages.hours'),
      when: tn('repair.messages.hoursWhen'),
    },
  ];
}
