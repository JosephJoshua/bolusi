/**
 * "Batas wewenang": how much staff may do at this store before an owner has to approve it. First what
 * one person may spend on store costs in a day, then how far each limited role (a manager) may go,
 * per servisan and per day (product-scope.md, "Fewer approvals and limits"). Reached from Settings.
 *
 * The roles are ONLINE ONLY, like "Karyawan": each save is a server call, and the screen re-reads
 * this phone's directory afterwards, so it never shows an amount the server refused. The store cost
 * limit is a record like any other, saved offline too.
 */
import { managesPaymentMethods } from '@bolusi/modules/money';
import {
  CostLimitRow,
  CostLimitSurface,
  LimitLines,
  MoneyRuntimeProvider,
  type MoneyRuntime,
} from '@bolusi/modules/money/screens';
import { rebaseForm, useDoneNote } from '@bolusi/modules/screen-kit';
import {
  staffAdminFailure,
  type LimitAmounts,
  type StaffActor,
  type StaffAdminFailure,
  type StaffDirectory,
} from '@bolusi/core';
import { amountDigits, formatMoney, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  ConfirmSheet,
  List,
  ListRow,
  RevealWhen,
  TextInput,
  color,
  space,
  type,
  type ListState,
  Text,
} from '@bolusi/ui';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useLatestCallback } from '../../hooks/useLatestCallback.js';
import type { SurfaceNav } from '../../navigation/surface.js';
import { useRouteSurfaceNav } from '../../navigation/useRouteSurfaceNav.js';

import {
  acceptsLimitText,
  draftLimits,
  LIMIT_FIELDS,
  limitHintKey,
  limitMeaning,
  limitProblem,
  limitRoles,
  limitsText,
  sameLimits,
  savableLimits,
  type LimitRole,
  type LimitsText,
} from '@bolusi/device/models/staff/limits';
import { roleName } from '@bolusi/device/models/staff/roles';
import { StaffShell } from './StaffPages.js';

export interface LimitsScreenProps {
  readonly actor: StaffActor;
  /** The store's money, for its cost limit; null on a phone without it. */
  readonly money: MoneyRuntime | null;
  /** Read the roles and their amounts from this phone's directory. */
  readonly load: () => Promise<StaffDirectory>;
  /** Sends both amounts. Resolves once the server has them and this phone's directory was
   *  refreshed; REJECTS with a `StaffAdminError`. */
  readonly onSave: (roleId: string, limits: LimitAmounts) => Promise<void>;
  readonly onClose: () => void;
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly offline: boolean }
  | { readonly kind: 'ready'; readonly roles: readonly LimitRole[] };

export function LimitsScreen({
  actor,
  money,
  load,
  onSave,
  onClose,
  onRegisterSurfaceNav,
}: LimitsScreenProps): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [openId, setOpenId] = useState<string | null>(null);
  const { note: notice, say: setNotice } = useDoneNote();

  const latestLoad = useLatestCallback(load);
  const reload = useCallback(async (): Promise<void> => {
    try {
      setLoaded({ kind: 'ready', roles: limitRoles(await latestLoad(), actor) });
    } catch (error) {
      setLoaded({ kind: 'error', offline: staffAdminFailure(error) === 'offline' });
    }
  }, [latestLoad, actor]);
  useEffect(() => {
    void reload();
  }, [reload]);

  const roles = loaded.kind === 'ready' ? loaded.roles : null;
  const open = roles?.find((role) => role.id === openId) ?? null;
  const [costsOpen, setCostsOpen] = useState(false);

  const [formBack, setFormBack] = useState<(() => void) | null>(null);
  const back = (): void => {
    if (formBack !== null) formBack();
    else onClose();
  };
  const latestBack = useLatestCallback(back);
  useEffect(() => {
    // The cost form registers its own back.
    if (onRegisterSurfaceNav === undefined || costsOpen) return undefined;
    onRegisterSurfaceNav({
      handleBack: () => {
        latestBack();
        return true;
      },
      requestLeave: (proceed) => proceed(),
    });
    return () => onRegisterSurfaceNav(null);
  }, [onRegisterSurfaceNav, latestBack, costsOpen]);

  if (costsOpen && money !== null) {
    return (
      <CostLimitPage
        money={money}
        onClose={() => setCostsOpen(false)}
        onSaved={(said) => {
          setNotice(said);
          setCostsOpen(false);
        }}
        onRegisterSurfaceNav={onRegisterSurfaceNav}
      />
    );
  }

  if (open !== null) {
    const leave = (): void => {
      setFormBack(null);
      setOpenId(null);
    };
    return (
      <LimitsForm
        key={open.id}
        role={open}
        onRegisterBack={setFormBack}
        onLeave={leave}
        onSave={async (limits) => {
          await onSave(open.id, limits);
          await reload();
          setNotice(t('auth.limits.saved', { role: roleName(open) }));
          leave();
        }}
      />
    );
  }

  const setsCosts = money !== null && managesPaymentMethods(money);
  const listState: ListState<LimitRole | 'costs'> =
    loaded.kind === 'loading'
      ? { kind: 'loading' }
      : loaded.kind === 'error'
        ? {
            kind: 'error',
            error: {
              // No connection says so as the screen opens, not as a fault to report.
              ...(loaded.kind === 'error' && loaded.offline
                ? {
                    title: t('auth.limits.offlineTitle'),
                    hint: t('auth.limits.offlineHint'),
                    offline: true,
                  }
                : {
                    title: t('auth.limits.loadFailed'),
                    errorCode: 'UNEXPECTED',
                    detailsLabel: t('core.status.supportDetails'),
                  }),
              retryLabel: t('core.action.retry'),
              onRetry: () => void reload(),
            },
          }
        : loaded.roles.length === 0
          ? {
              kind: 'empty',
              empty: { title: t('auth.limits.empty'), hint: t('auth.limits.emptyBody') },
            }
          : { kind: 'ready', items: setsCosts ? ['costs', ...loaded.roles] : loaded.roles };

  const costsRow = setsCosts ? (
    <MoneyRuntimeProvider runtime={money}>
      <CostLimitRow
        onPress={() => {
          setNotice(null);
          setCostsOpen(true);
        }}
        testID="limits-costs"
      />
    </MoneyRuntimeProvider>
  ) : null;

  return (
    <StaffShell
      title={t('auth.limits.title')}
      onBack={back}
      banner={
        notice === null ? undefined : (
          <Banner
            variant="info"
            message={notice}
            onDismiss={() => setNotice(null)}
            testID="limits-notice"
          />
        )
      }
    >
      <View style={styles.list}>
        {/* Saved offline too, so it stands over whatever the roles below are still waiting on. */}
        {listState.kind === 'ready' ? null : costsRow}
        <List
          state={listState}
          // The one rule behind every amount here; each form says what its own amount does.
          header={
            listState.kind === 'ready' ? (
              <Text style={styles.lead}>{t('auth.limits.intro')}</Text>
            ) : undefined
          }
          keyExtractor={(row) => (row === 'costs' ? row : row.id)}
          renderRow={(row) =>
            row === 'costs' ? (
              costsRow!
            ) : (
              <ListRow
                primaryText={roleName(row)}
                emphasis
                secondaryText={t('auth.limits.about')}
                below={
                  <LimitLines
                    lines={LIMIT_FIELDS.map(({ kind, label }) => ({
                      label: t(label),
                      amount: row.limits[kind],
                    }))}
                  />
                }
                onPress={() => {
                  setNotice(null);
                  setOpenId(row.id);
                }}
                testID={`limits-role-${row.key}`}
              />
            )
          }
          testID="limits-list"
        />
      </View>
    </StaffShell>
  );
}

/** The store cost limit's form, with its own back to the list. */
function CostLimitPage({
  money,
  onClose,
  onSaved,
  onRegisterSurfaceNav,
}: {
  readonly money: MoneyRuntime;
  readonly onClose: () => void;
  readonly onSaved: (notice: string) => void;
  readonly onRegisterSurfaceNav: LimitsScreenProps['onRegisterSurfaceNav'];
}): React.JSX.Element {
  const close = useLatestCallback(onClose);
  const { registerDiscardGuard } = useRouteSurfaceNav(close, onRegisterSurfaceNav);
  return (
    <MoneyRuntimeProvider runtime={money}>
      <CostLimitSurface
        onClose={onClose}
        onSaved={onSaved}
        onRegisterDiscardGuard={registerDiscardGuard}
      />
    </MoneyRuntimeProvider>
  );
}

/** Typed digits as rupiah; an emptied field stays empty rather than snapping back to "Rp 0". */
function moneyText(digits: string): string {
  return digits === '' ? '' : formatMoney(Number(digits));
}

function LimitsForm({
  role,
  onRegisterBack,
  onLeave,
  onSave,
}: {
  readonly role: LimitRole;
  readonly onRegisterBack: (back: (() => void) | null) => void;
  readonly onLeave: () => void;
  readonly onSave: (limits: LimitAmounts) => Promise<void>;
}): React.JSX.Element {
  const [text, setText] = useState<LimitsText>(() => limitsText(role.limits));
  const [attempted, setAttempted] = useState(false);
  // New at each refused save, so the first amount to fix comes into view above Simpan.
  const [refused, setRefused] = useState<object | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  const [discarding, setDiscarding] = useState(false);

  // After a save the role re-reads, with what another owner set too: the form is clean again.
  const [base, setBase] = useState(role.limits);
  if (base !== role.limits) {
    setBase(role.limits);
    setText(rebaseForm(text, limitsText(base), limitsText(role.limits)));
  }

  const draft = draftLimits(text);
  const firstWrong = LIMIT_FIELDS.find(({ kind }) => limitProblem(kind, draft) !== null)?.kind;
  const dirty = !sameLimits(draft, role.limits);

  const leave = useLatestCallback(() => {
    if (busy) return;
    if (discarding) setDiscarding(false);
    else if (dirty) setDiscarding(true);
    else onLeave();
  });
  useEffect(() => {
    onRegisterBack(() => leave);
    return () => onRegisterBack(null);
  }, [onRegisterBack, leave]);

  const save = (): void => {
    setAttempted(true);
    if (!dirty) {
      onLeave();
      return;
    }
    const limits = savableLimits(draft);
    if (limits === null) {
      setRefused({});
      return;
    }
    setBusy(true);
    setFailure(null);
    void onSave(limits).then(
      () => setBusy(false),
      (error: unknown) => {
        setBusy(false);
        setFailure(staffAdminFailure(error));
      },
    );
  };

  return (
    <StaffShell
      scrollable
      title={t('auth.limits.formTitle', { role: roleName(role) })}
      onBack={leave}
      banner={
        failure !== null ? (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={t(`auth.limits.failure.${failure}`)}
            testID="limits-failure"
          />
        ) : undefined
      }
      bottomAction={
        <Button label={t('auth.limits.save')} onPress={save} busy={busy} testID="limits-save" />
      }
      overlay={
        discarding ? (
          <ConfirmSheet
            title={t('auth.staff.discardTitle')}
            message={t('auth.staff.discardMessage')}
            confirmLabel={t('auth.staff.discard')}
            onConfirm={() => {
              setDiscarding(false);
              onLeave();
            }}
            cancelLabel={t('auth.staff.keepEditing')}
            onCancel={() => setDiscarding(false)}
            tone="destructive"
            testID="limits-discard"
          />
        ) : null
      }
    >
      <View style={styles.form} testID={`limits-form-${role.key}`}>
        <Text style={styles.intro}>{t('auth.limits.covers')}</Text>
        <View style={styles.fields}>
          {LIMIT_FIELDS.map((field) => {
            const check = limitHintKey(field.kind, draft[field.kind]);
            const hint = check === null ? limitMeaning(field.kind, draft[field.kind]) : t(check);
            const problem = attempted ? limitProblem(field.kind, draft) : null;
            return (
              <RevealWhen key={field.kind} token={field.kind === firstWrong ? refused : null}>
                <TextInput
                  label={t(field.label)}
                  // Shown as money while typing ("Rp 50.000"), so there is nothing to read back.
                  value={moneyText(text[field.kind])}
                  onChangeText={(next) => {
                    if (busy || !acceptsLimitText(next)) return;
                    setFailure(null);
                    setText((current) => ({ ...current, [field.kind]: amountDigits(next) }));
                  }}
                  keyboardType="number-pad"
                  selectTextOnFocus
                  errorMessage={problem ?? undefined}
                  disabled={busy}
                  testID={`limits-${field.kind}`}
                />
                {hint === null || problem !== null ? null : <Text style={styles.hint}>{hint}</Text>}
              </RevealWhen>
            );
          })}
        </View>
      </View>
    </StaffShell>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, marginHorizontal: -space.lg },
  lead: {
    ...type.bodySm,
    color: color.textMuted,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  form: { paddingTop: space.md, gap: space.lg },
  intro: { ...type.body, color: color.textMuted },
  fields: { gap: space.lg },
  hint: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
});
