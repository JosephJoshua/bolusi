// What the customer agreed to before their phone is opened, on the phone: asked at the intake or
// later on the servisan, and read there by whoever works on it.
import { t } from '@bolusi/i18n';
import {
  ListRow,
  Rows,
  SegmentedControl,
  space,
  Text,
  TextInput,
  type,
  bleedMargins,
  useBleed,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { risksForm, useAgreeRisks } from '../agree-risks.js';
import { MAX_OTHER_RISK, type AgreedRisks } from '../agreed-risks.js';
import { tn } from '../i18n.js';
import type { StaleStep } from '../flows.js';
import type { TicketDetailRow } from '../queries.js';
import { FlowScreen, repairStyles, type RepairChrome } from './parts.js';

export function AgreedRisksFields({
  value,
  onChange,
  testID,
}: {
  readonly value: AgreedRisks;
  readonly onChange: (next: AgreedRisks) => void;
  readonly testID: string;
}): React.JSX.Element {
  const bleed = useBleed();
  const form = risksForm(value, onChange);
  return (
    <View>
      <Text style={[repairStyles.muted, styles.ask]}>{tn('repair.risks.ask')}</Text>
      {/* One under the other, so none hides past the edge. */}
      <Rows style={bleedMargins(bleed)}>
        {form.risks.map((risk) => (
          <ListRow
            key={risk.value}
            primaryText={risk.label}
            bleed={bleed}
            checked={form.picked(risk.value)}
            onPress={() => form.toggle(risk.value)}
            testID={`${testID}.item.${risk.value}`}
          />
        ))}
      </Rows>
      <View style={repairStyles.gap}>
        <TextInput
          label={tn('repair.risks.other')}
          value={form.other}
          onChangeText={form.setOther}
          maxLength={MAX_OTHER_RISK}
          testID={`${testID}.other`}
        />
      </View>
      <View style={repairStyles.gap}>
        <Text style={styles.question}>{tn('repair.risks.eraseAsk')}</Text>
        <SegmentedControl
          options={form.dataOptions}
          value={form.data}
          onChange={form.setData}
          testID={`${testID}.data`}
        />
      </View>
    </View>
  );
}

/** The same questions on a servisan already taken in: a risk is often found once it is looked at. */
export function AgreeRisksStep({
  chrome,
  ticket,
  stale,
  onDone,
  onCancel,
  testID = 'repair.agreeRisks',
}: {
  readonly chrome: RepairChrome;
  readonly ticket: TicketDetailRow;
  readonly stale: StaleStep | null;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useAgreeRisks(ticket, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.risks.title')}
      dirty={form.changed}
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
      <AgreedRisksFields value={form.value} onChange={form.setValue} testID={testID} />
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  ask: { marginBottom: space.md },
  question: { ...type.bodyBold, marginBottom: space.sm },
});
