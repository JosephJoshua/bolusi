// A store cost Tanya AI filled in, checked and saved inside the chat (PC).
import { ChipGrid, Segmented } from '@bolusi/ui-web';
import { Camera } from 'lucide-react';

import { DraftCard } from '../../screen-kit/desktop/draft-card.js';
import {
  useCostDraftCard,
  useCostDraftForm,
  type CostDraftInput,
  type CostDraftLanded,
} from '../cost-draft.js';
import { tm } from '../i18n.js';

import { OTHER_CATEGORY } from '../constants.js';
import { ReasonField, ReceiptTile } from './KasDialogs.js';
import { AmountField } from './parts.js';

const TEST_ID = 'money.desk.draft';

export interface CostDraftCardProps {
  readonly draft: CostDraftInput;
  /** Opens Kas, where the saved cost is. */
  readonly onOpenKas: () => void;
}

export function CostDraftCard({ draft, onOpenKas }: CostDraftCardProps): React.JSX.Element | null {
  const { entryId, land, card } = useCostDraftCard(draft);
  if (card.kind === 'reading') return null;
  if (card.kind === 'open') {
    return <OpenCost draft={draft} entryId={entryId} note={card.note} onLanded={land} />;
  }
  const openKas = { label: tm('money.aiDraft.open'), onPress: onOpenKas };
  return (
    <DraftCard
      title={card.title}
      headline={card.headline}
      amount
      lines={card.lines}
      place={draft.store?.name}
      warning={card.inKas ? null : card.warning}
      outcome={
        card.outcome !== null
          ? { ...card.outcome, open: card.inKas ? openKas : undefined }
          : card.warning !== null && card.inKas
            ? { said: card.warning, tone: 'attention', open: openKas }
            : undefined
      }
      testId={TEST_ID}
    />
  );
}

function OpenCost({
  draft,
  entryId,
  note,
  onLanded,
}: {
  readonly draft: CostDraftInput;
  readonly entryId: string;
  /** Why it is open again. */
  readonly note: string | null;
  readonly onLanded: (landed: CostDraftLanded) => void;
}): React.JSX.Element {
  const form = useCostDraftForm(draft, entryId, onLanded);
  const { move, editing, primary } = form;
  return (
    <DraftCard
      title={tm('money.aiDraft.title')}
      headline={editing && move.receipt === null ? null : form.headline}
      amount
      lines={editing ? [] : form.lines}
      place={draft.store?.name}
      aside={
        move.receipt === null ? null : (
          <ReceiptTile
            receipt={move.receipt}
            onCapture={move.takeReceipt}
            testId={`${TEST_ID}.receipt`}
          />
        )
      }
      warning={move.amountNote ?? (move.receiptNote?.warning ? move.receiptNote.text : note)}
      errorCode={move.runner.errorCode}
      onClearError={move.runner.clearError}
      hint={form.hint}
      primary={{
        label: primary.label,
        onPress: primary.press,
        disabled: primary.disabled,
        busy: form.busy,
        icon: primary.photo ? Camera : undefined,
      }}
      secondary={
        form.turn === null
          ? []
          : [{ label: form.turn.label, onPress: form.turn.press, testId: `${TEST_ID}.edit` }]
      }
      testId={TEST_ID}
    >
      {editing ? (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <AmountField
              label={tm('money.pay.amount')}
              digits={move.digits}
              onChange={move.setDigits}
              testId={`${TEST_ID}.amount`}
            />
            <ReasonField
              label={tm('money.move.reason')}
              value={move.reason}
              onChange={move.setReason}
              testId={`${TEST_ID}.reason`}
            />
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-small font-semibold text-text">{tm('money.move.category')}</span>
            {/* The owner's list runs long: cells across the card, not a row each. */}
            <ChipGrid
              label={tm('money.move.category')}
              options={move.categories.map((choice) => ({
                value: choice.id ?? OTHER_CATEGORY,
                label: choice.name,
              }))}
              isSelected={(id) =>
                move.category !== undefined && id === (move.category ?? OTHER_CATEGORY)
              }
              onToggle={(id) => move.setCategory(id === OTHER_CATEGORY ? null : id)}
              testId={`${TEST_ID}.category`}
            />
          </div>
          {move.throughChoices.length === 0 ? null : (
            <div className="flex flex-col gap-2">
              <span className="text-small font-semibold text-text">{move.throughLabel}</span>
              <Segmented
                label={move.throughLabel}
                options={move.throughChoices}
                value={move.through}
                onChange={move.setThrough}
                testId={`${TEST_ID}.through`}
              />
            </div>
          )}
        </div>
      ) : null}
    </DraftCard>
  );
}
