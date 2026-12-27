// "Terima pembayaran" for what a customer owes on bon, from Jual: the cart's overdue bon, or one
// sale's from its page in Riwayat. The debts it opened on, oldest first, read
// through Jual's own sales and Kas; what each still owes stays live in it (receive-debt.tsx).
import { useEffect, useState } from 'react';

import { ReceiveDebtDialog } from '../../money/desktop/KasDialogs.js';
import type { NamedBalance } from '../../money/kas.js';
import type { MoneyDone } from '../../money/receive-debt.js';
import { useCustomerBonOwed } from '../customer-owed.js';
import type { PrinterKind } from '../paper-output.js';
import { ProofDialog } from './ProofDialog.js';

export function BonPayDialog({
  customerId,
  customerName,
  saleId,
  onOpenSettings,
  onClose,
}: {
  readonly customerId: string;
  readonly customerName: string;
  /** Only this sale's bon; null for everything they owe on bon. */
  readonly saleId: string | null;
  readonly onOpenSettings: ((printer: PrinterKind) => void) | undefined;
  readonly onClose: () => void;
}): React.JSX.Element | null {
  const owed = useCustomerBonOwed(customerId, customerName);
  const [paid, setPaid] = useState<MoneyDone | null>(null);
  const [taken, setTaken] = useState<readonly NamedBalance[] | null>(null);
  const ready = owed.status === 'ready' ? owed.data : null;
  useEffect(() => {
    if (taken === null && ready !== null) {
      setTaken(saleId === null ? ready : ready.filter((row) => row.documentId === saleId));
    }
  }, [taken, ready, saleId]);
  if (paid !== null) {
    return (
      <ProofDialog
        kind="debtPaid"
        done={paid}
        customerId={customerId}
        onOpenSettings={onOpenSettings}
        onClose={onClose}
      />
    );
  }
  if (taken === null || taken.length === 0) return null;
  return <ReceiveDebtDialog balances={taken} onDone={onClose} onPaid={setPaid} onClose={onClose} />;
}
