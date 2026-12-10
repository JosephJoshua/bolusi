// The thermal printer this PC prints sale receipts on, and its roll, set once in Settings beside
// the slip printer, with a sample receipt to check them. A pick saves at once.
import { t } from '@bolusi/i18n';
import { Banner, Button, Card, ChoiceList, Section, Segmented, Skeleton } from '@bolusi/ui-web';
import { Printer } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { useDevicePrinters } from '../../repair/paper.js';
import { useRepairRuntime, type DevicePrinters } from '../../repair/runtime.js';
import { tn } from '../../repair/i18n.js';
import { tsales } from '../i18n.js';
import { receiptPrinter } from '../receipt-printer.js';
import { receiptDocument } from '../receipt.js';

const WIDTHS = [58, 80] as const;

export function ReceiptPrintSettings(): React.JSX.Element | null {
  const runtime = useRepairRuntime();
  const printing = runtime.printing;
  const receipt = printing?.receipt;
  const pick = receipt?.printers;
  const listed = printing?.printers;
  // The PC's printers, with the receipt printer as the one chosen.
  const printers = useMemo<DevicePrinters | undefined>(
    () =>
      pick === undefined || listed === undefined
        ? undefined
        : {
            list: () => listed.list(),
            chosen: () => pick.chosen(),
            choose: (name) => pick.choose(name),
          },
    [pick, listed],
  );
  const { state, choose } = useDevicePrinters(printers);
  const [width, setWidth] = useState<58 | 80 | null>(null);
  useEffect(() => {
    let live = true;
    void receipt?.width().then((read) => {
      if (live) setWidth(read);
    });
    return () => {
      live = false;
    };
  }, [receipt]);
  const sample = useMemo(() => receiptPrinter(runtime), [runtime]);
  const [testing, setTesting] = useState(false);
  const [outcome, setOutcome] = useState<{ readonly problem: string | null } | null>(null);
  if (receipt === undefined || pick === undefined || printers === undefined) return null;
  const testId = 'sales.desk.receiptPrinter';

  const installed = state.kind === 'ready' ? state.printers : [];
  const chosen = state.kind === 'ready' ? state.chosen : null;
  const gone = chosen !== null && !installed.some((p) => p.name === chosen);

  const printSample = (): void => {
    if (sample === null) return;
    setTesting(true);
    setOutcome(null);
    void sample
      .print((header) =>
        receiptDocument(
          {
            saleNumber: tsales('sales.receipt.sampleNumber'),
            soldAt: Date.now(),
            sellerName: null,
            customerName: null,
            lines: [{ name: tsales('sales.receipt.sampleItem'), qty: 2, unitPrice: 25_000 }],
            total: 50_000,
            discount: 0,
            discountReason: null,
            bon: 0,
            payments: [
              { method: tsales('sales.receipt.sampleMethod'), amount: 50_000, tendered: null },
            ],
          },
          header,
        ),
      )
      .then(
        (result) => setOutcome({ problem: result.kind === 'problem' ? result.message : null }),
        () => setOutcome({ problem: tsales('sales.receipt.failed') }),
      )
      .finally(() => setTesting(false));
  };

  return (
    <Card testId={testId}>
      <Section title={tsales('sales.receipt.printer')}>
        <p className="-mt-2 text-small text-text-muted">{tsales('sales.receipt.printerHint')}</p>
        <div className="flex flex-col gap-1">
          <p className="text-small font-semibold text-text">{tn('repair.printer.printer')}</p>
          {state.kind === 'loading' ? (
            <div className="flex flex-col gap-2" data-testid={`${testId}.loading`}>
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          ) : installed.length === 0 ? (
            <p
              className="rounded-sm bg-surface-alt px-4 py-3 text-body text-text-muted"
              data-testid={`${testId}.none`}
            >
              {tn('repair.printer.none')}
            </p>
          ) : (
            <ChoiceList
              label={tsales('sales.receipt.printer')}
              options={installed.map((p) => ({ value: p.name, label: p.label }))}
              value={gone ? null : chosen}
              onChange={(name) => {
                setOutcome(null);
                void choose(name);
              }}
              testId={`${testId}.printers`}
            />
          )}
        </div>
        {gone ? (
          <Banner tone="warning" message={tsales('sales.receipt.printerGone', { name: chosen })} />
        ) : null}
        <div className="flex flex-col gap-1">
          <p className="text-small font-semibold text-text">{tsales('sales.receipt.width')}</p>
          <Segmented
            label={tsales('sales.receipt.width')}
            options={WIDTHS.map((value) => ({
              value: String(value),
              label: tsales(value === 58 ? 'sales.receipt.width58' : 'sales.receipt.width80'),
            }))}
            value={width === null ? null : String(width)}
            onChange={(next) => {
              const roll = next === '58' ? 58 : 80;
              setWidth(roll);
              setOutcome(null);
              void pick.setWidth(roll);
            }}
            testId={`${testId}.width`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <Button
            label={tsales('sales.receipt.testPrint')}
            icon={Printer}
            variant="secondary"
            onClick={printSample}
            busy={testing}
            disabled={chosen === null || gone}
            data-testid={`${testId}.test`}
          />
          {outcome !== null && outcome.problem === null ? (
            <p role="status" className="text-small text-text-muted" data-testid={`${testId}.sent`}>
              {tsales('sales.receipt.printed')}
            </p>
          ) : null}
        </div>
        {outcome?.problem != null ? (
          <Banner
            tone="danger"
            message={outcome.problem}
            action={
              <Button
                label={t('core.action.retry')}
                size="sm"
                variant="text"
                onClick={printSample}
              />
            }
          />
        ) : null}
      </Section>
    </Card>
  );
}
