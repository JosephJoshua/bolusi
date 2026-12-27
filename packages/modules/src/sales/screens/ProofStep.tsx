/**
 * Money just taken or given back ("Pembayaran diterima", "Titipan dikembalikan"): what was
 * recorded, to print or send to the customer, then "Selesai" (sales/proof.ts).
 */
import { formatMoney } from '@bolusi/i18n';
import { AmountRow, color, numeric, OutcomeState, Rows, space, Text, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { MoneyDone } from '../../money/receive-debt.js';
import { useJustOpened, type ReceiptPrinter } from '../../screen-kit/index.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import type { DownPaymentFor } from '../customer-deposit.js';
import { tsales } from '../i18n.js';
import { useProofPaper } from '../proof-actions.js';
import { proofRows, proofTitle, type ProofKind } from '../proof.js';
import { ReceiptActions } from './ReceiptActions.js';

export function ProofStep({
  chrome,
  kind,
  done,
  change = 0,
  customerId,
  quote = null,
  printer,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly kind: ProofKind;
  readonly done: MoneyDone;
  /** Change to hand back now, 0 when none. */
  readonly change?: number | undefined;
  readonly customerId: string;
  /** The penawaran a DP was left for. */
  readonly quote?: DownPaymentFor | null | undefined;
  readonly printer: ReceiptPrinter | null;
  readonly onDone: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const paper = useProofPaper(kind, done, customerId, printer, quote);
  const { proof } = paper;
  // It stands where the save was: the second tap of a double one must not close it.
  const held = useJustOpened();
  return (
    <FlowScreen
      chrome={chrome}
      title={proofTitle(kind)}
      dirty={false}
      onBack={onDone}
      primaryLabel={tsales('sales.proof.done')}
      onPrimary={onDone}
      primaryDisabled={held}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <OutcomeState
        tone="success"
        icon="check"
        title={proof === null ? proofTitle(kind) : formatMoney(proof.amount)}
        message={proof?.customerName}
        testID={`${testID}.outcome`}
      >
        {change === 0 ? null : (
          <View style={styles.change} testID={`${testID}.change`}>
            <Text style={styles.changeLabel}>{tsales('sales.done.change')}</Text>
            <Text style={styles.changeAmount}>{formatMoney(change)}</Text>
          </View>
        )}
      </OutcomeState>
      {proof === null ? null : (
        <Rows style={styles.rows}>
          {proof.debts.map((debt, index) => (
            <AmountRow
              key={index}
              label={debt.label}
              value={debt.amount}
              testID={`${testID}.debt.${String(index)}`}
            />
          ))}
          {proofRows(proof).map((row) => (
            <AmountRow
              key={row.key}
              label={row.label}
              value={row.value}
              strong={row.key === 'left'}
              testID={`${testID}.${row.key}`}
            />
          ))}
        </Rows>
      )}
      <ReceiptActions receipt={paper} testID={testID} />
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  rows: { marginTop: space.lg },
  change: { alignItems: 'center', gap: space.xs, marginTop: space.md },
  changeLabel: { ...type.body, color: color.textMuted },
  changeAmount: { ...type.display, color: color.text, ...numeric },
});
