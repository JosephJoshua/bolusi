/** Sending a message on: up to five conversations are chosen, found by name. */
import { faceOf } from '@bolusi/device/models/chat/rules';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { conversationsOf } from '@bolusi/device/models/chat/view';
import { chosenTitles, forwardTargets, type ChatNames } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import { useStaffChatPicker } from '@bolusi/modules/screen-kit';
import { CHAT_FORWARD_MAX } from '@bolusi/schemas';
import { Button, ListRow, SearchField, Sheet, Text, color, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { ChatFaceView } from './parts.js';

export function ForwardSheet({
  state,
  names,
  now,
  said,
  onForward,
  onClose,
}: {
  readonly state: ChatState;
  readonly names: ChatNames;
  readonly now: number;
  /** What is being sent on, in one line. */
  readonly said: string;
  readonly onForward: (conversationIds: readonly string[]) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const picker = useStaffChatPicker({
    named: false,
    room: CHAT_FORWARD_MAX,
    onDone: (_, conversationIds) => onForward(conversationIds),
  });
  const { chosen } = picker;
  const targets = forwardTargets(state, names, picker.query, now);
  const conversations = conversationsOf(state);
  const note = picker.peopleMissing
    ? t('auth.chat.forward.need')
    : chosen.size >= CHAT_FORWARD_MAX
      ? t('auth.chat.forward.room', { count: CHAT_FORWARD_MAX })
      : null;
  return (
    <Sheet
      title={t('auth.chat.forward.title')}
      subtitle={said}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      testID="chat-forward"
      footer={
        <View style={styles.foot}>
          {note === null ? null : (
            <Text
              style={[styles.note, picker.peopleMissing ? styles.problem : null]}
              testID="chat-forward-note"
            >
              {note}
            </Text>
          )}
          <Button
            label={
              chosen.size === 0
                ? t('auth.chat.forward.submit')
                : t('auth.chat.forward.count', { count: chosen.size })
            }
            onPress={picker.submit}
            testID="chat-forward-submit"
          />
        </View>
      }
    >
      <SearchField
        value={picker.query}
        onChangeText={picker.setQuery}
        placeholder={t('auth.chat.forward.search')}
        accessibilityLabel={t('auth.chat.forward.search')}
        clearLabel={t('core.action.clearSearch')}
        testID="chat-forward-search"
      />
      <ChosenChats titles={chosenTitles(state, names, chosen, now)} testID="chat-forward-chosen" />
      <View style={styles.list}>
        {targets.length === 0 ? (
          <Text style={styles.empty}>{t('auth.chat.forward.empty')}</Text>
        ) : (
          targets.map((target) => {
            const conversation = conversations.get(target.id);
            return (
              <ListRow
                key={target.id}
                primaryText={target.title}
                secondaryText={target.about ?? undefined}
                leading={
                  <ChatFaceView
                    face={
                      conversation === undefined
                        ? { kind: 'store' }
                        : faceOf(conversation, state.userId, target.title)
                    }
                  />
                }
                checked={chosen.has(target.id)}
                onPress={() => picker.toggle(target.id)}
                testID={`chat-forward-${target.id}`}
              />
            );
          })
        )}
      </View>
    </Sheet>
  );
}

/** Who it goes to, over the list: a search hides the ticked rows, and the button only counts them. */
export function ChosenChats({
  titles,
  testID,
}: {
  readonly titles: string;
  readonly testID: string;
}): React.JSX.Element | null {
  return titles === '' ? null : (
    <Text style={styles.chosen} accessibilityLiveRegion="polite" testID={testID}>
      {t('auth.chat.forward.chosen', { names: titles })}
    </Text>
  );
}

const styles = StyleSheet.create({
  list: { marginHorizontal: -space.lg, paddingTop: space.sm },
  chosen: { ...type.bodySm, color: color.text, paddingTop: space.sm },
  empty: { ...type.body, color: color.textMuted, padding: space.lg, textAlign: 'center' },
  foot: { gap: space.sm },
  note: { ...type.bodySm, color: color.textMuted },
  problem: { color: color.danger },
});
