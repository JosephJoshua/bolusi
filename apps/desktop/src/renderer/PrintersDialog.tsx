// The printer a print needed and did not have, picked over the page it was asked on, to print from
// there again. The same card as in Pengaturan, and a pick saves at once.
import { t } from '@bolusi/i18n';
import { PrintSettings, useRepairRuntime } from '@bolusi/modules/repair/desktop';
import { ReceiptPrintSettings, type PrinterKind } from '@bolusi/modules/sales/desktop';
import { Button, Dialog } from '@bolusi/ui-web';
import { useState } from 'react';

export function PrintersDialog({
  printer,
  onClose,
}: {
  /** Null while nothing asks for one. */
  readonly printer: PrinterKind | null;
  readonly onClose: () => void;
}): React.JSX.Element {
  // A browser prints receipts through its own dialog, so only the page settings are there to change.
  const picksReceipts = useRepairRuntime().printing?.receipt?.printers !== undefined;
  // The one last asked for stays drawn while the dialog closes.
  const [shown, setShown] = useState<PrinterKind>('receipt');
  if (printer !== null && printer !== shown) setShown(printer);
  return (
    <Dialog
      open={printer !== null}
      onRequestClose={onClose}
      title={t('auth.pc.pickPrinter')}
      closeLabel={t('core.action.close')}
      size="lg"
      footer={
        <Button
          label={t('core.action.close')}
          variant="secondary"
          onClick={onClose}
          data-testid="desktop.printers.close"
        />
      }
      testId="desktop.printers"
    >
      {shown === 'receipt' && picksReceipts ? <ReceiptPrintSettings /> : <PrintSettings />}
    </Dialog>
  );
}
