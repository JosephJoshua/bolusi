/** A message to a customer Tanya AI wrote, checked inside the chat and opened in WhatsApp (phone). */
import { AI_MESSAGE_NOTE_MAX } from '@bolusi/schemas';
import { color, radius, space, Text, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { DraftCard } from '../../screen-kit/screens/draft-card.js';
import { useMessageDraft, type MessageDraftCardProps } from '../ai-message.js';
import { tn } from '../i18n.js';

const TEST_ID = 'repair.messageDraft';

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
      primary={{ label: tn('repair.aiMessage.open'), onPress: form.open, disabled: !form.ready }}
      secondary={[
        {
          label: tn(form.turn.cancel ? 'repair.aiMessage.cancelEdit' : 'repair.aiMessage.edit'),
          onPress: form.turn.press,
          testID: `${TEST_ID}.edit`,
        },
      ]}
      testID={TEST_ID}
    >
      {form.editing ? (
        <TextInput
          label={tn('repair.aiMessage.words')}
          value={form.note}
          onChangeText={form.setNote}
          multiline
          maxLength={AI_MESSAGE_NOTE_MAX}
          testID={`${TEST_ID}.note`}
        />
      ) : (
        <View style={styles.quote}>
          <Text style={styles.words}>{form.text}</Text>
        </View>
      )}
    </DraftCard>
  );
}

const styles = StyleSheet.create({
  // The words as the customer will read them, set apart from what the card says about them.
  quote: { padding: space.md, borderRadius: radius.md, backgroundColor: color.surfaceAlt },
  words: { ...type.bodySm, color: color.text },
});
