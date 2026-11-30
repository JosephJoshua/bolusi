// "Batas biaya AI" on the PC (docs/ai.md): what AI cost this month against the owner's monthly
// limits, for the business, each store, each feature and each person, and changing one. Online only;
// the shared model decides the rows and their words, and every save is a server call.
import { useDoneNote } from '@bolusi/modules/screen-kit';
import { MoneyField } from '@bolusi/modules/repair/desktop';
import { staffAdminFailure, type StaffAdminFailure } from '@bolusi/core';
import type { AiLimitControls } from '@bolusi/device/bootstrap/ai-limits';
import {
  aiLimitFieldHint,
  aiLimitsFailure,
  type AiLimitRow,
  type AiLimitsView,
} from '@bolusi/device/models/ai-limits/model';
import { formatMoney, t } from '@bolusi/i18n';
import { Banner, Button, Chip, Dialog, SettingsPanel, Skeleton, StatePanel } from '@bolusi/ui-web';
import clsx from 'clsx';
import { CircleAlert, OctagonX, TriangleAlert, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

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
  const [editing, setEditing] = useState<AiLimitRow | null>(null);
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
  useEffect(() => {
    void reload();
  }, [reload]);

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
              : aiLimitsFailure(loaded.reason)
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
          <p className="text-body font-semibold text-text" data-testid={`${TEST_ID}.month`}>
            {loaded.view.month}
          </p>
          {loaded.view.business === null ? null : (
            <LimitRows
              rows={[loaded.view.business]}
              hint={t('auth.aiLimits.businessHint')}
              onEdit={setEditing}
            />
          )}
          <LimitRows
            // A store owner sees only their stores: under the month, with no title of their own.
            title={loaded.view.business === null ? undefined : t('auth.aiLimits.stores')}
            rows={loaded.view.stores}
            onEdit={setEditing}
          />
          <LimitRows
            title={t('auth.aiLimits.features')}
            rows={loaded.view.features}
            onEdit={setEditing}
          />
          <LimitRows
            title={t('auth.aiLimits.people')}
            rows={loaded.view.people}
            onEdit={setEditing}
          />
        </div>
      )}
      {editing === null ? null : (
        <EditDialog
          key={editing.key}
          target={editing}
          onClose={() => setEditing(null)}
          onSave={async (monthlyRp) => {
            await latest.current.set(editing, monthlyRp);
            setEditing(null);
            await reload();
            say(
              t(monthlyRp === null ? 'auth.aiLimits.removed' : 'auth.aiLimits.saved', {
                title: editing.title,
              }),
            );
          }}
        />
      )}
    </SettingsPanel>
  );
}

function LimitRows({
  title,
  hint,
  rows,
  onEdit,
}: {
  readonly title?: string | undefined;
  readonly hint?: string | undefined;
  readonly rows: readonly AiLimitRow[];
  readonly onEdit: (row: AiLimitRow) => void;
}): React.JSX.Element | null {
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      {title === undefined ? null : <h3 className="text-body font-semibold text-text">{title}</h3>}
      <ul
        className="divide-y divide-border rounded-md border border-border bg-surface"
        aria-label={title ?? rows[0]!.name}
      >
        {rows.map((row) => (
          <li
            key={row.key}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
            data-testid={`${TEST_ID}.row.${row.key}`}
          >
            <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="break-words text-body font-semibold text-text">{row.name}</p>
                {row.levelText === null ? null : (
                  <Chip
                    label={row.levelText}
                    icon={row.level === 'stopped' ? OctagonX : TriangleAlert}
                    tone={row.level === 'stopped' ? 'danger' : 'warning'}
                  />
                )}
              </div>
              <p className="tabular break-words text-small text-text-muted">
                <span className="font-semibold text-text">{row.usedText}</span> {row.ofText}
              </p>
              {row.share === null ? null : <Meter row={row} />}
              {hint === undefined ? null : <p className="text-small text-text-muted">{hint}</p>}
            </div>
            <div className="ml-auto flex shrink-0 items-center">
              <Button
                label={t('auth.aiLimits.edit')}
                variant="secondary"
                size="sm"
                onClick={() => onEdit(row)}
                data-testid={`${TEST_ID}.row.${row.key}.edit`}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** How much of the limit is spent, coloured by how the limit stands. */
function Meter({ row }: { readonly row: AiLimitRow }): React.JSX.Element {
  return (
    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-border" aria-hidden>
      <div
        className={clsx(
          'h-full rounded-full',
          row.level === 'stopped'
            ? 'bg-danger'
            : row.level === 'cheaper'
              ? 'bg-warning'
              : 'bg-primary',
        )}
        style={{ width: `${String(Math.round((row.share ?? 0) * 100))}%` }}
      />
    </div>
  );
}

function EditDialog({
  target,
  onClose,
  onSave,
}: {
  readonly target: AiLimitRow;
  readonly onClose: () => void;
  /** REJECTS with a `StaffAdminError`. */
  readonly onSave: (monthlyRp: number | null) => Promise<void>;
}): React.JSX.Element {
  const [value, setValue] = useState<number | null>(target.limitRp);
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
      title={target.title}
      description={t('auth.aiLimits.usedThisMonth', { spent: formatMoney(target.spentRp) })}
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
        <div className="flex w-full justify-end gap-3">
          <Button label={t('core.action.back')} onClick={onClose} />
          <Button
            label={t('auth.aiLimits.save')}
            variant="primary"
            busy={busy}
            onClick={save}
            data-testid={`${TEST_ID}.edit.save`}
          />
        </div>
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
          hint={aiLimitFieldHint(target)}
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
