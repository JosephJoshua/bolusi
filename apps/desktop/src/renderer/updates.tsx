// A downloaded update, offered in the title bar: it installs by itself when the app closes or the
// counter has been quiet for a while, or now if someone chooses to. Nothing shows while there is
// nothing to install.
import { t } from '@bolusi/i18n';
import { Banner, Button, Menu } from '@bolusi/ui-web';
import { CircleArrowUp, RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';

import type { UpdateCheck, UpdatesBridge, UpdateState } from '../main/bridge.js';

import { BAR_CONTROL } from './TitleBar.js';

export function updatesBridge(): UpdatesBridge | undefined {
  return (window as { bolusi?: { updates?: UpdatesBridge } }).bolusi?.updates;
}

function useUpdateState(updates: UpdatesBridge | undefined): UpdateState {
  const [state, setState] = useState<UpdateState>({ kind: 'none' });
  useEffect(() => {
    if (updates === undefined) return;
    let live = true;
    const off = updates.onChange((next) => {
      if (live) setState(next);
    });
    void updates.state().then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
      off();
    };
  }, [updates]);
  return state;
}

export function UpdateNotice({
  updates = updatesBridge(),
}: {
  readonly updates?: UpdatesBridge | undefined;
}): React.JSX.Element | null {
  const state = useUpdateState(updates);
  if (updates === undefined || state.kind !== 'ready') return null;
  // Installing restarts the app, so it is a choice in a menu, never a click on the notice itself.
  return (
    <Menu
      align="end"
      tooltip={{ label: t('core.update.ready'), side: 'bottom' }}
      header={
        <span className="flex max-w-64 flex-col gap-1">
          <span className="text-body font-semibold text-text">{t('core.update.ready')}</span>
          <span className="text-small font-normal text-text-muted">{t('core.update.later')}</span>
        </span>
      }
      items={[
        {
          key: 'install',
          label: t('core.update.install'),
          icon: RotateCw,
          onSelect: () => void updates.install(),
        },
      ]}
      trigger={
        <button
          type="button"
          aria-label={t('core.update.ready')}
          data-testid="desktop.update"
          className={BAR_CONTROL}
        >
          <CircleArrowUp size={16} aria-hidden className="shrink-0 text-chrome-success" />
          <span className="hidden whitespace-nowrap @min-[56rem]:inline">
            {t('core.update.ready')}
          </span>
        </button>
      }
    />
  );
}

/**
 * Another device runs a newer app, whose data waits here until this one updates: a PC looks for the
 * version at once, not at its next check hours from now.
 */
export function useUpdateWhenNeeded(
  needed: boolean,
  updates: UpdatesBridge | undefined = updatesBridge(),
): void {
  useEffect(() => {
    if (needed) void updates?.check().catch(() => undefined);
  }, [needed, updates]);
}

/** Says so in the sync panel, with the way to update: a PC's own update, or a browser's reload. */
export function UpdateNeeded({
  updates = updatesBridge(),
}: {
  readonly updates?: UpdatesBridge | undefined;
}): React.JSX.Element {
  const state = useUpdateState(updates);
  const [asked, setAsked] = useState<'checking' | UpdateCheck | null>(null);
  if (updates === undefined) {
    return (
      <Banner
        tone="warning"
        message={t('sync.updateNeeded.webBody')}
        action={
          <Button
            label={t('sync.updateNeeded.reload')}
            variant="secondary"
            size="sm"
            icon={RotateCw}
            onClick={() => window.location.reload()}
            data-testid="desktop.sync.reload"
          />
        }
      />
    );
  }
  const check = (): void => {
    setAsked('checking');
    updates.check().then(setAsked, () => setAsked('failed'));
  };
  const ready = state.kind === 'ready';
  const downloading = state.kind === 'downloading';
  return (
    <div className="flex flex-col gap-2">
      <Banner
        tone="warning"
        message={t('sync.updateNeeded.body')}
        action={
          downloading ? undefined : (
            <Button
              label={t(ready ? 'core.update.install' : 'sync.updateNeeded.check')}
              variant="secondary"
              size="sm"
              busy={asked === 'checking'}
              onClick={ready ? () => void updates.install() : check}
              data-testid="desktop.sync.update"
            />
          )
        }
      />
      <p className="text-small text-text-muted empty:hidden" role="status">
        {downloading
          ? t('sync.updateNeeded.downloading')
          : ready || asked === null || asked === 'found'
            ? null
            : t(
                asked === 'checking'
                  ? 'sync.updateNeeded.checking'
                  : asked === 'none'
                    ? 'sync.updateNeeded.nonePc'
                    : 'sync.updateNeeded.failed',
              )}
      </p>
    </div>
  );
}

/** The installed version, for Settings; null outside the desktop app. */
export function useAppVersion(updates: UpdatesBridge | undefined = updatesBridge()): string | null {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    if (updates === undefined) return;
    let live = true;
    void updates.version().then((next) => {
      if (live) setVersion(next);
    });
    return () => {
      live = false;
    };
  }, [updates]);
  return version;
}

/** What counts as someone in the middle of something: any open dialog (camera, phone, print, confirm). */
const OPEN_DIALOG = '[role="dialog"], [role="alertdialog"]';

/**
 * Tells the main process whenever a dialog opens or closes, so a quiet-time update never restarts
 * the app under a phone handoff or a print. Dialogs mount in portals straight under `body`, so
 * watching its children is enough and costs nothing while the counter is idle.
 */
export function useReportBusy(updates: UpdatesBridge | undefined = updatesBridge()): void {
  useEffect(() => {
    if (updates === undefined) return;
    let busy = false;
    const report = (): void => {
      const now = document.querySelector(OPEN_DIALOG) !== null;
      if (now === busy) return;
      busy = now;
      updates.busy(now);
    };
    const observer = new MutationObserver(report);
    observer.observe(document.body, { childList: true });
    report();
    return () => {
      observer.disconnect();
      if (busy) updates.busy(false);
    };
  }, [updates]);
}
