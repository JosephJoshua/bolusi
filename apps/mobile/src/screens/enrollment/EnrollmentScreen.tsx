/**
 * Device Enrollment wizard (design-system §8.5/§3.10). Renders `model.ts`; the reasoning is there.
 *
 * Built like the other guided flows (intake): a `StepHeader` with "1 dari 3" and the step's title,
 * the body, and ONE primary action fixed at the bottom. What is particular to this screen:
 *
 *  - STEP 2 IS A CHOICE, AND THE BUTTON NAMES IT. The stores are a list whose chosen row is checked,
 *    and the primary button reads "Daftarkan ke Toko Utama". Wrong-store enrollment is the error
 *    §8.5 designs against; a button that says the store out loud is the confirmation, so there is
 *    no separate "Ya, lanjutkan" toggle competing with it (first Android QA run found the toggle
 *    plus a "Masuk" button confusing).
 *
 *  - A REFUSAL GOES IN THE FIXED BANNER SLOT, never a toast (§3.7: toasts vanish before slow
 *    readers finish, and this reader is nervous), and it stays visible wherever the form scrolled.
 *
 *  - NO SYNC CHIP. There is no device identity yet, so there is no sync to report on; a permanent
 *    "offline" cloud here only said something false and alarming.
 */
import { t, translateErrorCode, translateOpType, type TranslationKey } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Button,
  ConfirmSheet,
  Icon,
  ListRow,
  SegmentedControl,
  StepHeader,
  TextInput,
  color,
  radius,
  size,
  space,
  type,
  Text,
  Rows,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useBrowserHost } from '../../browser/host.js';
import { SignOutSheet } from '../../browser/SignOutSheet.js';

import {
  PASSWORD_MIN,
  bindingSummary,
  canSubmitConfirm,
  canSubmitCredentials,
  chosenPersonalUserId,
  confirmMissing,
  credentialsError,
  failureKey,
  personalChoices,
  type EnrollmentFailure,
  type EnrollmentState,
} from '@bolusi/device/models/enrollment/model';
// `needsDiscardConfirm` is deliberately NOT used here: whether a back press needs the ConfirmSheet
// is the SHELL's question (hardware back and header back are one action — §8.1), so the root asks the
// model and passes the answer down as `discardPrompt`. Deciding it inside this component would give
// the header's back and Android's back two different opinions about the same press.

export interface EnrollmentScreenProps {
  readonly state: EnrollmentState;
  readonly onChange: (patch: Partial<EnrollmentState>) => void;
  readonly onLogin: () => void;
  readonly onEnroll: () => void;
  readonly onFinish: () => void;
  /** The header arrow; absent where there is nothing behind the step. */
  readonly onBack?: (() => void) | undefined;
  /** Set when a back press hit non-empty input — §8.1's ConfirmSheet before discarding. */
  readonly discardPrompt: boolean;
  readonly onConfirmDiscard: () => void;
  readonly onCancelDiscard: () => void;
}

const NO_BACK = { onBack: undefined };

/** The steps, counted "1 dari 3". Ordered so the index is the step's position. */
const STEPS = ['credentials', 'confirm', 'done'] as const;

export function EnrollmentScreen(props: EnrollmentScreenProps): React.JSX.Element {
  const { state, onBack, discardPrompt, onConfirmDiscard, onCancelDiscard } = props;
  const browser = useBrowserHost();
  const words = useWords();
  const [leaving, setLeaving] = useState(false);
  const stepNumber = STEPS.indexOf(state.step) + 1;

  return (
    <AppShell
      // A tenant with several stores overflows a small viewport (task 206).
      scrollable
      title={t(words.title)}
      {...(onBack === undefined ? NO_BACK : { onBack, backLabel: t('core.action.back') })}
      syncChip={null}
      avatar={<View testID="enroll-no-avatar" />}
      banner={<EnrollBanner state={state} onLeave={() => setLeaving(true)} />}
      bottomAction={<BottomAction {...props} />}
      testID="enrollment-screen"
      // OVERLAY slot, not children: this screen is `scrollable`, and inside a ScrollView the sheet's
      // absolute box spans the scrollable height, dropping its buttons below the viewport on a long
      // form (found by a QA sweep of tasks 205+206 together).
      overlay={
        discardPrompt ? (
          <ConfirmSheet
            title={t('auth.enroll.discardTitle')}
            message={t('auth.enroll.discardMessage')}
            confirmLabel={t('auth.enroll.discard')}
            onConfirm={onConfirmDiscard}
            cancelLabel={t('auth.enroll.keepEditing')}
            onCancel={onCancelDiscard}
            testID="enroll-discard-sheet"
          />
        ) : leaving && browser !== null ? (
          <SignOutSheet
            unsent={(state.phone?.unsynced ?? []).reduce(
              (sum, author) => sum + author.count,
              state.phone?.pendingMedia ?? 0,
            )}
            onSignOut={browser.leave}
            onClose={() => setLeaving(false)}
          />
        ) : null
      }
    >
      {state.step === 'done' ? null : (
        <StepHeader
          step={stepNumber}
          total={STEPS.length}
          progressLabel={t('auth.enroll.progress', { step: stepNumber, total: STEPS.length })}
          title={
            state.step === 'credentials'
              ? t(words.credentials)
              : state.requesting
                ? t('auth.web.requestTitle')
                : (state.login?.stores.length ?? 0) === 1
                  ? t('auth.enroll.nameTitle')
                  : t('auth.enroll.storeTitle')
          }
          testID="enroll-progress"
        />
      )}

      {state.step === 'credentials' ? <CredentialsStep {...props} /> : null}
      {state.step === 'confirm' ? <ConfirmStep {...props} /> : null}
      {state.step === 'done' ? <DoneStep {...props} /> : null}
    </AppShell>
  );
}

/** What the phone app and the web app in a browser say differently. */
const PHONE_WORDS = {
  title: 'auth.enroll.title',
  credentials: 'auth.enroll.credentialsTitle',
  name: 'auth.enroll.deviceNameField',
  namePlaceholder: 'auth.enroll.deviceNamePlaceholder',
  nameFirst: 'auth.enroll.nameDeviceFirst',
  revoked: 'auth.revoked.body',
} as const;
const BROWSER_WORDS = {
  title: 'auth.web.enrollTitle',
  // Anyone with web access signs in here, not only an owner.
  credentials: 'auth.web.credentialsTitle',
  name: 'auth.web.deviceNameField',
  namePlaceholder: 'auth.web.deviceNamePlaceholder',
  nameFirst: 'auth.web.nameDeviceFirst',
  revoked: 'auth.web.revoked',
} as const satisfies Record<keyof typeof PHONE_WORDS, string>;

function useWords(): typeof PHONE_WORDS | typeof BROWSER_WORDS {
  return useBrowserHost() === null ? PHONE_WORDS : BROWSER_WORDS;
}

function CredentialsStep({ state, onChange }: EnrollmentScreenProps): React.JSX.Element {
  return (
    <View style={styles.first} testID="enroll-step-credentials">
      <TextInput
        label={t('auth.enroll.identifierField')}
        value={state.loginIdentifier}
        onChangeText={(loginIdentifier) => onChange({ loginIdentifier })}
        disabled={state.busy}
        autoCorrect={false}
        autoCapitalize="none"
        testID="enroll-identifier"
      />
      <View style={styles.gap}>
        <TextInput
          label={t('auth.enroll.passwordField')}
          value={state.password}
          onChangeText={(password) => onChange({ password })}
          secureTextEntry
          revealLabels={{
            show: t('auth.approval.setup.showPassword'),
            hide: t('auth.approval.setup.hidePassword'),
          }}
          autoCorrect={false}
          autoCapitalize="none"
          disabled={state.busy}
          testID="enroll-password"
        />
      </View>
    </View>
  );
}

function ConfirmStep({ state, onChange }: EnrollmentScreenProps): React.JSX.Element {
  const stores = state.login?.stores ?? [];
  const browser = useBrowserHost();
  const words = useWords();
  return (
    <View testID="enroll-step-confirm">
      {state.login === null ? null : (
        <Text style={styles.lead} testID="enroll-tenant-name">
          {t('auth.enroll.account', { tenant: state.login.tenantName })}
        </Text>
      )}
      {stores.length === 1 && stores[0] !== undefined ? (
        // One store: nothing to choose, so it is stated, not offered as a one-row list. The login
        // already preselected it (App.tsx runLogin), and the button names it again.
        <View style={styles.onlyStore} testID={`enroll-store-${stores[0].id}`}>
          <Text style={styles.onlyStoreLabel}>{t('auth.enroll.storeLabel')}</Text>
          <Text style={styles.onlyStoreName}>{stores[0].name}</Text>
        </View>
      ) : (
        <>
          {/* The step's own title asks it, unless that says what the request is for. */}
          {state.requesting ? (
            <Text style={styles.sectionTitle}>{t('auth.enroll.storeTitle')}</Text>
          ) : null}
          {/* Edge to edge, like every list; the chosen store is checked (never colour alone). */}
          <Rows style={styles.stores} accessibilityRole="radiogroup">
            {stores.map((store) => (
              <ListRow
                key={store.id}
                primaryText={store.name}
                selected={store.id === state.selectedStoreId}
                // Inert while binding: a tap mid-request would rename the button and the done step
                // to a store the phone was not bound to (§8.5's wrong-store error, by another route).
                onPress={state.busy ? undefined : () => onChange({ selectedStoreId: store.id })}
                testID={`enroll-store-${store.id}`}
              />
            ))}
          </Rows>
        </>
      )}
      {/* The name first: the button waits on it, so it stays in view above a long staff list. */}
      <View style={styles.section}>
        <TextInput
          label={t(words.name)}
          placeholder={t(words.namePlaceholder)}
          value={state.deviceName}
          onChangeText={(deviceName) => onChange({ deviceName })}
          disabled={state.busy}
          autoCorrect={false}
          testID="enroll-device-name"
        />
      </View>
      {/* A browser is always its person's own. */}
      {browser === null ? <PhoneOwner state={state} onChange={onChange} /> : null}
      <UnsyncedChanges state={state} />
    </View>
  );
}

/**
 * Whose phone this is (permission-scoped sync). The store's (the default) is shared: everyone at the
 * store signs in, and it holds staff-level data. Someone's own phone holds what they may see, owner
 * costs included, and only they sign in. First the kind (Toko or Pribadi, two equal cells), then for
 * a personal phone whose it is, as a list that grows with the staff (the owner first, as Saya).
 * Hidden when the server offers nobody (an older server).
 */
function PhoneOwner({
  state,
  onChange,
}: Pick<EnrollmentScreenProps, 'state' | 'onChange'>): React.JSX.Element | null {
  const offered = personalChoices(state);
  if (offered.length === 0) return null;
  const chosen = chosenPersonalUserId(state);
  const self = state.login?.user.id;
  const people = [
    ...offered.filter((person) => person.id === self),
    ...offered.filter((person) => person.id !== self),
  ];
  const chosenName = people.find((person) => person.id === chosen)?.name;
  const hint =
    chosen === null
      ? t('auth.enroll.ownerSharedHint')
      : chosen === self
        ? t('auth.enroll.ownerSelfHint')
        : t('auth.enroll.ownerPersonHint', { name: chosenName ?? '' });
  const pick = (personalUserId: string | null): void => {
    if (!state.busy) onChange({ personalUserId });
  };
  return (
    <View style={styles.section} testID="enroll-owner">
      <Text style={styles.fieldLabel}>{t('auth.enroll.ownerField')}</Text>
      <SegmentedControl<'shared' | 'personal'>
        options={[
          { value: 'shared', label: t('auth.enroll.ownerShared') },
          { value: 'personal', label: t('auth.enroll.ownerPersonal') },
        ]}
        value={chosen === null ? 'shared' : 'personal'}
        onChange={(kind) => {
          if (kind === 'shared') pick(null);
          else if (chosen === null) pick(people[0]!.id);
        }}
        testID="enroll-owner-kind"
      />
      <Text style={styles.fieldHint} testID="enroll-owner-hint">
        {hint}
      </Text>
      {chosen === null ? null : (
        <Rows style={styles.owners}>
          {people.map((person) => (
            <ListRow
              key={person.id}
              primaryText={person.id === self ? t('auth.enroll.ownerSelf') : person.name}
              selected={person.id === chosen}
              onPress={() => pick(person.id)}
              testID={`enroll-owner-choice.${person.id}`}
            />
          ))}
        </Rows>
      )}
    </View>
  );
}

/**
 * A phone enrolled again still holds what never reached the server. The owner sees whose changes
 * they are just above the button that binds the phone: pressing it carries them over (core
 * auth/carry-over.ts), each still credited to whoever made it.
 */
function UnsyncedChanges({ state }: { readonly state: EnrollmentState }): React.JSX.Element | null {
  const authors = state.phone?.unsynced ?? [];
  if (authors.length === 0) return null;
  return (
    <View style={styles.section} testID="enroll-unsynced">
      <Text style={styles.sectionTitle}>{t('auth.enroll.unsyncedTitle')}</Text>
      <Text style={styles.sectionText}>{t('auth.enroll.unsyncedBody')}</Text>
      <Rows style={styles.stores}>
        {authors.map((author) => (
          <ListRow
            key={author.userId}
            primaryText={author.name ?? t('auth.enroll.formerStaff')}
            secondaryText={author.types.map((opType) => translateOpType(opType)).join(', ')}
            trailing={
              <Text style={styles.count}>
                {t('auth.enroll.unsyncedCount', { count: author.count })}
              </Text>
            }
            testID={`enroll-unsynced-${author.userId}`}
          />
        ))}
      </Rows>
    </View>
  );
}

function DoneStep({ state }: EnrollmentScreenProps): React.JSX.Element {
  const summary = bindingSummary(state);
  return (
    <View style={styles.done} testID="enroll-step-done">
      <Icon name="success" size={size.iconState} color={color.success} />
      <Text style={styles.doneTitle} testID="enroll-success">
        {t('auth.enroll.success')}
      </Text>
      {summary === null ? null : (
        // The store name gets its own line, so a long one never breaks mid-sentence.
        <>
          <Text style={styles.doneStoreLabel}>{t('auth.enroll.successStore')}</Text>
          <Text style={styles.doneStore} testID="enroll-store-name">
            {summary.storeName}
          </Text>
        </>
      )}
    </View>
  );
}

/**
 * The step's one action, with what it is still waiting for said above it while disabled (the
 * same pattern as the repair flows' `primaryHint`).
 */
function BottomAction({
  state,
  onLogin,
  onEnroll,
  onFinish,
}: EnrollmentScreenProps): React.JSX.Element {
  const words = useWords();
  if (state.step === 'done') {
    return <Button label={t('auth.enroll.finish')} onPress={onFinish} testID="enroll-finish" />;
  }
  if (state.step === 'credentials') {
    const tooShort =
      credentialsError(state) === 'password' &&
      state.password.length > 0 &&
      state.password.length < PASSWORD_MIN;
    return (
      <View>
        {tooShort ? (
          <Text style={styles.hint} testID="enroll-hint">
            {t('auth.enroll.passwordTooShort', { min: PASSWORD_MIN })}
          </Text>
        ) : null}
        <Button
          label={t('auth.enroll.submit')}
          onPress={onLogin}
          disabled={!canSubmitCredentials(state)}
          busy={state.busy}
          testID="enroll-submit"
        />
      </View>
    );
  }
  const summary = bindingSummary(state);
  const missing = confirmMissing(state);
  return (
    <View>
      {missing === null || state.busy ? null : (
        <Text style={styles.hint} testID="enroll-hint">
          {missing === 'store' ? t('auth.enroll.pickStoreFirst') : t(words.nameFirst)}
        </Text>
      )}
      <Button
        label={
          state.requesting
            ? t('auth.web.requestSubmit')
            : summary === null
              ? t('auth.enroll.bindWithoutStore')
              : t('auth.enroll.bind', { store: summary.storeName })
        }
        onPress={onEnroll}
        disabled={!canSubmitConfirm(state)}
        busy={state.busy}
        testID="enroll-bind"
      />
    </View>
  );
}

/** The revoked notice (§8.5: told WHY, in danger, before retrying) outranks a failed attempt. */
function EnrollBanner({
  state,
  onLeave,
}: {
  readonly state: EnrollmentState;
  /** Sign this browser out, when it holds another store's data. */
  readonly onLeave: () => void;
}): React.JSX.Element | null {
  const browser = useBrowserHost();
  const words = useWords();
  if (state.revoked && state.failure === null) {
    return <Banner variant="danger" message={t(words.revoked)} testID="enroll-revoked-banner" />;
  }
  if (state.failure === null) return null;
  if (browser !== null && state.failure.kind === 'otherStore') {
    // The person works at another store now: this browser is theirs to erase and register again.
    return (
      <Banner
        variant="danger"
        message={t('auth.web.otherStore')}
        // Under the words, which keep the banner's whole width.
        footer={
          <Button
            label={t('auth.web.signOut')}
            variant="secondary"
            size="compact"
            onPress={onLeave}
            testID="enroll-failure-otherStore.action"
          />
        }
        testID="enroll-failure-otherStore"
      />
    );
  }
  return (
    <Banner
      variant="danger"
      message={
        browser !== null && state.failure.kind === 'notPermitted'
          ? t('auth.web.notPermitted')
          : failureMessage(state.failure)
      }
      testID={`enroll-failure-${state.failure.kind}`}
    />
  );
}

/**
 * What went wrong, said as the one thing the person can do about it. The keys come from the model's
 * buckets (`failureKey`); `rejection-keys.test.ts` proves each exists in every catalog, which is
 * what makes the cast safe. An unexpected code goes through the error-code translator's fallback.
 */
function failureMessage(failure: EnrollmentFailure): string {
  return failure.kind === 'unexpected'
    ? translateErrorCode(failure.code)
    : t(failureKey(failure) as TranslationKey);
}

const styles = StyleSheet.create({
  lead: { ...type.bodySm, color: color.textMuted, marginTop: space.sm, marginBottom: space.xl },
  gap: { marginTop: space.md },
  // Clear of the step's title.
  first: { marginTop: space.lg },
  stores: {
    marginHorizontal: -space.lg,
  },
  owners: { marginHorizontal: -space.lg, marginTop: space.sm },
  section: { marginTop: space.xl },
  sectionTitle: { ...type.bodyBold, color: color.text },
  sectionText: {
    ...type.bodySm,
    color: color.textMuted,
    marginTop: space.xs,
    marginBottom: space.md,
  },
  count: { ...type.bodySm, fontWeight: '600', color: color.text },
  fieldLabel: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  fieldHint: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
  onlyStore: {
    backgroundColor: color.surfaceAlt,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  onlyStoreLabel: { ...type.caption, color: color.textMuted },
  onlyStoreName: { ...type.bodyBold, color: color.text },
  hint: { ...type.bodySm, color: color.textMuted, marginBottom: space.sm, textAlign: 'center' },
  done: { alignItems: 'center', paddingTop: space['3xl'], paddingHorizontal: space.lg },
  doneTitle: { ...type.title, color: color.text, marginTop: space.lg, textAlign: 'center' },
  doneStoreLabel: {
    ...type.bodySm,
    color: color.textMuted,
    marginTop: space.sm,
    textAlign: 'center',
  },
  doneStore: { ...type.bodyBold, color: color.text, textAlign: 'center' },
});
