/**
 * What the store still lacks, each row opening the place that fills it: the slips and payment
 * methods at the end of a new phone's setup (store-basics.tsx), and everything before a store's
 * first day on an owner's Perlu dicek (store-setup.tsx).
 */
import {
  Icon,
  ListRow,
  Rows,
  bleedMargins,
  color,
  size,
  useBleed,
  type IconName,
} from '@bolusi/ui';

import { tn } from '../i18n.js';
import { STORE_BASIC_SETTING, useMissingStoreBasics, type StoreBasic } from '../store-basics.js';
import { STORE_SETUP_KEY, setupTitle, type StoreSetupStep } from '../store-setup.js';
import { Section } from './parts.js';

const ICON: Readonly<Record<StoreSetupStep, IconName>> = {
  staff: 'staff',
  limits: 'limits',
  items: 'parts',
  resellerPrices: 'markup',
  cash: 'money',
  oldDebts: 'bill',
  slipHeader: 'store',
  logo: 'photos',
  terms: 'document',
  paymentMethods: 'paymentMethods',
};

export function StoreSetupRows<Step extends StoreSetupStep>({
  steps,
  limitRoles,
  onOpen,
  testID,
}: {
  readonly steps: readonly Step[];
  /** The jabatan, by key, the limits step is about. */
  readonly limitRoles?: readonly string[] | undefined;
  readonly onOpen: (step: Step) => void;
  readonly testID: string;
}): React.JSX.Element {
  const bleed = useBleed();
  return (
    <Rows style={bleedMargins(bleed)}>
      {steps.map((step) => (
        <ListRow
          key={step}
          leading={<Icon name={ICON[step]} size={size.iconInline} color={color.textMuted} />}
          primaryText={setupTitle(step, limitRoles)}
          secondaryText={tn(STORE_SETUP_KEY[step].summary)}
          onPress={() => onOpen(step)}
          bleed={bleed}
          testID={`${testID}.${step}`}
        />
      ))}
    </Rows>
  );
}

/** The store basics alone; nothing when none is missing or they are still loading. */
export function StoreBasicsList({
  onOpen,
  testID,
}: {
  readonly onOpen: (setting: (typeof STORE_BASIC_SETTING)[StoreBasic]) => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const missing = useMissingStoreBasics();
  if (missing === null || missing.length === 0) return null;
  return (
    <Section title={tn('repair.basics.title')} testID={testID}>
      <StoreSetupRows
        steps={missing}
        onOpen={(basic) => onOpen(STORE_BASIC_SETTING[basic])}
        testID={testID}
      />
    </Section>
  );
}
