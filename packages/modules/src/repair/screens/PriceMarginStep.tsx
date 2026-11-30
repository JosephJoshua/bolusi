/**
 * PriceMarginStep — the owner's minimum margin on the list's prices: when a part costs more and a
 * price keeps less than this, the row goes to Perlu dicek with the price that would keep it. Empty
 * turns the check off.
 */
import { TextInput } from '@bolusi/ui';
import { View } from 'react-native';

import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { tn } from '../i18n.js';
import { usePriceMarginForm } from '../price-margins.js';
import { useRepairQuery } from '../runtime.js';

export function PriceMarginStep({
  chrome,
  onDone,
  onBack,
  testID = 'repair.prices.margin',
}: {
  readonly chrome: ScreenChrome;
  readonly onDone: () => void;
  readonly onBack: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const saved = useRepairQuery(
    async (rt) => (await rt.query('priceMargin', {})).rows[0]!,
    'priceMargin:step',
  );
  return (
    <QueryView query={saved} onBack={onBack} onRetry={onBack} testID={testID}>
      {(setting) => (
        <MarginForm
          saved={setting.percent}
          chrome={chrome}
          onDone={onDone}
          onBack={onBack}
          testID={testID}
        />
      )}
    </QueryView>
  );
}

function MarginForm({
  saved,
  chrome,
  onDone,
  onBack,
  testID,
}: {
  readonly saved: number | null;
  readonly chrome: ScreenChrome;
  readonly onDone: () => void;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const form = usePriceMarginForm(saved);
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.prices.margin.title')}
      onBack={onBack}
      help={tn('repair.prices.margin.hint')}
      primaryLabel={tn('repair.prices.margin.save')}
      onPrimary={() => form.save(onDone)}
      primaryDisabled={form.percent === undefined}
      primaryHint={tn('repair.prices.margin.invalid')}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View>
        <TextInput
          label={tn('repair.prices.margin.label')}
          placeholder={tn('repair.prices.margin.off')}
          value={form.text}
          onChangeText={form.setText}
          keyboardType="number-pad"
          suffix="%"
          testID={`${testID}.percent`}
        />
      </View>
    </FlowScreen>
  );
}
