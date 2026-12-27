/**
 * Settings (07-i18n §1.1–1.2; api/04-push §3/§5).
 *
 * Three unglamorous jobs, one of which is load-bearing:
 *
 *  1. LANGUAGE. `id` is the default and the source language, not an afterthought (07-i18n §1). `zh`
 *     is scaffolded in the type and fallback chain but has NO catalog and is not selectable in v0 —
 *     so the toggle is driven by `SELECTABLE_LOCALES`, never by `LOCALES`. Rendering `LOCALES` would
 *     offer a language that resolves to nothing but key names, and the person who picked it could
 *     not read their way back to this screen to undo it. That is the entire reason this file reads
 *     one constant and not the other.
 *
 *  2. NOTIFICATION MUTING. Per api/04-push §5, muting is per-CATEGORY and the phone's own:
 *     each category is an Android channel, not a server-side preference. The `sync` category is data-only (§3:
 *     "No" visible notification), so it has no channel and cannot be muted: offering a toggle for it
 *     would be a switch that does nothing, which is worse than no switch.
 *
 *  3. DEVICE INFO. Rendered from the enrollment persist so the shop can read its own device's
 *     identity to an owner over the phone during a revocation.
 */

import type { DevicePlatform, StoreKind } from '@bolusi/schemas';
import { SELECTABLE_LOCALES, type Locale } from '@bolusi/i18n';

/**
 * The locales the toggle offers. `SELECTABLE_LOCALES` is 07-i18n's own answer — this file does not
 * curate its own list, so `zh` joining in V2 is a change in ONE place (CLAUDE.md §2.8).
 */
export const localeOptions: readonly Locale[] = SELECTABLE_LOCALES;

/** The label key for a locale's display name. Endonyms — identical in every locale, deliberately. */
export function localeNameKey(locale: Locale): string {
  return `core.language.${locale}`;
}

/**
 * api/04-push §3's v0 categories that produce a VISIBLE notification, and therefore a channel a
 * user can mute. `sync` is absent by construction: it is a data-only wake with no title and no body.
 */
export const MUTABLE_PUSH_CATEGORIES = [
  'conflict',
  'device',
  'summary',
  'approval',
  'part',
  'price',
  'work',
  'goods',
  'order',
  'booking',
  'reorder',
  'ahead',
  'messages',
  'chat',
  'reminder',
] as const;

export type MutablePushCategory = (typeof MUTABLE_PUSH_CATEGORIES)[number];

/**
 * The label key for a category's channel name: its push template's title (07-i18n §8), or for one
 * that says several things its name in Settings.
 */
export function categoryNameKey(category: MutablePushCategory): string {
  if (category === 'work') return 'core.settings.notifyWork';
  if (category === 'goods') return 'core.settings.notifyGoods';
  return `push.${category}.title`;
}

/** What the device-info block renders, from the enrollment persist (api/02-auth §4.3's response). */
export interface DeviceInfo {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly storeName: string;
  /** A shop, or a Gudang: what the shell offers (a Gudang takes no servisan). */
  readonly storeKind: StoreKind;
  readonly tenantName: string;
  readonly platform: DevicePlatform;
  readonly appVersion: string;
}
