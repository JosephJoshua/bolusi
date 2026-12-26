/**
 * What a chat is: who it is with one to one (what they do and where), and who is in a group or a
 * store's chat (product-scope.md, "Internal chat"). Anyone in a group adds
 * people and may leave; its admins rename it, take people out, and name other admins or take that
 * back. A store's chat is whoever
 * works there, so it has nothing to change.
 */
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import {
  faceOf,
  memberRows,
  namesOf,
  groupAllows,
  memberSteps,
  peerOf,
  runsGroup,
  type ChatMemberRow,
  type ChatMemberStep,
} from '@bolusi/device/models/chat/rules';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { conversationsOf } from '@bolusi/device/models/chat/view';
import { conversationSubtitle, conversationTitle } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import { CHAT_TITLE_MAX } from '@bolusi/schemas';
import {
  AppShell,
  Avatar,
  Button,
  ButtonRow,
  Chip,
  ConfirmSheet,
  Fact,
  FactGrid,
  Icon,
  ListRow,
  Sheet,
  SwitchRow,
  Text,
  TextButton,
  TextInput,
  color,
  size,
  space,
  type,
  type IconName,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ChatFaceView } from './parts.js';

const STEP = {
  makeAdmin: { label: 'auth.chat.group.makeAdmin', icon: 'limits' },
  takeAdmin: { label: 'auth.chat.group.takeAdmin', icon: 'limitsOff' },
  remove: { label: 'auth.chat.group.remove', icon: 'leave' },
} as const satisfies Record<ChatMemberStep, { label: string; icon: IconName }>;

export interface ChatInfoProps {
  readonly controller: ChatController;
  readonly state: ChatState;
  readonly conversationId: string;
  readonly onBack: () => void;
  readonly onAdd: () => void;
  /** Opens the photos, videos and files of this conversation. */
  readonly onMedia: () => void;
  /** After leaving the group: back to the list of conversations. */
  readonly onLeft: () => void;
}

export function ChatInfo({
  controller,
  state,
  conversationId,
  onBack,
  onAdd,
  onMedia,
  onLeft,
}: ChatInfoProps): React.JSX.Element | null {
  const conversation = conversationsOf(state).get(conversationId);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ChatMemberRow | null>(null);
  const [choosing, setChoosing] = useState<ChatMemberRow | null>(null);
  const [leaving, setLeaving] = useState(false);
  if (conversation === undefined) return null;
  const names = namesOf(state);
  const title = conversationTitle(conversation, state.userId, names);
  const group = conversation.kind === 'group';
  const runs = runsGroup(conversation, state.userId);
  const canAdd = groupAllows(conversation, state.userId, 'add');
  const canLeave = groupAllows(conversation, state.userId, 'leave');
  const rows = memberRows(state, conversation);
  const direct = conversation.kind === 'direct';
  const peer = peerOf(state, conversation);

  const take = (row: ChatMemberRow, step: ChatMemberStep): void => {
    setChoosing(null);
    if (step === 'remove') setRemoving(row);
    else controller.setAdmin(conversationId, row.userId, step === 'makeAdmin');
  };

  return (
    <AppShell
      title={group ? t('auth.chat.group.info') : direct ? t('auth.chat.kept.info') : title}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="chat-info-no-avatar" />}
      scrollable
      overlay={
        removing !== null ? (
          <ConfirmSheet
            title={t('auth.chat.group.removeConfirm.title', { name: removing.name })}
            message={t('auth.chat.group.removeConfirm.body', { name: removing.name })}
            confirmLabel={t('auth.chat.group.removeConfirm.confirm')}
            tone="destructive"
            onConfirm={() => {
              controller.removeMember(conversationId, removing.userId);
              setRemoving(null);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setRemoving(null)}
            testID="chat-remove-confirm"
          />
        ) : choosing !== null ? (
          <Sheet
            title={choosing.name}
            closeLabel={t('core.action.close')}
            onClose={() => setChoosing(null)}
            testID="chat-member-steps"
          >
            <View style={styles.steps}>
              {memberSteps(conversation, state.userId, choosing.userId).map((step) => (
                <ListRow
                  key={step}
                  primaryText={t(STEP[step].label)}
                  leading={
                    <Icon
                      name={STEP[step].icon}
                      size={size.iconInline}
                      color={step === 'remove' ? color.danger : color.text}
                    />
                  }
                  danger={step === 'remove'}
                  onPress={() => take(choosing, step)}
                  testID={`chat-member-step-${step}`}
                />
              ))}
            </View>
          </Sheet>
        ) : leaving ? (
          <ConfirmSheet
            title={t('auth.chat.group.leaveConfirm.title')}
            message={t('auth.chat.group.leaveConfirm.body')}
            confirmLabel={t('auth.chat.group.leaveConfirm.confirm')}
            tone="destructive"
            onConfirm={() => {
              controller.removeMember(conversationId, state.userId);
              setLeaving(false);
              onLeft();
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setLeaving(false)}
            testID="chat-leave-confirm"
          />
        ) : undefined
      }
      testID="chat-info-screen"
    >
      <View style={styles.page}>
        {renaming === null ? (
          <View style={styles.head}>
            <ChatFaceView face={faceOf(conversation, state.userId, title)} />
            <View style={styles.headWords}>
              <Text style={styles.title} accessibilityRole="header">
                {title}
              </Text>
              {direct ? null : (
                <Text style={styles.quiet}>{conversationSubtitle(conversation)}</Text>
              )}
            </View>
            {runs ? (
              <TextButton
                label={t('auth.chat.group.rename')}
                icon="edit"
                onPress={() => setRenaming(title)}
                edge="end"
                testID="chat-rename"
              />
            ) : null}
          </View>
        ) : (
          <View style={styles.rename}>
            <TextInput
              label={t('auth.chat.group.name')}
              value={renaming}
              onChangeText={setRenaming}
              maxLength={CHAT_TITLE_MAX}
              autoFocus
              autoCapitalize="words"
              testID="chat-rename-field"
            />
            <ButtonRow>
              <Button
                label={t('core.action.undo')}
                variant="secondary"
                size="compact"
                onPress={() => setRenaming(null)}
                testID="chat-rename-cancel"
              />
              <Button
                label={t('core.action.save')}
                size="compact"
                disabled={renaming.trim() === '' || renaming.trim() === title}
                onPress={() => {
                  controller.renameGroup(conversationId, renaming);
                  setRenaming(null);
                }}
                testID="chat-rename-save"
              />
            </ButtonRow>
          </View>
        )}

        {peer === null || (peer.roles === '' && peer.stores === '') ? null : (
          <FactGrid>
            {peer.roles === '' ? null : (
              <Fact label={t('auth.chat.group.role')} value={peer.roles} testID="chat-info-role" />
            )}
            {peer.stores === '' ? null : (
              <Fact
                label={t('auth.chat.group.place')}
                value={peer.stores}
                testID="chat-info-stores"
              />
            )}
          </FactGrid>
        )}

        <View style={styles.rows}>
          <ListRow
            primaryText={t('auth.chat.kept.open')}
            leading={<Icon name="photos" size={size.iconInline} color={color.text} />}
            onPress={onMedia}
            showChevron
            testID="chat-media-open"
          />
        </View>
        <View>
          <SwitchRow
            label={t('auth.chat.mute.switch')}
            caption={t('auth.chat.mute.note')}
            value={conversation.muted}
            onValueChange={(muted) => controller.mute(conversationId, muted)}
            testID="chat-mute"
          />
        </View>
        {direct ? null : (
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                {t('auth.chat.group.people')}
              </Text>
              {canAdd ? (
                <TextButton
                  label={t('auth.chat.group.add')}
                  icon="add"
                  onPress={onAdd}
                  edge="end"
                  testID="chat-add"
                />
              ) : null}
            </View>
            <View style={styles.rows}>
              {rows.map((row) => (
                <ListRow
                  key={row.userId}
                  primaryText={row.me ? `${row.name} (${t('auth.chat.you')})` : row.name}
                  secondaryText={row.about ?? (row.stores === '' ? undefined : row.stores)}
                  leading={<Avatar userId={row.userId} initials={row.initials} size="row" />}
                  trailing={
                    row.admin ? (
                      <Chip label={t('auth.chat.group.admin')} icon="limits" tone="neutral" />
                    ) : undefined
                  }
                  {...(memberSteps(conversation, state.userId, row.userId).length === 0
                    ? {}
                    : { onPress: () => setChoosing(row), showChevron: true })}
                  testID={`chat-member-${row.userId}`}
                />
              ))}
            </View>
          </View>
        )}

        {canLeave ? (
          <TextButton
            label={t('auth.chat.group.leave')}
            icon="leave"
            tone="danger"
            onPress={() => setLeaving(true)}
            edge="start"
            testID="chat-leave"
          />
        ) : null}
      </View>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.lg, paddingBottom: space.xl },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  headWords: { flex: 1 },
  title: { ...type.heading, color: color.text },
  quiet: { ...type.bodySm, color: color.textMuted },
  rename: { gap: space.md },
  section: { gap: space.xs },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitle: { ...type.bodyBold, color: color.text },
  steps: { marginHorizontal: -space.lg },
  rows: { marginHorizontal: -space.lg },
});
