/**
 * Choosing who to write to (product-scope.md, "Internal chat"): one person for a chat, or several
 * for a new group or to add to one. Everyone in the business is listed by name with their store.
 */
import { pickPeople, type ChatPick } from '@bolusi/device/models/chat/rules';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { t } from '@bolusi/i18n';
import { CHAT_GROUP_MEMBERS_MAX, CHAT_TITLE_MAX } from '@bolusi/schemas';
import {
  AppShell,
  Avatar,
  Banner,
  Button,
  Icon,
  List,
  ListRow,
  SearchField,
  TextInput,
  color,
  radius,
  size,
  space,
  type ListState,
} from '@bolusi/ui';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

export type ChatPeopleMode =
  /** One person, opened at once; "Grup baru" leads the list. */
  | {
      readonly kind: 'pick';
      readonly onPerson: (userId: string) => void;
      readonly onGroup: () => void;
    }
  /** A name and at least one person. */
  | {
      readonly kind: 'group';
      readonly onCreate: (title: string, userIds: readonly string[]) => void;
    }
  /** More people for a group that exists; its present members are left out. */
  | {
      readonly kind: 'add';
      readonly members: ReadonlySet<string>;
      readonly onAdd: (userIds: readonly string[]) => void;
    };

export interface ChatPeopleProps {
  readonly state: ChatState;
  readonly mode: ChatPeopleMode;
  readonly onBack: () => void;
}

const NOBODY: ReadonlySet<string> = new Set();

export function ChatPeople({ state, mode, onBack }: ChatPeopleProps): React.JSX.Element {
  const [query, setQuery] = useState('');
  const [title, setTitle] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NOBODY);
  const [problem, setProblem] = useState<string | null>(null);
  const [nameMissing, setNameMissing] = useState(false);
  const without = mode.kind === 'add' ? mode.members : NOBODY;
  const people = useMemo(() => pickPeople(state, query, without), [state, query, without]);
  const room = CHAT_GROUP_MEMBERS_MAX - 1 - without.size;

  const toggle = useCallback(
    (userId: string) => {
      setProblem(null);
      setChosen((was) => {
        const next = new Set(was);
        if (next.has(userId)) next.delete(userId);
        else if (next.size < room) next.add(userId);
        return next;
      });
    },
    [room],
  );

  const onPerson = mode.kind === 'pick' ? mode.onPerson : toggle;
  const many = mode.kind !== 'pick';
  const renderRow = useCallback(
    (pick: ChatPick) => (
      <View style={styles.bleed}>
        <ListRow
          primaryText={pick.name}
          secondaryText={pick.stores === '' ? undefined : pick.stores}
          leading={<Avatar userId={pick.userId} initials={pick.initials} size="row" />}
          onPress={() => onPerson(pick.userId)}
          {...(many ? { checked: chosen.has(pick.userId) } : {})}
          testID={`chat-person-${pick.userId}`}
        />
      </View>
    ),
    [chosen, many, onPerson],
  );

  const list: ListState<ChatPick> =
    people.length === 0
      ? { kind: 'empty', empty: { title: t('auth.chat.pick.empty') } }
      : { kind: 'ready', items: people };

  const action = mode.kind === 'group' ? t('auth.chat.group.create') : t('auth.chat.group.add');
  const submit = (): void => {
    if (mode.kind === 'group') {
      if (title.trim() === '') setNameMissing(true);
      else if (chosen.size === 0) setProblem(t('auth.chat.group.needPeople'));
      else mode.onCreate(title, [...chosen]);
    } else if (mode.kind === 'add') {
      if (chosen.size === 0) setProblem(t('auth.chat.group.needPeople'));
      else mode.onAdd([...chosen]);
    }
  };

  return (
    <AppShell
      title={
        mode.kind === 'pick'
          ? t('auth.chat.pick.title')
          : mode.kind === 'group'
            ? t('auth.chat.group.title')
            : t('auth.chat.group.add')
      }
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="chat-people-no-avatar" />}
      banner={
        problem === null ? undefined : (
          <Banner variant="danger" message={problem} testID="chat-people-problem" />
        )
      }
      bottomAction={
        mode.kind === 'pick' ? undefined : (
          <Button
            label={
              chosen.size === 0
                ? action
                : `${action} (${t('auth.chat.members', { count: chosen.size })})`
            }
            onPress={submit}
            testID="chat-people-submit"
          />
        )
      }
      testID={`chat-people-${mode.kind}`}
    >
      <List
        state={list}
        renderRow={renderRow}
        keyExtractor={keyOf}
        edgeToEdge
        header={
          <View style={styles.head}>
            {mode.kind === 'group' ? (
              <TextInput
                label={t('auth.chat.group.name')}
                value={title}
                onChangeText={(text) => {
                  setNameMissing(false);
                  setTitle(text);
                }}
                errorMessage={nameMissing ? t('auth.chat.group.needName') : undefined}
                placeholder={t('auth.chat.group.namePlaceholder')}
                maxLength={CHAT_TITLE_MAX}
                autoCapitalize="words"
                testID="chat-group-name"
              />
            ) : null}
            <SearchField
              value={query}
              onChangeText={setQuery}
              placeholder={t('auth.chat.pick.search')}
              accessibilityLabel={t('auth.chat.pick.search')}
              clearLabel={t('core.action.clearSearch')}
              testID="chat-people-search"
            />
            {mode.kind === 'pick' && query.trim() === '' ? (
              <View style={styles.bleed}>
                <ListRow
                  primaryText={t('auth.chat.newGroup')}
                  leading={
                    <View style={styles.groupIcon}>
                      <Icon name="staff" size={size.iconInline} color={color.primary} />
                    </View>
                  }
                  onPress={mode.onGroup}
                  testID="chat-new-group"
                />
              </View>
            ) : null}
          </View>
        }
        testID="chat-people-list"
      />
    </AppShell>
  );
}

const keyOf = (pick: ChatPick): string => pick.userId;

const styles = StyleSheet.create({
  head: { gap: space.md, paddingBottom: space.sm },
  bleed: { marginHorizontal: -space.lg },
  groupIcon: {
    width: size.avatarRow,
    height: size.avatarRow,
    borderRadius: radius.full,
    backgroundColor: color.infoBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
