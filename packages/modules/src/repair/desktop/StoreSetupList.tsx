// What the store still lacks on the PC (store-setup.tsx), each row opening the place that fills it.
import { Section } from '@bolusi/ui-web';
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
import { isLaterStep, STORE_SETUP_KEY, setupTitle, type StoreSetupStep } from '../store-setup.js';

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

function StepRow<Step extends StoreSetupStep>({
  step,
  limitRoles,
  onOpen,
  order,
  testId,
}: {
  readonly step: Step;
  readonly limitRoles?: readonly string[] | undefined;
  readonly onOpen: (step: Step) => void;
  /** Its place in the order, from 1; without it the step shows its picture. */
  readonly order?: number | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const Icon: LucideIcon = ICON[step];
  const first = order === 1;
  return (
    <button
      type="button"
      onClick={() => onOpen(step)}
      data-testid={`${testId}.${step}`}
      className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
    >
      <span
        className={`flex size-8 shrink-0 items-center justify-center rounded-full text-body font-semibold ${first ? 'bg-primary text-on-primary' : 'bg-info-bg text-info'}`}
      >
        {order ?? <Icon size={18} aria-hidden />}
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
  );
}

interface StoreSetupListProps<Step extends StoreSetupStep> {
  readonly steps: readonly Step[];
  /** The jabatan, by key, the limits step is about. */
  readonly limitRoles?: readonly string[] | undefined;
  readonly onOpen: (step: Step) => void;
  /** Numbered, for steps that are taken in order. */
  readonly numbered?: boolean;
  readonly testId: string;
}

export function StoreSetupList<Step extends StoreSetupStep>({
  steps,
  numbered = false,
  ...row
}: StoreSetupListProps<Step>): React.JSX.Element {
  const List = numbered ? 'ol' : 'ul';
  return (
    <List className="divide-y divide-border overflow-hidden rounded-md border border-border">
      {steps.map((step, index) => (
        <li key={step}>
          <StepRow step={step} order={numbered ? index + 1 : undefined} {...row} />
        </li>
      ))}
    </List>
  );
}

/** The whole of "Siapkan toko": what comes first, in order, beside what can wait. */
export function StoreSetupGuide({
  steps,
  ...list
}: Omit<StoreSetupListProps<StoreSetupStep>, 'numbered'>): React.JSX.Element {
  const first = steps.filter((step) => !isLaterStep(step));
  const later = steps.filter(isLaterStep);
  return (
    <div className="grid items-start gap-6 md:grid-cols-2">
      {first.length === 0 ? null : (
        <Section title={tn('repair.setup.first')} testId={`${list.testId}.first`}>
          <StoreSetupList steps={first} numbered {...list} />
        </Section>
      )}
      {later.length === 0 ? null : (
        <Section title={tn('repair.setup.later')} testId={`${list.testId}.later`}>
          <StoreSetupList steps={later} {...list} />
        </Section>
      )}
    </div>
  );
}
