// What the shop broke during a repair, written down on the phone.
import { t } from '@bolusi/i18n';
import { Text, TextInput } from '@bolusi/ui';
import { View } from 'react-native';

import { acceptsRupiahText, groupedRupiah, parseRupiah } from '../../shared/rupiah.js';
import { MAX_LINE_AMOUNT } from '../constants.js';
import type { StaleStep } from '../flows.js';
import { tn } from '../i18n.js';
import type { TicketDetailRow } from '../queries.js';
import { MAX_SHOP_DAMAGE } from '../shop-damage.js';
import { useShopDamage } from '../shop-damage-form.js';
import { FlowScreen, repairStyles, type RepairChrome } from './parts.js';

export function ShopDamageStep({
  chrome,
  ticket,
  stale,
  onDone,
  onCancel,
  testID = 'repair.shopDamage',
}: {
  readonly chrome: RepairChrome;
  readonly ticket: TicketDetailRow;
  readonly stale: StaleStep | null;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useShopDamage(ticket, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.damage.title')}
      dirty={form.dirty}
      onBack={onCancel}
      primaryLabel={t('core.action.save')}
      onPrimary={form.submit}
      primaryDisabled={!form.changed}
      primaryHint={form.hint ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      stale={stale}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Text style={repairStyles.muted}>{form.explain}</Text>
      <View style={repairStyles.gap}>
        <TextInput
          label={tn('repair.damage.what')}
          placeholder={tn('repair.damage.whatHint')}
          value={form.what}
          onChangeText={form.setWhat}
          maxLength={MAX_SHOP_DAMAGE}
          multiline
          testID={`${testID}.what`}
        />
      </View>
      <View style={repairStyles.gap}>
        <TextInput
          label={tn('repair.damage.cost')}
          prefix={tn('repair.desk.currency')}
          value={form.cost === null ? '' : groupedRupiah(String(form.cost))}
          onChangeText={(text) => {
            if (acceptsRupiahText(text, MAX_LINE_AMOUNT)) {
              form.setCost(parseRupiah(text, MAX_LINE_AMOUNT));
            }
          }}
          keyboardType="number-pad"
          testID={`${testID}.cost`}
        />
      </View>
    </FlowScreen>
  );
}
