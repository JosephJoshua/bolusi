// The thermal printer this PC prints sale receipts on, and its roll, set once in Settings beside
// the slip printer, with a sample receipt to check them. A pick saves at once.
import { t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Card,
  ChoiceList,
  IconButton,
  Section,
  Segmented,
  Skeleton,
  Switch,
} from '@bolusi/ui-web';
import { Printer, RefreshCw } from 'lucide-react';

import { NoPrinters } from '../../repair/desktop/PrintSettings.js';
import { tn } from '../../repair/i18n.js';
import { tsales } from '../i18n.js';
import { RECEIPT_WIDTHS, useReceiptPrintSettings } from '../receipt-print-settings.js';

export function ReceiptPrintSettings(): React.JSX.Element | null {
  const settings = useReceiptPrintSettings();
  if (settings === null) return null;
  const testId = 'sales.desk.receiptPrinter';
  const { printers: installed, chosen, gone } = settings;

  return (
    <Card testId={testId}>
      <Section
        title={tsales('sales.receipt.printer')}
        note={tsales('sales.receipt.printerHint')}
        action={
          installed.length === 0 ? null : (
            <IconButton
              icon={RefreshCw}
              label={tn('repair.printer.refresh')}
              onClick={settings.reload}
              data-testid={`${testId}.refresh`}
            />
          )
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <p className="question">{tn('repair.printer.printer')}</p>
            {settings.loading ? (
              <div className="flex flex-col gap-2" data-testid={`${testId}.loading`}>
                <Skeleton className="h-10" />
                <Skeleton className="h-10" />
              </div>
            ) : installed.length === 0 ? (
              <NoPrinters onSearch={settings.reload} testId={`${testId}.none`} />
            ) : (
              <ChoiceList
                label={tsales('sales.receipt.printer')}
                options={installed.map((p) => ({ value: p.name, label: p.label }))}
                value={gone ? null : chosen}
                onChange={settings.choose}
                testId={`${testId}.printers`}
              />
            )}
          </div>
          {gone ? (
            <Banner
              tone="warning"
              message={tsales('sales.receipt.printerGone', { name: chosen ?? '' })}
            />
          ) : null}
          <div className="flex flex-col gap-1">
            <p className="question">{tsales('sales.receipt.width')}</p>
            <Segmented
              label={tsales('sales.receipt.width')}
              options={RECEIPT_WIDTHS.map((value) => ({
                value: String(value),
                label: tsales(value === 58 ? 'sales.receipt.width58' : 'sales.receipt.width80'),
              }))}
              value={settings.width === null ? null : String(settings.width)}
              onChange={(next) => settings.setWidth(next === '58' ? 58 : 80)}
              testId={`${testId}.width`}
            />
          </div>
          {settings.printsAlone === null ? null : (
            <Switch
              label={tsales('sales.receipt.alone')}
              caption={tsales('sales.receipt.aloneHint')}
              checked={settings.printsAlone}
              onChange={settings.setPrintsAlone}
              testId={`${testId}.alone`}
            />
          )}
          {settings.opensDrawer === null ? null : (
            <Switch
              label={tsales('sales.receipt.drawer')}
              caption={tsales('sales.receipt.drawerHint')}
              checked={settings.opensDrawer}
              onChange={settings.setOpensDrawer}
              testId={`${testId}.drawer`}
            />
          )}
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
            <Button
              label={tsales('sales.receipt.testPrint')}
              icon={Printer}
              variant="secondary"
              onClick={settings.printSample}
              busy={settings.testing}
              disabled={chosen === null || gone}
              data-testid={`${testId}.test`}
            />
            {settings.sampleProblem === null ? (
              <p
                role="status"
                className="text-small text-text-muted"
                data-testid={`${testId}.sent`}
              >
                {tsales('sales.receipt.sampleSent')}
              </p>
            ) : installed.length > 0 && (chosen === null || gone) ? (
              <p className="text-small text-text-muted" data-testid={`${testId}.pickFirst`}>
                {tn('repair.print.problem.noPrinter')}
              </p>
            ) : null}
          </div>
          {settings.sampleProblem != null ? (
            <Banner
              tone="danger"
              message={settings.sampleProblem}
              action={
                <Button
                  label={t('core.action.retry')}
                  size="sm"
                  variant="text"
                  onClick={settings.printSample}
                />
              }
            />
          ) : null}
        </div>
      </Section>
    </Card>
  );
}
