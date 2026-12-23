// Goods for another store Tanya AI filled in, checked and sent inside the chat (PC).
import { IconButton } from '@bolusi/ui-web';
import { Trash2 } from 'lucide-react';

import { DraftCard, Warned } from '../../screen-kit/desktop/draft-card.js';
import { MAX_MOVEMENT_QTY } from '../constants.js';
import { ti } from '../i18n.js';
import {
  draftedTransferText,
  notSent,
  shortOf,
  useSentTransfer,
  useTransferCard,
  useTransferDraftForm,
  type DraftedTransfer,
} from '../transfers/ai-transfer.js';
import { removeSendLine, setSendQty, type SendDraft } from '../transfers/form.js';
import type { TransferDetailRow } from '../transfers/queries.js';
import type { StockRequestDetailRow } from '../transfers/requests.js';
import { QtyField } from './fields.js';

const TEST_ID = 'inventory.desk.aiTransfer';

export interface TransferDraftCardProps {
  readonly draft: DraftedTransfer;
  /** Opens the transfer it became. */
  readonly onOpenTransfer: (transferId: string) => void;
  /** Opens what the other store asked for. */
  readonly onOpenRequest: (requestId: string) => void;
}

export function TransferDraftCard({
  draft,
  onOpenTransfer,
  onOpenRequest,
}: TransferDraftCardProps): React.JSX.Element | null {
  const card = useTransferCard(draft);
  switch (card.kind) {
    case 'reading':
      return null;
    case 'open':
      return (
        <OpenTransfer
          draft={draft}
          start={card.start}
          requests={card.requests}
          onOpenRequest={onOpenRequest}
        />
      );
    case 'sent':
      return <SentTransfer draft={draft} transfer={card.transfer} onOpen={onOpenTransfer} />;
    case 'closed': {
      const { earlier, said, tone } = card;
      return (
        <DraftCard
          title={ti('inventory.transfer.ai.closedTitle')}
          {...draftedTransferText(draft)}
          warning={tone === 'warning' && earlier === null ? said : null}
          outcome={
            earlier !== null
              ? {
                  said,
                  tone: 'attention',
                  open: {
                    label: ti('inventory.transfer.ai.open'),
                    onPress: () => onOpenTransfer(earlier.id),
                  },
                }
              : tone === 'muted'
                ? { said, tone }
                : undefined
          }
          testId={TEST_ID}
        />
      );
    }
  }
}

function SentTransfer({
  draft,
  transfer,
  onOpen,
}: {
  readonly draft: DraftedTransfer;
  readonly transfer: TransferDetailRow;
  readonly onOpen: (transferId: string) => void;
}): React.JSX.Element {
  const { headline, lines, outcome } = useSentTransfer(draft, transfer);
  return (
    <DraftCard
      title={ti('inventory.transfer.ai.savedTitle', { number: transfer.transferNumber })}
      headline={headline}
      lines={lines}
      outcome={{
        ...outcome,
        open: { label: ti('inventory.transfer.ai.open'), onPress: () => onOpen(transfer.id) },
      }}
      testId={TEST_ID}
    />
  );
}

function OpenTransfer({
  draft,
  start,
  requests,
  onOpenRequest,
}: {
  readonly draft: DraftedTransfer;
  readonly start: SendDraft;
  readonly requests: readonly StockRequestDetailRow[];
  readonly onOpenRequest: (requestId: string) => void;
}): React.JSX.Element {
  const form = useTransferDraftForm(draft, start, requests);
  return (
    <DraftCard
      title={ti('inventory.transfer.ai.title')}
      headline={form.headline}
      lines={[
        ...form.from,
        ...(form.answers === null ? [] : [form.answers]),
        ...(form.editing ? [] : form.lines),
      ]}
      warning={form.editing ? null : notSent(draft)}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      hint={form.hint}
      hintWarns={form.requestId !== null}
      // Goods the other store already asked for go out from its request, so that leads.
      primary={
        form.requestId === null
          ? {
              label: ti('inventory.transfer.ai.send'),
              onPress: form.send,
              disabled: !form.ready,
              busy: form.busy,
            }
          : {
              label: ti('inventory.transfer.ai.openRequest'),
              onPress: () => onOpenRequest(form.requestId!),
            }
      }
      secondary={[
        { label: form.turn.label, onPress: form.turn.press, testId: `${TEST_ID}.edit` },
        ...(form.requestId === null || !form.ready
          ? []
          : [
              {
                label: ti('inventory.transfer.ai.send'),
                onPress: form.send,
                testId: `${TEST_ID}.send`,
              },
            ]),
      ]}
      testId={TEST_ID}
    >
      {form.editing ? (
        <div className="flex flex-col gap-3">
          {form.draft.lines.map((line) => {
            const short = shortOf(line);
            return (
              <div key={line.itemId} className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex min-w-48 flex-1 flex-col gap-0.5">
                  <p className="text-body font-semibold text-text">{line.name}</p>
                  {short === null ? null : <Warned said={short} />}
                </div>
                <div className="flex items-center gap-2">
                  <QtyField
                    label={line.name}
                    labelHidden
                    value={line.qty}
                    onChange={(qty) => form.setDraft(setSendQty(form.draft, line.itemId, qty))}
                    min={1}
                    max={MAX_MOVEMENT_QTY}
                    testId={`${TEST_ID}.line.${line.itemId}.qty`}
                  />
                  {form.draft.lines.length === 1 ? null : (
                    <IconButton
                      icon={Trash2}
                      label={`${ti('inventory.transfer.form.remove')} ${line.name}`}
                      onClick={() => form.setDraft(removeSendLine(form.draft, line.itemId))}
                      data-testid={`${TEST_ID}.line.${line.itemId}.remove`}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </DraftCard>
  );
}
