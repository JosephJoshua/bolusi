// DomainError — the typed error every command precondition and runtime-internal state
// machine throws (04-module-contract §5.2–5.3, 03-state-machines §12). The `code` is the
// contract; user-facing copy is resolved from the label catalog key `core.errors.<CODE>`
// (07-i18n) — `message` here is developer-facing diagnostic text only, never rendered.
//
// This is a SEPARATE namespace from the server push-rejection codes (05 §8,
// @bolusi/schemas `RejectionCode`): the two must never be mixed (03-state-machines §12).

/**
 * The closed DomainError code registry (04-module-contract §5.3). Adding a code is a spec
 * change to 04 §5.3 first — encoded once here so both runtimes share one definition
 * (CLAUDE.md §2.8). `NETWORK` is client transport only.
 */
export const DOMAIN_ERROR_CODES = [
  'INVALID_TRANSITION',
  'PERMISSION_DENIED',
  'VALIDATION_FAILED',
  'ENTITY_NOT_FOUND',
  'NOT_AUTHENTICATED',
  'DEVICE_NOT_ENROLLED',
  'USER_DEACTIVATED',
  'PIN_RATE_LIMITED',
  'PIN_LOCKED',
  'LAST_ADMIN_PROTECTED',
  'ROLE_IN_USE',
  'CLOCK_AHEAD',
  'CLOCK_BEHIND',
  'NOT_ON_DEVICE',
  'PIN_REFUSED',
  'HOME_STORE_ONLY',
  'NETWORK',
] as const;

export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];

/**
 * A read whose data is not on this device (least-privilege sync): offline before it came
 * down (`NOT_ON_DEVICE`), or the server did not take the person's PIN (`PIN_REFUSED`). Never "none".
 */
export function isNotHereCode(code: string): boolean {
  return code === 'NOT_ON_DEVICE' || code === 'PIN_REFUSED';
}

/** Membership set — derived FROM the registry above, so it can never disagree with it. */
const DOMAIN_ERROR_CODE_SET: ReadonlySet<string> = new Set(DOMAIN_ERROR_CODES);

/** Is `code` in the closed registry (04 §5.3)? */
export function isDomainErrorCode(code: string): code is DomainErrorCode {
  return DOMAIN_ERROR_CODE_SET.has(code);
}

/** Structured, machine-readable context — e.g. `{ machine, from, event }` for a bad transition. */
export type DomainErrorDetails = Readonly<Record<string, unknown>>;

/**
 * A typed domain error.
 *
 * Constructed `(code, details?, message?)`:
 *  - `code` is the closed-registry code — the sole thing UI copy is keyed on (04 §5.3).
 *  - `details` is structured context surfaced to logs/telemetry (03 §12's `details` column).
 *  - `message` is optional developer text; it defaults to `code` + serialized details so a
 *    stack trace is legible without ever standing in for the localized user string.
 */
export class DomainError extends Error {
  override readonly name = 'DomainError';
  readonly code: DomainErrorCode;
  readonly details?: DomainErrorDetails;

  constructor(code: DomainErrorCode, details?: DomainErrorDetails, message?: string) {
    super(message ?? (details ? `${code} ${JSON.stringify(details)}` : code));
    // The closed set is enforced at RUNTIME as well as in the type (04 §5.3).
    //
    // The type alone stops the honest mistake; it does not stop a code arriving from outside the
    // typechecker — a cast, a JS caller, a value crossing a package boundary. Such a code would
    // sail through here and land in the UI as `t('core.errors.' + code)`, which resolves to
    // `core.errors.UNEXPECTED` (07-i18n §4.2) — i.e. an unregistered code degrades into a
    // plausible-looking generic error rather than a visible defect, and the 07-i18n §7.3
    // error-code coverage gate would never see it, because the gate checks the REGISTRY against
    // the catalog and this code is in neither. Throwing makes it loud at the source.
    if (!isDomainErrorCode(code)) {
      throw new RangeError(
        `${JSON.stringify(String(code))} is not in the DomainError registry (04-module-contract §5.3). Adding a code changes 04 §5.3 first, then this registry, then its core.errors.<CODE> label row.`,
      );
    }
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

/**
 * The one place a caught throwable becomes a closed CATALOG CODE (04 §5.3; 07-i18n §4.2). A
 * `DomainError` contributes its `code`; anything else — a bug, a platform throw, a value crossing a
 * package boundary — degrades to `UNEXPECTED`, the generic label every locale carries. Callers render
 * it as `t('core.errors.' + code)`, so returning a non-registry string here would silently resolve to
 * `core.errors.UNEXPECTED` anyway; keeping the mapping in one place stops four hand-rolled copies from
 * drifting apart (a copy that forgot the `instanceof` would leak a raw `.message` to the UI).
 */
export function errorCodeOrUnexpected(error: unknown): string {
  return error instanceof DomainError ? error.code : 'UNEXPECTED';
}
