// Something the shop itself broke during a repair (product-scope.md, "Something the shop broke"):
// what, and what it costs the shop. It is told to the owner in Perlu dicek and never to the
// customer. The cost is a note, not a booking: the part taken to replace it, or the money paid
// out in Kas, is what the books count. The latest word on a servisan stands.
import { formatDayTime, formatMoney } from '@bolusi/i18n';
import { zMoneyIdr } from '@bolusi/schemas';
import { z } from 'zod';

import { MAX_LINE_AMOUNT, REPAIR_OP } from './constants.js';
import { tn } from './i18n.js';
import type { TicketDetailRow } from './queries.js';

/** Longest description of what broke, in characters. */
export const MAX_SHOP_DAMAGE = 300;

export const zShopDamage = z
  .object({
    what: z.string().trim().min(1).max(MAX_SHOP_DAMAGE),
    /** What it costs the shop, in rupiah; null while nobody knows. */
    cost: zMoneyIdr.min(0).max(MAX_LINE_AMOUNT).nullable(),
  })
  .strict();
export type ShopDamage = z.output<typeof zShopDamage>;

export interface StandingDamage extends ShopDamage {
  /** Who wrote it down, and when. */
  readonly by: string | null;
  readonly at: number;
}

/** What the shop broke, as it stands now; null when nothing is recorded, or it was taken away. */
export function shopDamage(ticket: Pick<TicketDetailRow, 'events'>): StandingDamage | null {
  const event = ticket.events.filter(({ kind }) => kind === REPAIR_OP.shopDamageSet).at(-1);
  if (event === undefined) return null;
  const damage = zShopDamage.safeParse(event.detail['shopDamage']);
  return damage.success ? { ...damage.data, by: event.actorName, at: event.at } : null;
}

export function sameDamage(a: ShopDamage | null, b: ShopDamage | null): boolean {
  return a?.what === b?.what && a?.cost === b?.cost;
}

/** "Biaya untuk toko Rp 150.000", or that it is not known yet. */
export function damageCostText({ cost }: Pick<ShopDamage, 'cost'>): string {
  return cost === null
    ? tn('repair.damage.costUnknown')
    : tn('repair.damage.costIs', { amount: formatMoney(cost) });
}

/** "Fleksibel layar putus · Biaya untuk toko Rp 150.000", in the history. */
export function damageText(damage: ShopDamage): string {
  return `${damage.what} · ${damageCostText(damage)}`;
}

/** "Budi · Hari ini 14.00", under what broke. */
export function damageMeta({ by, at }: Pick<StandingDamage, 'by' | 'at'>): string {
  return [by, formatDayTime(at)].filter((part) => part !== null).join(' · ');
}
