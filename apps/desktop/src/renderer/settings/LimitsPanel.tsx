// "Batas wewenang" on the PC: how much staff may do at this store before an owner has to approve it.
// First what one person may spend on store costs in a day, then how far each limited role (a manager)
// may go, per servisan and per day (product-scope.md, "Fewer approvals and limits"). The phone's
// limits model decides which roles are offered; saving a role is a server call, so it needs the
// internet and the page shows only what the server took. The store cost limit saves offline too.
import { rebaseForm, useDoneNote, useOnChange } from '@bolusi/modules/screen-kit';
import { staffAdminFailure } from '@bolusi/core';
import type { StaffControls } from '@bolusi/device/bootstrap/staff';
import {
  LIMIT_FIELDS,
  limitHintKey,
  limitMeaning,
  limitProblem,
  limitRoles,
  sameLimits,
  savableLimits,
  type LimitRole,
  type LimitsDraft,
} from '@bolusi/device/models/staff/limits';
import { roleName } from '@bolusi/device/models/staff/roles';
import { t } from '@bolusi/i18n';
import {
  CostLimitCard,
  managesPaymentMethods,
  tm,
  useCostLimit,
  useCostLimitForm,
  useMoneyRuntime,
} from '@bolusi/modules/money/desktop';
import { FormFooter, MoneyField, SaveBar } from '@bolusi/modules/repair/desktop';
import { Banner, Button, Card, SettingsPanel, Skeleton, StatePanel } from '@bolusi/ui-web';
import { CircleAlert, Users, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly offline: boolean }
  | { readonly kind: 'ready'; readonly roles: readonly LimitRole[] };

/** What is typed per role. */
type Draft = Readonly<Record<string, LimitsDraft>>;

function draftOf(roles: readonly LimitRole[]): Draft {
  return Object.fromEntries(roles.map((role) => [role.id, role.limits]));
}

export function LimitsPanel({
  controls,
  actorUserId,
  onDirtyChange,
}: {
  readonly controls: StaffControls;
  readonly actorUserId: string;
  readonly onDirtyChange: (dirty: boolean) => void;
}): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [draft, setDraft] = useState<Draft>({});
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const { note: notice, say: setNotice } = useDoneNote();
  const [failure, setFailure] = useState<string | null>(null);
  const latest = useRef(controls);
  latest.current = controls;

  const fields = useRef<HTMLDivElement>(null);

  /** The amounts the draft started from. */
  const base = useRef<Draft>({});

  /** Re-read the saved amounts: the form starts over from them, or keeps what was typed on them. */
  const reload = useCallback(
    async (keepTyped = false): Promise<void> => {
      try {
        const directory = await latest.current.load();
        const roles = limitRoles(directory, {
          userId: actorUserId,
          tenantAdmin: latest.current.tenantAdmin,
        });
        setLoaded({ kind: 'ready', roles });
        const before = base.current;
        const saved = draftOf(roles);
        base.current = saved;
        setDraft((typed) =>
          keepTyped
            ? Object.fromEntries(
                Object.entries(saved).map(([id, amounts]) => [
                  id,
                  rebaseForm(typed[id] ?? amounts, before[id] ?? amounts, amounts),
                ]),
              )
            : saved,
        );
      } catch (error: unknown) {
        setLoaded({ kind: 'error', offline: staffAdminFailure(error) === 'offline' });
      }
    },
    [actorUserId],
  );
  useOnChange(() => void reload(), [reload]);

  const setsCosts = managesPaymentMethods(useMoneyRuntime());
  const costs = useCostLimitForm(useCostLimit());

  const roles = loaded.kind === 'ready' ? loaded.roles : [];
  const changed = roles.filter((role) => !sameLimits(draft[role.id] ?? role.limits, role.limits));
  const dirty = changed.length > 0 || costs.dirty;
  const report = useRef(onDirtyChange);
  report.current = onDirtyChange;
  useEffect(() => {
    report.current(dirty);
  }, [dirty]);
  useEffect(() => () => report.current(false), []);

  const save = (): void => {
    if (!dirty || busy) return;
    const pending = changed.map((role) => ({ role, limits: savableLimits(draft[role.id]!) }));
    if (pending.some((entry) => entry.limits === null)) {
      setAttempted(true);
      // The first field to fix may be out of sight, so the cursor goes there.
      requestAnimationFrame(() => {
        const field = fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        field?.focus();
        // Clear of the bar with Simpan, which stands over the page's foot.
        field?.scrollIntoView({ block: 'center' });
      });
      return;
    }
    setBusy(true);
    setFailure(null);
    void (async () => {
      const costsChanged = costs.dirty;
      if (!(await costs.save())) {
        setBusy(false);
        return;
      }
      if (pending.length === 0) {
        setBusy(false);
        setNotice(tm('money.costLimit.saved'));
        return;
      }
      try {
        // One role at a time: each is its own server change, and a refusal stops the rest.
        for (const { role, limits } of pending) {
          await latest.current.onSetLimits(role.id, limits!);
        }
        await reload();
        setAttempted(false);
        setNotice(
          pending.length === 1 && !costsChanged
            ? t('auth.limits.saved', { role: roleName(pending[0]!.role) })
            : t('auth.staff.saved'),
        );
      } catch (error: unknown) {
        // Roles saved before the refusal read as saved; what was typed stays for a retry.
        await reload(true);
        const reason = staffAdminFailure(error);
        setFailure(
          reason === 'offline'
            ? t('auth.pc.settings.staffOffline')
            : t(`auth.limits.failure.${reason}`),
        );
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <SettingsPanel title={t('auth.limits.title')} testId="desktop.settings.limits">
      {failure === null ? null : <Banner tone="danger" message={failure} />}
      <div ref={fields} className="flex flex-1 flex-col gap-4">
        {setsCosts ? <CostLimitCard form={costs} testId="desktop.settings.limits.costs" /> : null}
        {loaded.kind === 'loading' ? (
          <Skeleton className="h-32" />
        ) : loaded.kind === 'error' ? (
          <StatePanel
            // No connection says so as the page opens, not as a fault.
            {...(loaded.offline
              ? {
                  icon: WifiOff,
                  tone: 'neutral' as const,
                  title: t('auth.limits.offlineTitle'),
                  hint: t('auth.pc.settings.staffOffline'),
                }
              : { icon: CircleAlert, tone: 'danger' as const, title: t('auth.limits.loadFailed') })}
            action={
              <Button
                label={t('core.action.retry')}
                variant="secondary"
                onClick={() => void reload()}
              />
            }
          />
        ) : roles.length === 0 ? (
          <StatePanel
            icon={Users}
            title={t('auth.limits.empty')}
            hint={t('auth.limits.emptyBody')}
            testId="desktop.settings.limits.empty"
          />
        ) : (
          roles.map((role) => (
            <Card key={role.id} testId={`desktop.settings.limits.${role.key}`}>
              <h3 className="text-body font-semibold text-text">{roleName(role)}</h3>
              <p className="pb-3 text-small text-text-muted">{t('auth.limits.covers')}</p>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(320px,100%),1fr))] gap-4">
                {LIMIT_FIELDS.map((field) => {
                  const { kind, label } = field;
                  const typed = draft[role.id] ?? role.limits;
                  const value = typed[kind];
                  const check = limitHintKey(kind, value);
                  const hint = check === null ? limitMeaning(kind, value) : t(check);
                  const problem = attempted ? limitProblem(kind, typed) : null;
                  return (
                    <MoneyField
                      key={kind}
                      label={t(label)}
                      hint={hint ?? undefined}
                      value={value}
                      onChange={(next) => {
                        setNotice(null);
                        setFailure(null);
                        setDraft((current) => ({
                          ...current,
                          [role.id]: { ...(current[role.id] ?? role.limits), [kind]: next },
                        }));
                      }}
                      error={problem ?? undefined}
                      disabled={busy}
                      data-testid={`desktop.settings.limits.${role.key}.${kind}`}
                    />
                  );
                })}
              </div>
            </Card>
          ))
        )}
        <FormFooter>
          <SaveBar
            dirty={dirty}
            busy={busy}
            saved={notice}
            onSave={save}
            onDiscard={() => {
              setAttempted(false);
              setFailure(null);
              setDraft(draftOf(roles));
              costs.discard();
            }}
            saveLabel={t('auth.limits.save')}
            testId="desktop.settings.limits"
          />
        </FormFooter>
      </div>
    </SettingsPanel>
  );
}
