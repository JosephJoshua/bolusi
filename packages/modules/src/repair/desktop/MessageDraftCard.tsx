// A message to a customer Tanya AI wrote, checked inside the chat and opened in WhatsApp (PC).
import { AI_MESSAGE_NOTE_MAX } from '@bolusi/schemas';
import { TextArea } from '@bolusi/ui-web';
import { Send } from 'lucide-react';

import { DraftCard } from '../../screen-kit/desktop/draft-card.js';
import { useMessageDraft, type MessageDraftCardProps } from '../ai-message.js';
import { tn } from '../i18n.js';

const TEST_ID = 'repair.desk.messageDraft';

export function MessageDraftCard(props: MessageDraftCardProps): React.JSX.Element {
  const { draft } = props;
  const form = useMessageDraft(props);
  return (
    <DraftCard
      title={tn('repair.aiMessage.title')}
      headline={draft.customerName}
      lines={[
        ...(form.phone === null ? [] : [form.phone]),
        tn('repair.aiMessage.servisan', { number: draft.ticketNumber }),
        form.device,
      ]}
      warning={form.failed ? tn('repair.aiMessage.failed') : null}
      primary={{
        label: tn('repair.aiMessage.open'),
        onPress: form.open,
        disabled: !form.ready,
        icon: Send,
      }}
      secondary={[
        {
          label: tn(form.turn.cancel ? 'repair.aiMessage.cancelEdit' : 'repair.aiMessage.edit'),
          onPress: form.turn.press,
          testId: `${TEST_ID}.edit`,
        },
      ]}
      testId={TEST_ID}
    >
      {form.editing ? (
        <TextArea
          label={tn('repair.aiMessage.words')}
          value={form.note}
          onChange={(event) => form.setNote(event.target.value)}
          maxLength={AI_MESSAGE_NOTE_MAX}
          rows={4}
          data-testid={`${TEST_ID}.note`}
        />
      ) : (
        <p className="whitespace-pre-line rounded-md bg-surface-alt px-3 py-2 text-body text-text">
          {form.text}
        </p>
      )}
    </DraftCard>
  );
}
