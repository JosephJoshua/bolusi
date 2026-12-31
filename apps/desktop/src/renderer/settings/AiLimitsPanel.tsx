// "Batas biaya AI" on the PC (docs/ai.md): what AI cost the business this month against its one
// monthly limit, changing that limit, and where the money went. Online only; the shared model
// decides the rows and their words, and every save is a server call.
import { useDoneNote, useOnChange } from '@bolusi/modules/screen-kit';
import { MoneyField } from '@bolusi/modules/repair/desktop';
import { staffAdminFailure, type StaffAdminFailure } from '@bolusi/core';
import type { AiLimitControls } from '@bolusi/device/bootstrap/ai-limits';
import {
  aiLimitFieldHint,
  aiLimitSaved,
  aiLimitsFailure,
  aiLimitsUnread,
  type AiLimitLevel,
  type AiLimitsView,
  type AiSpendGroup,
} from '@bolusi/device/models/ai-limits/model';
import { t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Card,
  Chip,
  Dialog,
  SettingsPanel,
  Skeleton,
  StatePanel,
} from '@bolusi/ui-web';
import clsx from 'clsx';
import { CircleAlert, OctagonX, TriangleAlert, WifiOff } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly reason: StaffAdminFailure }
  | { readonly kind: 'ready'; readonly view: AiLimitsView };

const TEST_ID = 'desktop.settings.aiLimits';

export function AiLimitsPanel({
  controls,
}: {
  readonly controls: AiLimitControls;
}): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [editing, setEditing] = useState(false);
  const { note: done, say } = useDoneNote();
  const latest = useRef(controls);
  latest.current = controls;

  const reload = useCallback(async (): Promise<void> => {
    try {
      setLoaded({ kind: 'ready', view: await latest.current.load() });
    } catch (error) {
      setLoaded({ kind: 'error', reason: staffAdminFailure(error) });
    }
  }, []);
  useOnChange(() => void reload(), [reload]);

  return (
    <SettingsPanel
      title={t('auth.aiLimits.title')}
      lead={t('auth.aiLimits.intro')}
      testId={TEST_ID}
    >
      {done === null ? null : (
        <Banner
          tone="success"
          message={done}
          onDismiss={() => say(null)}
          dismissLabel={t('core.action.close')}
        />
      )}
      {loaded.kind === 'loading' ? (
        <div className="flex flex-col gap-2" aria-busy>
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-14" />
          ))}
        </div>
      ) : loaded.kind === 'error' ? (
        <StatePanel
          icon={loaded.reason === 'offline' ? WifiOff : CircleAlert}
          tone={loaded.reason === 'offline' ? 'neutral' : 'danger'}
          title={
            loaded.reason === 'offline'
              ? t('auth.aiLimits.offlineTitle')
              : aiLimitsUnread(loaded.reason)
          }
          hint={loaded.reason === 'offline' ? t('auth.aiLimits.offlineHint') : undefined}
          action={
            <Button
              label={t('core.action.retry')}
              variant="secondary"
              onClick={() => {
                setLoaded({ kind: 'loading' });
                void reload();
              }}
            />
          }
          testId={`${TEST_ID}.error`}
        />
      ) : (
        <div className="flex max-w-2xl flex-col gap-6">
          <LimitCard view={loaded.view} onEdit={() => setEditing(true)} />
          {loaded.view.groups.map((group) => (
            <SpendGroup key={group.key} group={group} />
          ))}
        </div>
      )}
      {!editing || loaded.kind !== 'ready' ? null : (
        <EditDialog
          view={loaded.view}
          onClose={() => setEditing(false)}
          onSave={async (monthlyRp) => {
            await latest.current.set(monthlyRp);
            setEditing(false);
            await reload();
            say(aiLimitSaved(monthlyRp));
          }}
        />
      )}
    </SettingsPanel>
  );
}

/** What is spent of the limit, how that stands, and the limit's one change. */
function LimitCard({
  view,
  onEdit,
}: {
  readonly view: AiLimitsView;
  readonly onEdit: () => void;
}): React.JSX.Element {
  return (
    <Card testId={`${TEST_ID}.limit`}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
          <h3 className="text-body font-semibold text-text" data-testid={`${TEST_ID}.month`}>
            {view.month}
          </h3>
          <p className="tabular break-words text-small text-text-muted">
            <span className="text-title font-semibold text-text">{view.usedText}</span>{' '}
            {view.ofText}
          </p>
          {view.levelText === null ? null : (
            <div>
              <Chip
                label={view.levelText}
                icon={view.level === 'stopped' ? OctagonX : TriangleAlert}
                tone={view.level === 'stopped' ? 'danger' : 'warning'}
              />
            </div>
          )}
        </div>
        <Button
          label={t('auth.aiLimits.edit')}
          variant="secondary"
          size="sm"
          onClick={onEdit}
          data-testid={`${TEST_ID}.limit.edit`}
        />
      </div>
      <Meter share={view.share} level={view.level} />
      <p className="pt-2 text-small text-text-muted">{t('auth.aiLimits.hint')}</p>
    </Card>
  );
}

function SpendGroup({ group }: { readonly group: AiSpendGroup }): React.JSX.Element {
  return (
    <section className="flex flex-col gap-2" data-testid={`${TEST_ID}.${group.key}`}>
      <h3 className="text-body font-semibold text-text">{group.title}</h3>
      <ul className="divide-y divide-border rounded-md border border-border bg-surface">
        {group.rows.map((row, index) => (
          <li key={index} className="flex items-baseline gap-4 px-4 py-2 text-body text-text">
            <span className="min-w-0 flex-1 break-words">{row.name}</span>
            <span className="tabular shrink-0">{row.spentText}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** How much of the limit is spent, coloured by how the limit stands. */
function Meter({
  share,
  level,
}: {
  readonly share: number;
  readonly level: AiLimitLevel;
}): React.JSX.Element {
  return (
    <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-border" aria-hidden>
      <div
        className={clsx(
          'h-full rounded-full',
          level === 'stopped' ? 'bg-danger' : level !== 'ok' ? 'bg-warning' : 'bg-primary',
        )}
        style={{ width: `${String(Math.round(share * 100))}%` }}
      />
    </div>
  );
}

function EditDialog({
  view,
  onClose,
  onSave,
}: {
  readonly view: AiLimitsView;
  readonly onClose: () => void;
  /** REJECTS with a `StaffAdminError`. */
  readonly onSave: (monthlyRp: number | null) => Promise<void>;
}): React.JSX.Element {
  const [value, setValue] = useState<number | null>(view.limitRp);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  const save = (): void => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    onSave(value).catch((error: unknown) => {
      setBusy(false);
      setFailure(staffAdminFailure(error));
    });
  };
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={t('auth.aiLimits.title')}
      description={t('auth.aiLimits.usedThisMonth', { spent: view.usedText })}
      closeLabel={t('core.action.close')}
      size="sm"
      banner={
        failure === null ? undefined : (
          <Banner
            tone={failure === 'offline' ? 'warning' : 'danger'}
            message={aiLimitsFailure(failure)}
          />
        )
      }
      footer={
        <>
          <Button label={t('core.action.back')} onClick={onClose} />
          <Button
            label={t('auth.aiLimits.save')}
            variant="primary"
            busy={busy}
            onClick={save}
            data-testid={`${TEST_ID}.edit.save`}
          />
        </>
      }
      testId={`${TEST_ID}.edit`}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <MoneyField
          label={t('auth.aiLimits.field')}
          hint={aiLimitFieldHint()}
          value={value}
          onChange={setValue}
          disabled={busy}
          autoFocus
          data-testid={`${TEST_ID}.edit.amount`}
        />
      </form>
    </Dialog>
  );
}
