// What the store still lacks on the PC (store-setup.tsx), each row opening the place that fills it.
import { tn } from '../i18n.js';
import { STORE_SETUP_KEY, setupTitle, type StoreSetupStep } from '../store-setup.js';

export function StoreSetupList<Step extends StoreSetupStep>({
  steps,
  limitRoles,
  onOpen,
  columns = 1,
  testId,
}: {
  readonly steps: readonly Step[];
  /** The jabatan, by key, the limits step is about. */
  readonly limitRoles?: readonly string[] | undefined;
  readonly onOpen: (step: Step) => void;
  /** Two where the page is wide, so the whole list shows on a short window. */
  readonly columns?: 1 | 2;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <ul
      className={`grid gap-px overflow-hidden rounded-md border border-border bg-border ${columns === 2 ? 'sm:grid-cols-2' : ''}`}
    >
      {steps.map((step) => (
        <li key={step} className={`bg-surface ${columns === 2 ? 'sm:last:odd:col-span-2' : ''}`}>
          <button
            type="button"
            onClick={() => onOpen(step)}
            data-testid={`${testId}.${step}`}
            className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-body text-text">{setupTitle(step, limitRoles)}</span>
              <span className="block text-small text-text-muted">
                {tn(STORE_SETUP_KEY[step].summary)}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
