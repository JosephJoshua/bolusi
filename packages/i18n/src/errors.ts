// Derived error/rejection copy (07-i18n §4.2, §4.3).
//
// The key is mechanically derived from the code — there is no hand-written mapping table here,
// and adding one would defeat the coverage gate (§7.3) that keeps the registries and the catalog
// in lockstep. A `DomainError`'s `message` is developer-facing English for logs and is never
// rendered; the `code` is the contract.
import { DECLINED_BY_OWNER_REASON, HELD_FOR_OWNER_REASON } from '@bolusi/schemas';

import type { TranslationKey } from './keys.js';
import { DEFAULT_LOCALE } from './locale.js';
import { warnOnce } from './logger.js';
import { hasKey, t, type TranslationValues } from './t.js';

/** Rendered for any code with no catalog row (§4.2, §6). */
const FALLBACK_ERROR_KEY = 'core.errors.UNEXPECTED' satisfies TranslationKey;

/** Rendered for any op type whose owning module ships no `opType.<verb>` label (§4.4). */
const FALLBACK_OP_TYPE_KEY = 'core.opType.unknown' satisfies TranslationKey;

/**
 * @param prefix derived-key area, `errors` or `rejection`
 * @param code the SCREAMING_SNAKE code, used verbatim as the final segment (§3.1)
 */
function translateCode(prefix: 'errors' | 'rejection', code: string, values?: TranslationValues) {
  const key = `core.${prefix}.${code}`;

  // Probe the source locale: a code absent there is absent everywhere (parity gate, §7.3).
  if (!hasKey(key, DEFAULT_LOCALE)) {
    warnOnce(
      `unknown-code:${key}`,
      `i18n: unknown ${prefix} code '${code}'; rendering UNEXPECTED`,
      {
        code,
        key,
      },
    );
    return t(FALLBACK_ERROR_KEY);
  }
  return t(key as TranslationKey, values);
}

/**
 * Render a `DomainError` code (04-module-contract §5.3) as user-facing copy.
 * An unknown code renders `core.errors.UNEXPECTED` and logs (§4.2).
 */
export function translateErrorCode(code: string, values?: TranslationValues): string {
  return translateCode('errors', code, values);
}

/** A rule refusal's copy key (`<module>.refusal.<reason>`), when this locale ships it. */
function refusalKey(failure: string | null): string | null {
  if (failure === null || !/^[a-z][a-zA-Z0-9]*\.refusal\.[a-z][a-zA-Z0-9]*$/.test(failure))
    return null;
  return hasKey(failure, DEFAULT_LOCALE) ? failure : null;
}

/**
 * Render why a command failed: a rule's own refusal copy when it named one (`RuleRefusal`), else
 * the `DomainError` code's copy. `failure` is either, as `useActionRunner` keeps it.
 */
export function translateFailure(failure: string): string {
  const key = refusalKey(failure);
  return key === null ? translateErrorCode(failure) : t(key as TranslationKey);
}

/**
 * Render a sync rejection code (05-operation-log §8) for the rejected-changes screen.
 * The server's `rejectionReason` is diagnostic detail shown in a collapsed "technical details"
 * section, untranslated — never the primary message (§4.3).
 */
export function translateRejectionCode(code: string, values?: TranslationValues): string {
  return translateCode('rejection', code, values);
}

/**
 * Render a refused op for the sync problems list. For RULE_VIOLATED the server's reason is the
 * rule's refusal key, so the person reads what exactly was wrong; so is a PERMISSION_DENIED the
 * server kept for the owner (`core.refusal.heldForOwner`), so nobody records it a second time, and
 * one the owner then turned down (`core.refusal.declinedByOwner`). Any
 * other code, or a reason this build has no copy for, falls back to the code's copy.
 */
export function translateRejection(code: string, reason: string | null): string {
  const key =
    code === 'RULE_VIOLATED'
      ? refusalKey(reason)
      : code === 'PERMISSION_DENIED' &&
          (reason === HELD_FOR_OWNER_REASON || reason === DECLINED_BY_OWNER_REASON)
        ? refusalKey(reason)
        : null;
  return key === null ? translateRejectionCode(code) : t(key as TranslationKey);
}

/**
 * Render an operation type (05-operation-log §3, e.g. `notes.note_created`) as a human label for the
 * Sync Status rejected-changes list.
 *
 * The key is derived mechanically as `<module>.opType.<camelVerb>` — the module prefix verbatim, the
 * snake-case verb camelCased to satisfy the segment grammar (§3.1) — and resolves against whatever
 * catalog owns that namespace (07-i18n §3.3). An op type with no matching row renders
 * `core.opType.unknown` and logs once (§4.4), mirroring `translateCode`'s unknown-code path.
 *
 * THE LABEL LIVES WHERE ITS NAMESPACE LIVES — there is no op-type-specific rule (D28). A reserved,
 * platform-owned namespace (`auth`, `platform`) carries its rows in this package's own catalogs; a
 * module that ships a catalog (`notes`) carries them there. This docstring previously said the
 * opposite — "MODULE-PROVIDED, not owned here… deliberately no op-type→label table in this package"
 * — and that rule is what produced task 212: `auth` and `platform` declare 11 op types between them
 * and ship no catalog, so the rule did not say where their labels belonged, it said nowhere, and all
 * 11 rendered the fallback on a live screen. Resolving by namespace needs no new mechanism.
 *
 * `apps/mobile/test/op-type-labels.test.ts` enumerates `ALL_MODULES`' declared operations and fails
 * on any type without a row, so this is enforced rather than remembered.
 */
export function translateOpType(type: string, values?: TranslationValues): string {
  const dot = type.indexOf('.');
  if (dot > 0) {
    const module = type.slice(0, dot);
    const verb = type.slice(dot + 1).replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
    const key = `${module}.opType.${verb}`;
    // Probe the source locale: a key absent there is absent everywhere (parity gate, §7.3).
    if (hasKey(key, DEFAULT_LOCALE)) {
      return t(key as TranslationKey, values);
    }
  }
  warnOnce(`unknown-op-type:${type}`, `i18n: unknown op type '${type}'; rendering unknown`, {
    type,
  });
  return t(FALLBACK_OP_TYPE_KEY);
}

/**
 * An error message to show above a retry button: without its last sentence when that sentence only
 * repeats the button ("Terjadi kesalahan. Coba lagi." over "Coba lagi").
 */
export function errorAboveRetry(message: string, retryLabel: string): string {
  const echo = ` ${retryLabel}.`;
  return message.endsWith(echo) && message.length > echo.length
    ? message.slice(0, message.length - echo.length + 1).trimEnd()
    : message;
}

/**
 * Why a screen's data did not load. A code with its own copy says it; anything else names what
 * failed (`loadFailed`, e.g. "Daftar karyawan belum dapat dimuat.") instead of the generic
 * "Terjadi kesalahan.", which says nothing about what broke.
 */
export function translateLoadError(code: string, loadFailed: string): string {
  return code !== 'UNEXPECTED' && hasKey(`core.errors.${code}`, DEFAULT_LOCALE)
    ? translateErrorCode(code)
    : loadFailed;
}
