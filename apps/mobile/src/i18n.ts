/**
 * The app's i18n bootstrap and the DEVICE locale (07-i18n §1.2).
 *
 * §1.2 is precise about what this is: "Before any user is present (enrollment screen, user switcher,
 * PIN pad), the UI renders in the device locale: the locale of the last active user, persisted in
 * plain local storage. Default `id`. This is unsigned UI state, not business truth — it is NOT an
 * operation and never syncs."
 *
 * Three consequences, all deliberate:
 *
 *  1. PLAIN STORAGE, NOT THE ENCRYPTED DB. The pre-login surfaces render BEFORE the SQLCipher key is
 *     read and the DB is opened (08 §6.3's bootstrap order). A locale living in the encrypted DB
 *     could not be read in time to render the switcher, so the first frame the shop sees every
 *     morning would be in the wrong language. It is also not a secret: which language a shop reads
 *     is not worth a key unwrap.
 *
 *  2. NOT AN OP. It never enters the log and never syncs. The per-USER preference (§1.1) is the one
 *     that does, via `platform.setLocale` — task 25's, not this task's (see settings/model.ts).
 *
 *  3. DEFAULT `id`, ALWAYS. A fresh device, an unreadable value, a value naming a locale we do not
 *     ship — all resolve to Indonesian. There is no device-language sniffing: an Android phone sold
 *     in Indonesia is often configured in English by whoever set it up, which says nothing about the
 *     person who will use it at the counter. Guessing wrong here means a tech-inadept user faces an
 *     English enrollment wizard on the one screen that has to work.
 */

import {
  getI18nInstance,
  DEFAULT_LOCALE,
  initI18n,
  isLocale,
  SELECTABLE_LOCALES,
  setLocale,
  type Locale,
} from '@bolusi/i18n';

import { registerModuleCatalogs } from './bootstrap/module-catalogs.js';
import { consoleDiagnostics } from '@bolusi/device/ports/diagnostics';

/** The storage key for the device locale. */
export const DEVICE_LOCALE_KEY = 'bolusi.device_locale';

/**
 * Plain key-value storage, injected.
 *
 * A port rather than a direct `expo-secure-store` / async-storage import, for the usual reason: this
 * module must be drivable from Node in the test lane. It is also honest about the requirement —
 * §1.2 says "plain local storage", and the port's shape is the whole of what that needs.
 */
export interface LocaleStorePort {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

/**
 * Read the persisted device locale, or the default.
 *
 * FAILS SOFT, ALWAYS. A storage read that throws, returns garbage, or names `zh` (scaffolded but
 * catalogue-less in v0) resolves to `id` rather than propagating. Nothing about a language
 * preference justifies blocking the boot of a device the shop needs to take payments on.
 */
export async function readDeviceLocale(store: LocaleStorePort): Promise<Locale> {
  try {
    const stored = await store.read(DEVICE_LOCALE_KEY);
    if (stored === null || !isLocale(stored)) return DEFAULT_LOCALE;
    // `isLocale` admits `zh`, which has no catalog in v0 (07-i18n §1). Persisted or not, it must
    // never become the active locale — every string would render as a humanized key name, and the
    // user could not read their way back to Settings to undo it.
    if (!isSelectable(stored)) return DEFAULT_LOCALE;
    return stored;
  } catch {
    return DEFAULT_LOCALE;
  }
}

/**
 * Apply the device locale and persist it (§1.2). THE ONLY runtime producer of a locale change —
 * every caller that changes the language goes through here, never `store.write` on its own (task
 * 211: Root called the store directly and skipped the apply entirely, shipping a toggle that
 * persisted a choice it never enacted; this function was correct the whole time and had no caller).
 *
 * APPLY FIRST, PERSIST SECOND, and the order is load-bearing twice over:
 *
 *  1. The apply must land in the caller's own tick. `initAsync: false` (i18n instance.ts) makes
 *     `changeLanguage` synchronous, so calling it before the first `await` puts the new language in
 *     place BEFORE the re-render the caller's `setState` schedules. Awaiting the write first would
 *     push the apply past that render, and since the state settles in the same batch there is no
 *     second render to correct it — the screen would sit in the old language until the next launch.
 *  2. A failed write must not cost the user their language. `fileLocaleStore.write` already swallows
 *     its own errors for this reason (ports/locale-store.ts); ordering makes that true for any store
 *     that throws instead, rather than true only for the one implementation.
 */
export async function writeDeviceLocale(store: LocaleStorePort, locale: Locale): Promise<void> {
  setLocale(locale);
  await store.write(DEVICE_LOCALE_KEY, locale);
}

/** Is `locale` one a v0 user may actually be shown? Delegates to 07-i18n's own list, never a copy. */
function isSelectable(locale: Locale): boolean {
  // `.some`, not `.includes`: SELECTABLE_LOCALES is a const tuple (`readonly ['id','en']`), so
  // `.includes` would narrow its argument to `'id' | 'en'` and reject a `Locale` that could be `zh`.
  return SELECTABLE_LOCALES.some((selectable) => selectable === locale);
}

/**
 * Boot i18n at the device locale (08 §6.3 step order: this runs BEFORE the first pre-login render).
 * Returns the locale actually applied, so the caller can log what the shop will see.
 */
export async function bootstrapI18n(store: LocaleStorePort): Promise<Locale> {
  const locale = await readDeviceLocale(store);
  // Without a logger, missing-key and unknown-code warnings go to a no-op and are never seen on the
  // device. It is the same sink the command runtime uses (ports/diagnostics.ts).
  initI18n({ locale, logger: consoleDiagnostics });
  // Module catalogs (`notes.*`, 07-i18n §3.3) are NOT in the statically-bundled reserved catalogs
  // `initI18n` loads — they must be merged at runtime, AFTER init (each init replaces the instance)
  // and BEFORE the first screen resolves a label. Without this, `notes.*` chrome falls back to the
  // humanized English key ("Title", "New") for Indonesian-first users — the task 122 defect that
  // ~600 green screen tests could not see, because their harness registered the catalog itself.
  registerModuleCatalogs();
  return locale;
}

/** Whether the words are loaded: starting them again under an open screen would replace them. */
export function isI18nReady(): boolean {
  try {
    getI18nInstance();
    return true;
  } catch {
    return false;
  }
}
