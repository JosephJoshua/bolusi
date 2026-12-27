// Money just taken or given back ("Pembayaran diterima", "Titipan dikembalikan") on the counter PC:
// what was recorded, to print or send to the customer, then "Selesai" (sales/proof.ts).
import { formatMoney, t } from '@bolusi/i18n';
import { Button, Dialog } from '@bolusi/ui-web';
import { CircleCheck } from 'lucide-react';
import { useMemo } from 'react';

import { AmountLine } from '../../money/desktop/parts.js';
import type { MoneyDone } from '../../money/receive-debt.js';
import { receiptPrinter } from '../receipt-printer.js';
import { useRepairRuntime } from '../../repair/runtime.js';
import { useJustOpened } from '../../screen-kit/index.js';
import type { DownPaymentFor } from '../customer-deposit.js';
import { tsales } from '../i18n.js';
import type { PrinterKind } from '../paper-output.js';
import { useProofPaper } from '../proof-actions.js';
import { proofRows, proofTitle, type ProofKind } from '../proof.js';
import { ReceiptButtons } from './ReceiptButtons.js';

const testId = 'sales.desk.proof';

export function ProofDialog({
  kind,
  done,
  change = 0,
  customerId,
  quote = null,
  onOpenSettings,
  onClose,
}: {
  readonly kind: ProofKind;
  readonly done: MoneyDone;
  /** Change to hand back now, 0 when none. */
  readonly change?: number | undefined;
  readonly customerId: string;
  /** The penawaran a DP was left for. */
  readonly quote?: DownPaymentFor | null | undefined;
  readonly onOpenSettings?: ((printer: PrinterKind) => void) | undefined;
  readonly onClose: () => void;
}): React.JSX.Element {
  const runtime = useRepairRuntime();
  const printer = useMemo(() => receiptPrinter(runtime), [runtime]);
  const paper = useProofPaper(kind, done, customerId, printer, quote);
  const { proof } = paper;
  // It stands where the save was: the second press of a double one must not close it.
  const held = useJustOpened();
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={proofTitle(kind)}
      description={proof?.customerName}
      closeLabel={t('core.action.close')}
      size="sm"
      footer={
        <Button
          label={tsales('sales.proof.done')}
          variant="primary"
          onClick={onClose}
          disabled={held}
          data-testid={`${testId}.done`}
        />
      }
      testId={testId}
    >
      <div className="flex flex-col gap-4">
        {proof === null ? null : (
          <>
            <p className="tabular flex items-center gap-2 text-display font-semibold text-text">
              <CircleCheck className="size-6 shrink-0 text-success" aria-hidden />
              {formatMoney(proof.amount)}
            </p>
            {change === 0 ? null : (
              <div
                className="rounded-sm border border-border bg-surface-alt p-4"
                data-testid={`${testId}.change`}
              >
                <div className="text-body text-text-muted">{tsales('sales.done.change')}</div>
                <div className="tabular text-display font-semibold text-text">
                  {formatMoney(change)}
                </div>
              </div>
            )}
            <div className="rounded-sm bg-surface-alt p-3">
              {proof.debts.map((debt, index) => (
                <AmountLine key={index} label={debt.label} value={formatMoney(debt.amount)} />
              ))}
              {proofRows(proof).map((row) => (
                <AmountLine
                  key={row.key}
                  label={row.label}
                  value={formatMoney(row.value)}
                  strong={row.key === 'left'}
                  testId={row.key === 'left' ? `${testId}.left` : undefined}
                />
              ))}
            </div>
          </>
        )}
        <ReceiptButtons receipt={paper} onOpenSettings={onOpenSettings} testId={testId} />
      </div>
    </Dialog>
  );
}
