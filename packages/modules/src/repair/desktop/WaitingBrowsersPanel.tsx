// Browsers waiting for the owner's approval on the counter PC: above Perlu dicek's table, one row
// per browser as Perangkat lists it. A row opens Perangkat, where it is approved or refused.
import { t } from '@bolusi/i18n';

import { waitingBrowserLine, type WaitingBrowser } from '../waiting-browsers.js';

export function WaitingBrowsersPanel({
  waiting,
  onOpen,
  testId,
}: {
  readonly waiting: readonly WaitingBrowser[];
  readonly onOpen: () => void;
  readonly testId: string;
}): React.JSX.Element | null {
  if (waiting.length === 0) return null;
  const id = `${testId}.browsers`;
  return (
    <section className="flex flex-col gap-2 px-6 pb-4" data-testid={id}>
      <h2 className="flex items-center gap-2 text-body font-semibold text-text">
        {t('auth.devices.attentionSection')}
        <span className="tabular rounded-full bg-surface-alt px-2 text-small font-semibold text-text-muted">
          {waiting.length}
        </span>
      </h2>
      <ul className="divide-y divide-border rounded-md border border-border">
        {waiting.map((browser) => {
          const line = waitingBrowserLine(browser);
          return (
            <li key={browser.id}>
              <button
                type="button"
                onClick={onOpen}
                className="flex w-full flex-col px-4 py-3 text-left hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary"
                data-testid={`${id}.${browser.id}`}
              >
                <span className="text-body font-semibold text-text">{line.what}</span>
                <span className="text-small text-text-muted">{line.meta}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
