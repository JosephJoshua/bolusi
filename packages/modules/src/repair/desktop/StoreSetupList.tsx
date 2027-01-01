// What the store still lacks on the PC (store-setup.tsx), each row opening the place that fills it.
import {
  Banknote,
  ChevronRight,
  CreditCard,
  FileText,
  Gauge,
  Image,
  Package,
  ReceiptText,
  Store,
  Tags,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';

import { tn } from '../i18n.js';
import { STORE_SETUP_KEY, setupTitle, type StoreSetupStep } from '../store-setup.js';

const ICON: Readonly<Record<StoreSetupStep, LucideIcon>> = {
  staff: UserPlus,
  limits: Gauge,
  items: Package,
  resellerPrices: Tags,
  cash: Banknote,
  oldDebts: ReceiptText,
  slipHeader: Store,
  logo: Image,
  terms: FileText,
  paymentMethods: CreditCard,
};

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
      {steps.map((step) => {
        const Icon: LucideIcon = ICON[step];
        return (
          <li key={step} className={`bg-surface ${columns === 2 ? 'sm:last:odd:col-span-2' : ''}`}>
            <button
              type="button"
              onClick={() => onOpen(step)}
              data-testid={`${testId}.${step}`}
              className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-info-bg text-info">
                <Icon size={20} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-body font-semibold text-text">
                  {setupTitle(step, limitRoles)}
                </span>
                <span className="block text-small text-text-muted">
                  {tn(STORE_SETUP_KEY[step].summary)}
                </span>
              </span>
              <ChevronRight size={18} aria-hidden className="shrink-0 text-text-muted" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
