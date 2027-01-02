// Registering this PC to a store, once: the owner signs in, picks the store and names the PC. The
// same steps and rules as the phone's wizard (the shared enrolment model); only the screens are
// the PC's, and the owner's sign-in token stays in the core.
import type { HeldPhone } from '@bolusi/core';
import { t, translateOpType } from '@bolusi/i18n';
import {
  afterLogin,
  bindingSummary,
  canSubmitConfirm,
  canSubmitCredentials,
  chosenStoreId,
  classifyFailure,
  confirmMissing,
  credentialsError,
  failureKey,
  initialEnrollmentState,
  needsDiscardConfirm,
  type EnrollmentState,
  PASSWORD_MIN,
  type LoginResult,
} from '@bolusi/device/models/enrollment/model';
import { Banner, Button, ChoiceList, ConfirmDialog, SecretField, TextField } from '@bolusi/ui-web';
import { CircleCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { SignOutOutcome } from '../../core/api.js';
import { AuthHeading, AuthLayout } from './AuthLayout.js';
import { browserName } from './browser-name.js';
import { SignOutDialog } from './SignOutDialog.js';

/** The words that differ between registering the counter PC and signing in on the web. */
const PC_WORDS = {
  enrollTitle: 'auth.pc.enrollTitle',
  enrollLead: 'auth.enroll.credentialsTitle',
  deviceNameField: 'auth.pc.deviceNameField',
  deviceNamePlaceholder: 'auth.pc.deviceNamePlaceholder',
  nameDeviceFirst: 'auth.pc.nameDeviceFirst',
} as const;

const WEB_WORDS = {
  enrollTitle: 'auth.web.enrollTitle',
  // Anyone with web access signs in here, not only an owner.
  enrollLead: null,
  deviceNameField: 'auth.web.deviceNameField',
  deviceNamePlaceholder: 'auth.web.deviceNamePlaceholder',
  nameDeviceFirst: 'auth.web.nameDeviceFirst',
} as const satisfies Record<keyof typeof PC_WORDS, string | null>;

export interface EnrolCalls {
  login(request: { loginIdentifier: string; password: string }): Promise<LoginResult>;
  enroll(request: { storeId: string; deviceName: string }): Promise<void>;
  /** Ask an owner for this browser (someone who may not register one, on the web). */
  request(request: { storeId: string; deviceName: string }): Promise<void>;
  /** What this PC holds from an earlier registration; null on a new PC. */
  heldPhone(): Promise<HeldPhone | null>;
  /** Erases this browser, which holds another store's data, to sign in again (the web app). */
  leave(): Promise<SignOutOutcome>;
  finish(): void;
}

export function EnrolScreen({
  revoked,
  web = false,
  calls,
  onCancel,
}: {
  /** The server blocked this PC: say so above the sign-in. */
  readonly revoked: boolean;
  /** The back office in a browser, which is the signing-in person's own: its own words. */
  readonly web?: boolean;
  readonly calls: EnrolCalls;
  /** Present when registering again was asked for from the people list, which it returns to. */
  readonly onCancel?: (() => void) | undefined;
}): React.JSX.Element {
  const [state, setState] = useState<EnrollmentState>(() => ({
    ...initialEnrollmentState(revoked),
    // A browser suggests its own name; a counter PC's name is the owner's to give.
    deviceName: web
      ? browserName(navigator.userAgent, (browser, system) =>
          t('auth.web.browserOn', { browser, system }),
        )
      : '',
  }));
  const words = web ? WEB_WORDS : PC_WORDS;
  const [discarding, setDiscarding] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const patch = (next: Partial<EnrollmentState>): void => setState((s) => ({ ...s, ...next }));

  // A PC enrolled before goes back to its own store, and the owner sees the unsent changes that
  // will be carried over (core auth/carry-over.ts), like the phone.
  // Read once when the wizard opens; the window rebuilds `calls` on every core update.
  const readHeld = useRef(calls.heldPhone);
  useEffect(() => {
    let live = true;
    readHeld
      .current()
      .then((phone) => {
        if (live) setState((s) => ({ ...s, phone: phone ?? null }));
      })
      // Unreadable: the wizard still works, and the core refuses a bind into another store anyway.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const submitCredentials = async (): Promise<void> => {
    if (!canSubmitCredentials(state)) return;
    patch({ busy: true, failure: null });
    try {
      const login = await calls.login({
        loginIdentifier: state.loginIdentifier.trim(),
        password: state.password,
      });
      // The password is not kept once it has done its job.
      setState((s) => ({ ...afterLogin(s, login, { mayRequest: web }), password: '' }));
    } catch (error) {
      patch({ busy: false, failure: classifyFailure(error) });
    }
  };

  const submitConfirm = async (): Promise<void> => {
    const storeId = chosenStoreId(state);
    if (!canSubmitConfirm(state) || storeId === null) return;
    patch({ busy: true, failure: null });
    try {
      const request = { storeId, deviceName: state.deviceName.trim() };
      if (state.requesting) {
        // The window turns to the waiting screen once the core says the browser was asked for.
        await calls.request(request);
        return;
      }
      await calls.enroll(request);
      patch({ busy: false, step: 'done' });
    } catch (error) {
      patch({ busy: false, failure: classifyFailure(error) });
    }
  };

  const back = (): void => {
    if (state.step === 'confirm') {
      setState({ ...initialEnrollmentState(revoked), loginIdentifier: state.loginIdentifier });
      return;
    }
    if (needsDiscardConfirm(state)) setDiscarding(true);
    else onCancel?.();
  };

  const failure =
    state.failure === null ? null : web && state.failure.kind === 'otherStore' ? (
      // The person works at another store now: this browser is theirs to erase and register again.
      <Banner
        tone="danger"
        message={t('auth.web.otherStore')}
        className="mb-4"
        action={
          <Button
            label={t('auth.web.signOut')}
            size="sm"
            onClick={() => setLeaving(true)}
            data-testid="enrol.leave"
          />
        }
      />
    ) : (
      <Banner
        tone="danger"
        message={
          web && state.failure.kind === 'notPermitted'
            ? t('auth.web.notPermitted')
            : t(failureKey(state.failure) as never)
        }
        className="mb-4"
      />
    );
  const leaveDialog = web ? (
    <SignOutDialog
      open={leaving}
      unsent={(state.phone?.unsynced ?? []).reduce(
        (sum, author) => sum + author.count,
        state.phone?.pendingMedia ?? 0,
      )}
      onSignOut={() => calls.leave()}
      onClose={() => setLeaving(false)}
    />
  ) : null;

  if (state.step === 'done') {
    const summary = bindingSummary(state);
    return (
      <AuthLayout testId="enrol.done">
        <div className="flex flex-col items-center text-center">
          <CircleCheck size={48} strokeWidth={1.5} aria-hidden className="mb-4 text-success" />
          <AuthHeading title={t('auth.enroll.success')} align="center" />
          {summary === null ? null : (
            <div className="mb-6 w-full rounded-sm bg-surface-alt px-4 py-3">
              <p className="text-small text-text-muted">{t('auth.enroll.successStore')}</p>
              <p className="break-words text-heading font-semibold text-text">
                {summary.storeName}
              </p>
            </div>
          )}
          <Button
            label={t('auth.enroll.finish')}
            variant="primary"
            size="lg"
            className="w-full"
            onClick={() => calls.finish()}
            data-testid="enrol.finish"
            autoFocus
          />
        </div>
      </AuthLayout>
    );
  }

  if (state.step === 'confirm' && state.login !== null) {
    const summary = bindingSummary(state);
    const missing = confirmMissing(state);
    const stores = state.login.stores;
    return (
      <AuthLayout testId="enrol.confirm">
        <AuthHeading
          title={t(
            state.requesting
              ? 'auth.web.requestTitle'
              : stores.length === 1
                ? 'auth.enroll.nameTitle'
                : 'auth.enroll.storeTitle',
          )}
          lead={
            state.requesting
              ? undefined
              : t('auth.enroll.account', { tenant: state.login.tenantName })
          }
        />
        {failure}
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            void submitConfirm();
          }}
        >
          {stores.length === 1 ? (
            <div className="rounded-sm bg-surface-alt px-4 py-3" data-testid="enrol.store">
              <p className="text-small text-text-muted">{t('auth.enroll.storeLabel')}</p>
              <p className="break-words text-heading font-semibold text-text">{stores[0]!.name}</p>
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {/* The page's own title asks it, unless that says what the request is for. */}
              {state.requesting ? <p className="question">{t('auth.enroll.storeTitle')}</p> : null}
              <ChoiceList
                label={t('auth.enroll.storeTitle')}
                options={stores.map((store) => ({ value: store.id, label: store.name }))}
                value={state.selectedStoreId}
                onChange={(selectedStoreId) => patch({ selectedStoreId, failure: null })}
                testId="enrol.stores"
              />
            </div>
          )}
          <TextField
            label={t(words.deviceNameField)}
            placeholder={t(words.deviceNamePlaceholder)}
            value={state.deviceName}
            maxLength={64}
            onChange={(event) => patch({ deviceName: event.target.value })}
            disabled={state.busy}
            data-testid="enrol.deviceName"
          />
          <UnsyncedChanges state={state} />
          <div className="flex flex-col gap-2">
            {missing === null || state.busy ? null : (
              <p className="text-small text-text-muted" data-testid="enrol.missing">
                {t(missing === 'store' ? 'auth.enroll.pickStoreFirst' : words.nameDeviceFirst)}
              </p>
            )}
            <Button
              type="submit"
              label={
                state.requesting
                  ? t('auth.web.requestSubmit')
                  : summary === null
                    ? t('auth.enroll.bindWithoutStore')
                    : t('auth.enroll.bind', { store: summary.storeName })
              }
              variant="primary"
              size="lg"
              busy={state.busy}
              disabled={!canSubmitConfirm(state)}
              className="w-full"
              data-testid="enrol.bind"
            />
            <Button
              label={t('core.action.back')}
              variant="text"
              onClick={back}
              disabled={state.busy}
              className="self-center"
              data-testid="enrol.back"
            />
          </div>
        </form>
        {leaveDialog}
      </AuthLayout>
    );
  }

  // Why the button waits, once a password is begun.
  const tooShort =
    credentialsError(state) === 'password' &&
    state.password.length > 0 &&
    state.password.length < PASSWORD_MIN;
  return (
    <AuthLayout testId="enrol.credentials">
      <AuthHeading
        title={t(words.enrollTitle)}
        lead={words.enrollLead === null ? undefined : t(words.enrollLead)}
      />
      {state.revoked ? (
        <Banner
          tone="danger"
          message={t(web ? 'auth.web.revoked' : 'auth.revoked.body')}
          className="mb-4"
        />
      ) : null}
      {failure}
      <form
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          void submitCredentials();
        }}
      >
        <div className="flex flex-col gap-4">
          <TextField
            label={t('auth.enroll.identifierField')}
            value={state.loginIdentifier}
            autoComplete="username"
            maxLength={64}
            onChange={(event) => patch({ loginIdentifier: event.target.value })}
            disabled={state.busy}
            data-testid="enrol.identifier"
          />
          <SecretField
            label={t('auth.enroll.passwordField')}
            showLabel={t('auth.pc.showPassword')}
            hideLabel={t('auth.pc.hidePassword')}
            value={state.password}
            maxLength={128}
            onChange={(event) => patch({ password: event.target.value })}
            disabled={state.busy}
            data-testid="enrol.password"
          />
        </div>
        <div className="flex flex-col gap-2">
          {tooShort ? (
            <p className="text-small text-text-muted" data-testid="enrol.hint">
              {t('auth.enroll.passwordTooShort', { min: PASSWORD_MIN })}
            </p>
          ) : null}
          <Button
            type="submit"
            label={t('auth.enroll.submit')}
            variant="primary"
            size="lg"
            busy={state.busy}
            disabled={!canSubmitCredentials(state)}
            className="w-full"
            data-testid="enrol.submit"
          />
          {onCancel === undefined ? null : (
            <Button
              label={t('core.action.back')}
              variant="text"
              onClick={back}
              disabled={state.busy}
              className="self-center"
              data-testid="enrol.cancel"
            />
          )}
        </div>
      </form>
      <ConfirmDialog
        open={discarding}
        closeLabel={t('core.action.close')}
        destructive
        title={t('auth.enroll.discardTitle')}
        message={t('auth.enroll.discardMessage')}
        confirmLabel={t('auth.enroll.discard')}
        cancelLabel={t('auth.enroll.keepEditing')}
        onConfirm={() => {
          setDiscarding(false);
          onCancel?.();
        }}
        onCancel={() => setDiscarding(false)}
      />
      {leaveDialog}
    </AuthLayout>
  );
}

/**
 * A PC enrolled again still holds what never reached the server. The owner sees whose changes they
 * are just above the button that binds the PC: pressing it carries them over, each still credited
 * to whoever made it.
 */
function UnsyncedChanges({ state }: { readonly state: EnrollmentState }): React.JSX.Element | null {
  const authors = state.phone?.unsynced ?? [];
  if (authors.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" data-testid="enrol.unsynced">
      <div>
        <p className="text-small font-semibold text-text">{t('auth.enroll.unsyncedTitle')}</p>
        <p className="text-small text-text-muted">{t('auth.pc.unsyncedBody')}</p>
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-sm border border-border">
        {authors.map((author) => (
          <li
            key={author.userId}
            className="flex items-start justify-between gap-4 px-3 py-2"
            data-testid={`enrol.unsynced.${author.userId}`}
          >
            <div className="min-w-0">
              <p className="break-words text-body text-text">
                {author.name ?? t('auth.enroll.formerStaff')}
              </p>
              <p className="break-words text-small text-text-muted">
                {author.types.map((opType) => translateOpType(opType)).join(', ')}
              </p>
            </div>
            <span className="shrink-0 whitespace-nowrap text-small text-text-muted">
              {t('auth.enroll.unsyncedCount', { count: author.count })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
