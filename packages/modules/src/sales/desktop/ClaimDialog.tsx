// "Klaim garansi" on the PC, from a sale in Riwayat penjualan: the faulty item, how many and what
// is wrong; the same item is swapped at once and the faulty piece goes to Rusak. The rules live in
// `useWarrantyClaim`; this only draws them.
import { t } from '@bolusi/i18n';
import { Button, Dialog, TextField } from '@bolusi/ui-web';
import { Check } from 'lucide-react';

import { QtyField } from '../../inventory/desktop/fields.js';
import { RusakCausePicker } from '../../inventory/desktop/RusakCausePicker.js';
import { ActionError } from '../../screen-kit/desktop/index.js';
import { useToastScope } from '../../screen-kit/index.js';
import { UnreadFields, useHasUnread } from '../../screen-kit/unread-fields.js';
import { tsales } from '../i18n.js';
import { claimHint, claimTerm, type WarrantyClaim } from '../warranty-claim.js';

interface ClaimDialogProps {
  readonly claim: WarrantyClaim;
  readonly onClose: () => void;
  readonly testId: string;
}

export function ClaimDialog(props: ClaimDialogProps): React.JSX.Element {
  return (
    <UnreadFields>
      <ClaimDialogFrame {...props} />
    </UnreadFields>
  );
}

function ClaimDialogFrame({ claim, onClose, testId }: ClaimDialogProps): React.JSX.Element {
  const unread = useHasUnread();
  const chosen = claim.lines.find((line) => line.itemId === claim.itemId) ?? null;
  // A dialog over the sale is a step of its own: the sale's note goes when it opens.
  useToastScope(`dialog:${testId}`, { over: true });
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tsales('sales.claim.title')}
      closeLabel={t('core.action.close')}
      size="md"
      banner={
        <ActionError errorCode={claim.runner.errorCode} onDismiss={claim.runner.clearError} />
      }
      note={claim.ready ? null : claimHint(claim)}
      footer={
        <>
          <Button
            label={t('core.action.back')}
            variant="secondary"
            onClick={onClose}
            data-testid={`${testId}.close`}
          />
          <Button
            label={tsales('sales.claim.primary')}
            variant="primary"
            disabled={!claim.ready || unread}
            busy={claim.runner.busy}
            onClick={() => claim.run(onClose)}
            data-testid={`${testId}.primary`}
          />
        </>
      }
      testId={testId}
    >
      <div className="flex flex-col gap-3">
        <p className="text-body text-text-muted">{tsales('sales.claim.hint')}</p>
        <ul
          className="divide-y divide-border rounded-md border border-border"
          role="radiogroup"
          aria-label={tsales('sales.claim.title')}
          data-testid={`${testId}.lines`}
        >
          {claim.lines.map((line) => {
            const picked = line.itemId === claim.itemId;
            return (
              <li key={line.itemId}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={picked}
                  disabled={!line.open}
                  onClick={() => claim.pick(line.itemId)}
                  className={`flex w-full items-start gap-3 px-3 py-2 text-left ${
                    line.open
                      ? 'cursor-pointer hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none'
                      : 'cursor-not-allowed'
                  }`}
                  data-testid={`${testId}.line.${line.itemId}`}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span
                      className={`break-words text-body ${line.open ? 'text-text' : 'text-text-muted'}`}
                    >
                      {line.name}
                    </span>
                    <span className="text-small text-text-muted">{claimTerm(line)}</span>
                  </span>
                  {picked ? (
                    <Check size={18} aria-hidden className="mt-0.5 shrink-0 text-primary" />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
        {chosen !== null && chosen.held > 1 ? (
          <QtyField
            label={tsales('sales.claim.qty')}
            value={claim.qty}
            onChange={claim.setQty}
            min={1}
            max={chosen.held}
            hint={tsales('sales.claim.held', { count: chosen.held })}
            testId={`${testId}.qty`}
          />
        ) : null}
        {chosen === null ? null : (
          <RusakCausePicker
            value={claim.cause}
            onChange={claim.setCause}
            testId={`${testId}.cause`}
          />
        )}
        <TextField
          label={tsales('sales.claim.reason')}
          value={claim.reason}
          onChange={(event) => claim.setReason(event.target.value)}
          data-testid={`${testId}.reason`}
        />
      </div>
    </Dialog>
  );
}
