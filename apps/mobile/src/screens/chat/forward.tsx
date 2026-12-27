/** Sending a message on: up to five conversations are chosen, found by name. */
import type { ChatState } from '@bolusi/device/models/chat/state';
import {
  chosenTitles,
  forwardTargets,
  type ChatNames,
  type ChatTarget,
} from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import { useStaffChatPicker, type StaffChatPicker } from '@bolusi/modules/screen-kit';
import { CHAT_FORWARD_MAX } from '@bolusi/schemas';
import { Button, ListRow, SearchField, Section, Sheet, Text, color, space, type } from '@bolusi/ui';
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
          <ChosenChats
            titles={chosenTitles(state, names, chosen, now)}
            testID="chat-forward-chosen"
          />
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
      <TargetList state={state} names={names} now={now} picker={picker} testID="chat-forward" />
    </Sheet>
  );
}

/** The chats, then the colleagues without one, that can be ticked; a search narrows both. */
export function TargetList({
  state,
  names,
  now,
  picker,
  testID,
}: {
  readonly state: ChatState;
  readonly names: ChatNames;
  readonly now: number;
  readonly picker: StaffChatPicker;
  readonly testID: string;
}): React.JSX.Element {
  const { chats, people } = forwardTargets(state, names, picker.query, now);
  const row = (target: ChatTarget): React.JSX.Element => (
    <ListRow
      key={target.id}
      primaryText={target.title}
      secondaryText={target.about ?? undefined}
      leading={<ChatFaceView face={target.face} />}
      checked={picker.chosen.has(target.id)}
      onPress={() => picker.toggle(target.id)}
      testID={`${testID}-${target.id}`}
    />
  );
  return (
    <>
      {chats.length === 0 ? null : <View style={styles.list}>{chats.map(row)}</View>}
      {people.length === 0 ? null : (
        <Section
          title={t('auth.chat.forward.people')}
          first={chats.length === 0}
          testID={`${testID}-people`}
        >
          <View style={styles.bleed}>{people.map(row)}</View>
        </Section>
      )}
      {chats.length + people.length === 0 ? (
        <Text style={styles.empty}>{t('auth.chat.forward.empty')}</Text>
      ) : null}
    </>
  );
}

/** Who it goes to, over the button: scrolling and a search hide the ticked rows, and the button only counts them. */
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
  bleed: { marginHorizontal: -space.lg },
  chosen: { ...type.bodySm, color: color.text },
  empty: { ...type.body, color: color.textMuted, padding: space.lg, textAlign: 'center' },
  foot: { gap: space.sm },
  note: { ...type.bodySm, color: color.textMuted },
  problem: { color: color.danger },
});
