// One page of Settings: its title, one line on what it is for, and the content.
import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Whether the page around the panel already carries its title (Tim › Karyawan), so the panel leaves it out. */
export const SettingsTitleShown = createContext(false);

/** Where the page's header takes the panel's action, as every other page has it; null beside the title. */
export const SettingsActionsPlace = createContext<HTMLElement | null>(null);

export function SettingsPanel({
  title,
  lead,
  actions,
  children,
  testId,
}: {
  readonly title: string;
  readonly lead?: string | undefined;
  /** Beside the title: the page's main action when it is not a form ("Tambah karyawan"). */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const titleShown = useContext(SettingsTitleShown);
  const place = useContext(SettingsActionsPlace);
  const inHeader = place !== null && actions !== undefined;
  return (
    <section className="flex flex-1 flex-col pb-6" data-testid={testId}>
      {inHeader ? createPortal(actions, place) : null}
      {titleShown && lead === undefined && (actions === undefined || inHeader) ? null : (
        <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 pb-6">
          <div className="flex min-w-0 max-w-2xl flex-1 flex-col gap-1">
            {titleShown ? null : (
              <h2 className="break-words text-title font-bold text-text">{title}</h2>
            )}
            {lead === undefined ? null : <p className="text-body text-text-muted">{lead}</p>}
          </div>
          {actions === undefined || inHeader ? null : (
            <div className="flex shrink-0 items-center gap-3">{actions}</div>
          )}
        </header>
      )}
      <div className="flex flex-1 flex-col gap-6">{children}</div>
    </section>
  );
}
