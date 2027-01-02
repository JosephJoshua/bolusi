// "Perangkat" (owner decision 2026-11-25), the phone's page on the PC: the store's phones and PCs with
// when each last synced, and blocking a lost one, of any store the person may see. This PC can be taken to another store: it
// is erased and set up there. A blocked device erases its data the next time it
// reaches the server, so the confirmation names its last sync. Online only; the phone's list model
// decides the rows and their words, and this PC cannot block itself from here.
import { useDoneNote } from '@bolusi/modules/screen-kit';
import { staffAdminFailure, type StaffAdminFailure } from '@bolusi/core';
import type { DeviceControls } from '@bolusi/device/bootstrap/devices';
import {
  blockConsequence,
  devicesFailureMessage,
  type DeviceList,
  type DeviceRow,
  type WaitingRow,
  stillHereMessage,
} from '@bolusi/device/models/devices/model';
import { t } from '@bolusi/i18n';
import { Banner, Button, ConfirmDialog, SettingsPanel, Skeleton, StatePanel } from '@bolusi/ui-web';
import { CircleAlert, Clock, Lock, MonitorSmartphone, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly reason: StaffAdminFailure }
  | { readonly kind: 'ready'; readonly list: DeviceList };

export function DevicesPanel({
  controls,
}: {
  readonly controls: DeviceControls;
}): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [confirming, setConfirming] = useState<DeviceRow | null>(null);
  const [moving, setMoving] = useState(false);
  const [deciding, setDeciding] = useState<{
    readonly row: WaitingRow;
    readonly approve: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    readonly tone: 'info' | 'success' | 'warning' | 'danger';
    readonly text: string;
  } | null>(null);
  const { note: done, say } = useDoneNote();
  const shown = notice ?? (done === null ? null : { tone: 'success' as const, text: done });
  // The list is long and the row acted on may be far down it: what came of it comes into view.
  const top = useRef<HTMLDivElement>(null);
  const said = shown?.text;
  useEffect(() => {
    if (said !== undefined) top.current?.scrollIntoView?.({ block: 'nearest' });
  }, [said]);
  const latest = useRef(controls);
  latest.current = controls;

  const reload = useCallback(async (): Promise<void> => {
    try {
      setLoaded({ kind: 'ready', list: await latest.current.load() });
    } catch (error) {
      setLoaded({ kind: 'error', reason: staffAdminFailure(error) });
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const block = (row: DeviceRow): void => {
    setConfirming(null);
    setBusy(true);
    setNotice(null);
    void latest.current.block(row.id).then(
      async () => {
        await reload();
        setBusy(false);
        say(t('auth.devices.blocked', { name: row.fullName }));
      },
      (error: unknown) => {
        const reason = staffAdminFailure(error);
        setBusy(false);
        setNotice({
          tone: reason === 'offline' ? 'warning' : 'danger',
          text: devicesFailureMessage(reason, 'block'),
        });
      },
    );
  };

  /** Once it left, the PC erases itself and restarts into setup, so nothing is said then. */
  const move = (): void => {
    setMoving(false);
    setBusy(true);
    setNotice({ tone: 'info', text: t('auth.devices.moving') });
    void latest.current.move().then(
      (left) => {
        const message = stillHereMessage(left);
        if (message === null) return;
        setBusy(false);
        setNotice({ tone: 'warning', text: message });
      },
      (error: unknown) => {
        const reason = staffAdminFailure(error);
        setBusy(false);
        setNotice({
          tone: reason === 'offline' ? 'warning' : 'danger',
          text: devicesFailureMessage(reason, 'move'),
        });
      },
    );
  };

  const decide = (row: WaitingRow, approve: boolean): void => {
    setDeciding(null);
    setBusy(true);
    setNotice(null);
    void latest.current.decide(row.id, approve).then(
      async () => {
        await reload();
        setBusy(false);
        say(t(approve ? 'auth.devices.approved' : 'auth.devices.refused', { name: row.name }));
      },
      (error: unknown) => {
        const reason = staffAdminFailure(error);
        setBusy(false);
        setNotice({
          tone: reason === 'offline' ? 'warning' : 'danger',
          text: devicesFailureMessage(reason, 'decide'),
        });
      },
    );
  };

  return (
    <SettingsPanel
      title={t('auth.devices.title')}
      lead={t('auth.devices.lead')}
      testId="desktop.settings.devices"
    >
      {shown === null ? null : (
        <div ref={top}>
          <Banner
            tone={shown.tone}
            message={shown.text}
            onDismiss={() => {
              setNotice(null);
              say(null);
            }}
            dismissLabel={t('core.action.close')}
          />
        </div>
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
          title={devicesFailureMessage(loaded.reason)}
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
          testId="desktop.settings.devices.error"
        />
      ) : (
        <>
          {loaded.list.waiting.length === 0 ? null : (
            <section className="flex flex-col gap-2">
              <h3 className="text-body font-semibold text-text">
                {t('auth.devices.waitingSection')}
              </h3>
              <WaitingRows
                rows={loaded.list.waiting}
                busy={busy}
                onDecide={(row, approve) => {
                  setNotice(null);
                  setDeciding({ row, approve });
                }}
              />
            </section>
          )}
          {loaded.list.waiting.length === 0 && loaded.list.elsewhere.length === 0 ? null : (
            <h3 className="-mb-4 text-body font-semibold text-text">
              {t('auth.devices.activeSection')}
            </h3>
          )}
          <DeviceRows
            rows={loaded.list.active}
            label={t('auth.devices.title')}
            busy={busy}
            onBlock={(row) => {
              setNotice(null);
              setConfirming(row);
            }}
            onMove={() => {
              setNotice(null);
              setMoving(true);
            }}
          />
          {loaded.list.active.every((row) => row.isThis) ? (
            <StatePanel
              icon={MonitorSmartphone}
              title={t('auth.devices.empty')}
              testId="desktop.settings.devices.alone"
            />
          ) : null}
          {loaded.list.elsewhere.map((store) => (
            <section key={store.storeId} className="flex flex-col gap-2">
              <h3 className="text-body font-semibold text-text">{store.storeName}</h3>
              <DeviceRows
                rows={store.rows}
                label={store.storeName}
                busy={busy}
                onBlock={(row) => {
                  setNotice(null);
                  setConfirming(row);
                }}
              />
            </section>
          ))}
          {loaded.list.blocked.length === 0 ? null : (
            <section className="flex flex-col gap-2">
              <h3 className="text-body font-semibold text-text">
                {t('auth.devices.blockedSection')}
              </h3>
              <DeviceRows
                rows={loaded.list.blocked}
                label={t('auth.devices.blockedSection')}
                busy={busy}
                onBlock={undefined}
              />
            </section>
          )}
        </>
      )}
      <ConfirmDialog
        open={confirming !== null}
        title={
          confirming === null ? '' : t('auth.devices.blockTitle', { name: confirming.fullName })
        }
        message={confirming === null ? '' : blockConsequence(confirming)}
        confirmLabel={t('auth.devices.blockConfirm')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (confirming !== null) block(confirming);
        }}
        onCancel={() => setConfirming(null)}
        testId="desktop.settings.devices.confirm"
      />
      <ConfirmDialog
        open={moving}
        title={t('auth.devices.moveTitle')}
        message={t('auth.devices.moveBody')}
        confirmLabel={t('auth.devices.moveConfirm')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={move}
        onCancel={() => setMoving(false)}
        testId="desktop.settings.devices.moveConfirm"
      />
      <ConfirmDialog
        open={deciding !== null}
        title={
          deciding === null
            ? ''
            : t(deciding.approve ? 'auth.devices.approveTitle' : 'auth.devices.refuseTitle', {
                name: deciding.row.name,
                person: deciding.row.userName,
              })
        }
        message={
          deciding === null
            ? ''
            : t(deciding.approve ? 'auth.devices.approveBody' : 'auth.devices.refuseBody', {
                name: deciding.row.name,
                person: deciding.row.userName,
              })
        }
        confirmLabel={t(
          deciding?.approve === true ? 'auth.devices.approve' : 'auth.devices.refuse',
        )}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive={deciding?.approve === false}
        onConfirm={() => {
          if (deciding !== null) decide(deciding.row, deciding.approve);
        }}
        onCancel={() => setDeciding(null)}
        testId="desktop.settings.devices.decide"
      />
    </SettingsPanel>
  );
}

function DeviceRows({
  rows,
  label,
  busy,
  onBlock,
  onMove,
}: {
  readonly rows: readonly DeviceRow[];
  readonly label: string;
  readonly busy: boolean;
  /** Absent for the blocked list: there is nothing more to do with them. */
  readonly onBlock: ((row: DeviceRow) => void) | undefined;
  /** Take this PC to another store. */
  readonly onMove?: (() => void) | undefined;
}): React.JSX.Element {
  return (
    <ul
      className="divide-y divide-border rounded-md border border-border bg-surface"
      aria-label={label}
    >
      {rows.map((row) => {
        const Icon = row.blocked ? Lock : MonitorSmartphone;
        return (
          <li
            key={row.id}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
            data-testid={`desktop.settings.devices.row.${row.id}`}
          >
            <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
              <Icon className="size-5 shrink-0 text-text-muted" aria-hidden />
              <div className="flex min-w-0 flex-col">
                <p className="break-words text-body font-semibold text-text">{row.name}</p>
                <p className="break-words text-small text-text-muted">{row.detail}</p>
              </div>
            </div>
            {row.mayMove && onMove !== undefined ? (
              <div className="ml-auto flex shrink-0 items-center">
                <Button
                  label={t('auth.devices.move')}
                  variant="text"
                  size="sm"
                  disabled={busy}
                  aria-label={t('auth.devices.moveLabel')}
                  onClick={onMove}
                  data-testid="desktop.settings.devices.move"
                />
              </div>
            ) : null}
            {onBlock === undefined || row.isThis ? null : (
              <div className="ml-auto flex shrink-0 items-center">
                <Button
                  label={t('auth.devices.block')}
                  variant="dangerText"
                  size="sm"
                  disabled={busy}
                  aria-label={t('auth.devices.blockLabel', { name: row.fullName })}
                  onClick={() => onBlock(row)}
                  data-testid={`desktop.settings.devices.block.${row.id}`}
                />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Browsers waiting for an owner: approve or refuse each. */
function WaitingRows({
  rows,
  busy,
  onDecide,
}: {
  readonly rows: readonly WaitingRow[];
  readonly busy: boolean;
  readonly onDecide: (row: WaitingRow, approve: boolean) => void;
}): React.JSX.Element {
  return (
    <ul
      className="divide-y divide-border rounded-md border border-border bg-surface"
      aria-label={t('auth.devices.waitingSection')}
    >
      {rows.map((row) => (
        <li
          key={row.id}
          className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
          data-testid={`desktop.settings.devices.request.${row.id}`}
        >
          <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
            <Clock className="size-5 shrink-0 text-warning" aria-hidden />
            <div className="flex min-w-0 flex-col">
              <p className="break-words text-body font-semibold text-text">{row.name}</p>
              <p className="break-words text-small text-text-muted">{row.detail}</p>
            </div>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Button
              label={t('auth.devices.refuse')}
              variant="secondary"
              size="sm"
              disabled={busy}
              aria-label={t('auth.devices.refuseLabel', { name: row.name })}
              onClick={() => onDecide(row, false)}
              data-testid={`desktop.settings.devices.refuse.${row.id}`}
            />
            <Button
              label={t('auth.devices.approve')}
              variant="primary"
              size="sm"
              disabled={busy}
              aria-label={t('auth.devices.approveLabel', { name: row.name })}
              onClick={() => onDecide(row, true)}
              data-testid={`desktop.settings.devices.approve.${row.id}`}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
