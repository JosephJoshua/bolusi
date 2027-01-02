/**
 * "Printer struk" opened from Pengaturan on the phone: the Bluetooth receipt printers nearby, the
 * one picked, its roll and a sample receipt. Until one is picked, receipts print through the
 * phone's print dialog. The list, pick and sample live in `useReceiptPrintSettings`.
 */
import { t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  color,
  InlineAction,
  ListRow,
  Rows,
  SegmentedControl,
  space,
  SwitchRow,
  Text,
  TextButton,
  type,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { tsales } from '../i18n.js';
import { RECEIPT_WIDTHS, useReceiptPrintSettings } from '../receipt-print-settings.js';

export interface ReceiptPrinterScreenProps {
  readonly chrome: ScreenChrome;
  readonly onClose: () => void;
}

export function ReceiptPrinterScreen({
  chrome,
  onClose,
}: ReceiptPrinterScreenProps): React.JSX.Element {
  const settings = useReceiptPrintSettings();
  const testID = 'sales.receiptPrinter';
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.receipt.printer')}
      help={tsales('sales.receipt.bluetoothHint')}
      dirty={false}
      onBack={onClose}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      {settings === null ? (
        <Text style={styles.muted}>{tsales('sales.receipt.bluetoothNone')}</Text>
      ) : (
        <View style={styles.column}>
          <View style={styles.field}>
            <View style={styles.heading}>
              <Text style={styles.label}>{tsales('sales.receipt.bluetoothNearby')}</Text>
              <TextButton
                label={tsales('sales.receipt.bluetoothSearch')}
                onPress={settings.reload}
                disabled={settings.loading}
                edge="end"
                testID={`${testID}.search`}
              />
            </View>
            {settings.failed ? (
              <Banner
                variant="warning"
                message={tsales(
                  settings.needsLocation
                    ? 'sales.receipt.locationOff'
                    : 'sales.receipt.bluetoothOff',
                )}
                testID={`${testID}.off`}
              />
            ) : settings.loading ? (
              <Text style={styles.muted} testID={`${testID}.loading`}>
                {tsales('sales.receipt.bluetoothSearching')}
              </Text>
            ) : settings.printers.length === 0 ? (
              <Text style={styles.muted} testID={`${testID}.none`}>
                {tsales('sales.receipt.bluetoothEmpty')}
              </Text>
            ) : (
              <View style={styles.bleed}>
                <Rows>
                  {settings.printers.map((printer) => (
                    <ListRow
                      key={printer.name}
                      primaryText={printer.label}
                      secondaryText={
                        settings.gone && printer.name === settings.chosen
                          ? tsales('sales.receipt.bluetoothAway')
                          : undefined
                      }
                      selected={printer.name === settings.chosen}
                      onPress={() => settings.choose(printer.name)}
                      testID={`${testID}.printer.${printer.name}`}
                    />
                  ))}
                </Rows>
              </View>
            )}
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>{tsales('sales.receipt.width')}</Text>
            {settings.width === null ? null : (
              <SegmentedControl
                options={RECEIPT_WIDTHS.map((value) => ({
                  value: String(value),
                  label: tsales(value === 58 ? 'sales.receipt.width58' : 'sales.receipt.width80'),
                }))}
                value={String(settings.width)}
                onChange={(next) => settings.setWidth(next === '80' ? 80 : 58)}
                testID={`${testID}.width`}
              />
            )}
          </View>
          {settings.printsAlone === null ? null : (
            <SwitchRow
              label={tsales('sales.receipt.alone')}
              caption={tsales('sales.receipt.aloneHint')}
              value={settings.printsAlone}
              onValueChange={settings.setPrintsAlone}
              testID={`${testID}.alone`}
            />
          )}
          {settings.opensDrawer === null ? null : (
            <SwitchRow
              label={tsales('sales.receipt.drawer')}
              caption={tsales('sales.receipt.drawerHint')}
              value={settings.opensDrawer}
              onValueChange={settings.setOpensDrawer}
              testID={`${testID}.drawer`}
            />
          )}
          <InlineAction
            // What to check on the paper takes the whole row, with the button under it.
            besideMax={settings.sampleProblem === null ? 0 : undefined}
            action={
              <Button
                label={tsales('sales.receipt.testPrintShort')}
                variant="secondary"
                size="compact"
                busy={settings.testing}
                disabled={settings.chosen === null}
                onPress={settings.printSample}
                testID={`${testID}.test`}
              />
            }
          >
            <Text style={styles.muted} testID={`${testID}.sent`}>
              {settings.sampleProblem === null
                ? tsales('sales.receipt.sampleSent')
                : settings.chosen === null
                  ? tsales('sales.receipt.bluetoothDialog')
                  : ''}
            </Text>
          </InlineAction>
          {settings.sampleProblem != null ? (
            <Banner
              variant="danger"
              message={settings.sampleProblem}
              actionLabel={t('core.action.retry')}
              onAction={settings.printSample}
              testID={`${testID}.problem`}
            />
          ) : null}
        </View>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  column: { gap: space.xl },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  field: { gap: space.sm },
  label: { ...type.bodyBold, color: color.text },
  muted: { ...type.bodySm, color: color.textMuted },
  bleed: { marginHorizontal: -space.lg },
});
