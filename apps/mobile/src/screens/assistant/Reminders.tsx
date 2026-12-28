/**
 * What Tanya AI tells the person later on the phone (docs/ai.md, "Reminders"): the card that
 * switches one on under its answer, the list of them all, and what was told since they last looked.
 */
import type { ChartsFailure, ReminderRefusal } from '@bolusi/device/bootstrap/ai-transport';
import { assistantFailure } from '@bolusi/device/models/assistant/model';
import {
  REMINDER_EXAMPLES,
  reminderCard,
  reminderFailure,
  type AssistantReminder,
} from '@bolusi/device/models/assistant/reminders';
import { t } from '@bolusi/i18n';
import type { ChatReminders, DraftEnd } from '@bolusi/modules/screen-kit';
import { DraftCard } from '@bolusi/modules/screen-kit/screens/draft-card';
import type { ReminderDraft } from '@bolusi/schemas';
import {
  Banner,
  bleedMargins,
  bleedPadding,
  border,
  color,
  EmptyState,
  Icon,
  radius,
  Rows,
  Section,
  size,
  space,
  SwitchRow,
  Text,
  TextButton,
  touch,
  type,
  useBleed,
} from '@bolusi/ui';
import { useEffect } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

export type Reminding = ChatReminders<AssistantReminder, ChartsFailure, ReminderRefusal>;

/** A reminder filled in from the person's words: on once they press its button. */
export function ReminderDraftCard({
  draft,
  turnId,
  corrected,
  reminders,
}: {
  readonly draft: ReminderDraft;
  readonly turnId: string;
  readonly corrected: DraftEnd | undefined;
  readonly reminders: Reminding;
}): React.JSX.Element {
  const card = reminderCard(draft, reminders.of(turnId), corrected, Date.now());
  const failed = reminders.failed(turnId);
  const open = { label: t('auth.assistant.reminder.open'), onPress: reminders.list.open };
  return (
    <DraftCard
      title={card.title}
      headline={card.headline}
      lines={card.lines}
      place={card.place}
      warning={failed === null || card.action === null ? null : reminderFailure(failed)}
      primary={
        card.action === null
          ? undefined
          : {
              label: card.action,
              onPress: () => reminders.start(turnId),
              busy: reminders.starting(turnId),
            }
      }
      secondary={
        failed === 'full' && card.action !== null
          ? [{ ...open, testID: 'assistant-reminder-list' }]
          : []
      }
      outcome={
        card.outcome === null
          ? undefined
          : { ...card.outcome, open: card.outcome.listed ? open : undefined }
      }
      testID="assistant-reminder-card"
    />
  );
}

/** Every reminder of the person's: when each is told, a switch, what it said last, and delete. */
export function ReminderList({
  reminders,
  opening,
  onAsk,
  onOpenTold,
  onRemove,
}: {
  readonly reminders: Reminding;
  /** The conversation on its way. */
  readonly opening: string | null;
  readonly onAsk: (question: string) => void;
  readonly onOpenTold: (conversationId: string) => void;
  readonly onRemove: (reminder: AssistantReminder) => void;
}): React.JSX.Element {
  const { state } = reminders.list;
  const bleed = useBleed();
  return (
    <ScrollView
      style={[styles.scroll, bleedMargins(bleed)]}
      contentContainerStyle={[styles.page, bleedPadding(bleed)]}
      testID="assistant-reminders"
    >
      {state.kind === 'closed' || state.kind === 'loading' ? (
        <View style={styles.loading}>
          <ActivityIndicator size="small" color={color.primary} />
          <Text style={styles.muted}>{t('auth.assistant.reminder.loading')}</Text>
        </View>
      ) : state.kind !== 'listed' ? (
        <Banner
          variant={state.kind === 'offline' ? 'warning' : 'danger'}
          message={assistantFailure(state.kind)}
        />
      ) : state.items.length === 0 ? (
        <>
          <EmptyState
            title={t('auth.assistant.reminder.empty')}
            hint={t('auth.assistant.reminder.emptyHint')}
            testID="assistant-reminders-empty"
          />
          <Rows style={styles.card}>
            {REMINDER_EXAMPLES.map((example) => (
              <Pressable
                key={example.id}
                accessibilityRole="button"
                onPress={() => onAsk(example.question())}
                style={({ pressed }) => [styles.tap, pressed ? styles.pressed : null]}
                testID={`assistant-reminder-example-${example.id}`}
              >
                <Icon name="ask" size={size.iconInline} color={color.primary} />
                <Text style={styles.tapText}>{example.question()}</Text>
              </Pressable>
            ))}
          </Rows>
        </>
      ) : (
        <>
          <Rows>
            {state.items.map((one) => (
              <ReminderRow
                key={one.id}
                reminder={one}
                reminders={reminders}
                opening={opening !== null && opening === one.last?.conversationId}
                onOpenTold={onOpenTold}
                onRemove={() => onRemove(one)}
              />
            ))}
          </Rows>
        </>
      )}
    </ScrollView>
  );
}

interface OneReminder {
  readonly reminder: AssistantReminder;
  readonly reminders: Reminding;
}

/** Its title and when it is told, with its switch; one that is over has none. */
function ReminderSwitch({
  reminder,
  reminders,
  when = reminder.when,
}: OneReminder & { readonly when?: string }): React.JSX.Element {
  return reminder.over ? (
    <View>
      <Text style={styles.title}>{reminder.title}</Text>
      <Text style={styles.fact}>{reminder.when}</Text>
    </View>
  ) : (
    <SwitchRow
      label={reminder.title}
      emphasis
      caption={when}
      value={reminder.active}
      onValueChange={(active) => reminders.switchTo(reminder.id, active)}
      testID="assistant-reminder-switch"
    />
  );
}

function SwitchFailure({ reminder, reminders }: OneReminder): React.JSX.Element | null {
  const failed = reminders.failed(reminder.id);
  return failed === null ? null : (
    <Text style={styles.failed} accessibilityLiveRegion="polite">
      {reminderFailure(failed)}
    </Text>
  );
}

/** A reminder an answer switched, as it is now: switching it back is one tap. */
export function SwitchedReminder({
  id,
  reminders,
}: {
  readonly id: string;
  readonly reminders: Reminding;
}): React.JSX.Element | null {
  const { refresh } = reminders;
  useEffect(refresh, [refresh]);
  const reminder = reminders.one(id);
  return reminder === null ? null : (
    <View style={[styles.card, styles.switched]} testID="assistant-switched">
      <ReminderSwitch
        reminder={reminder}
        reminders={reminders}
        when={`${t(`auth.assistant.reminder.${reminder.active ? 'on' : 'off'}`)} · ${reminder.when}`}
      />
      <SwitchFailure reminder={reminder} reminders={reminders} />
    </View>
  );
}

function ReminderRow({
  reminder,
  reminders,
  opening,
  onOpenTold,
  onRemove,
}: {
  readonly reminder: AssistantReminder;
  readonly reminders: Reminding;
  readonly opening: boolean;
  readonly onOpenTold: (conversationId: string) => void;
  readonly onRemove: () => void;
}): React.JSX.Element {
  const { last } = reminder;
  const about = [reminder.next, reminder.place].filter((one) => one !== null);
  return (
    <View style={styles.row} testID="assistant-reminder">
      <ReminderSwitch reminder={reminder} reminders={reminders} />
      <View style={styles.under}>
        <View style={styles.facts}>
          {about.map((line) => (
            <Text key={line} style={styles.fact}>
              {line}
            </Text>
          ))}
          <SwitchFailure reminder={reminder} reminders={reminders} />
          {last === null ? null : (
            <TextButton
              label={last.said}
              accessibilityLabel={t('auth.assistant.reminder.latestOne', { title: reminder.title })}
              onPress={() => onOpenTold(last.conversationId)}
              disabled={opening}
              edge="start"
              testID="assistant-reminder-last"
            />
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('auth.assistant.reminder.deleteOne', { title: reminder.title })}
          onPress={onRemove}
          style={({ pressed }) => [styles.remove, pressed ? styles.pressed : null]}
          testID="assistant-reminder-delete"
        >
          <Icon name="discard" size={size.iconInline} color={color.textMuted} />
        </Pressable>
      </View>
    </View>
  );
}

/** "Kabar untuk Anda": what was told since the person last looked, each a tap from its words. */
export function ReminderNews({
  news,
  onOpen,
}: {
  readonly news: readonly AssistantReminder[];
  readonly onOpen: (conversationId: string) => void;
}): React.JSX.Element | null {
  if (news.length === 0) return null;
  return (
    <Section title={t('auth.assistant.reminder.news')} testID="assistant-news">
      <Rows style={styles.card}>
        {news.map(({ id, title, last }) => (
          <Pressable
            key={id}
            accessibilityRole="button"
            onPress={() => {
              if (last !== null) onOpen(last.conversationId);
            }}
            style={({ pressed }) => [styles.tap, pressed ? styles.pressed : null]}
            testID="assistant-news-item"
          >
            <Icon name="notifications" size={size.iconInline} color={color.primary} />
            <View style={styles.tapWords}>
              <Text style={styles.newsTitle}>{title}</Text>
              <Text style={styles.muted}>{last?.when}</Text>
            </View>
          </Pressable>
        ))}
      </Rows>
    </Section>
  );
}

/** Heads what a reminder said by itself, in place of a question. */
export function ReminderHeading({
  title,
  at,
}: {
  readonly title: string;
  readonly at: string;
}): React.JSX.Element {
  return (
    <View style={styles.heading} testID="assistant-reminded">
      <View style={styles.headingMark}>
        <Icon name="notifications" size={size.iconInline} color={color.primary} />
      </View>
      <View style={styles.tapWords}>
        <Text style={styles.headingTitle} accessibilityRole="header">
          {title}
        </Text>
        <Text style={styles.muted}>{`${t('auth.assistant.reminder.one')} · ${at}`}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // To the shell's lines, its room inside, as the conversation scrolls.
  scroll: { flex: 1, marginVertical: -space.lg },
  page: {
    paddingTop: space.lg + space.md,
    paddingBottom: space.lg * 2,
    gap: space.md,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  loading: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: touch.min },
  muted: { ...type.bodySm, color: color.textMuted },
  card: {
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
    overflow: 'hidden',
  },
  switched: { paddingHorizontal: space.md, paddingVertical: space.xs },
  tap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: touch.min,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
  },
  tapWords: { flex: 1, gap: 2 },
  tapText: { ...type.bodySm, color: color.text, flex: 1 },
  newsTitle: { ...type.bodyBold, color: color.text },
  pressed: { opacity: 0.6 },
  row: { paddingVertical: space.sm },
  title: { ...type.bodySm, color: color.text, fontWeight: '700' },
  failed: { ...type.bodySm, color: color.danger },
  under: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  facts: { flex: 1, alignSelf: 'flex-start', alignItems: 'flex-start' },
  fact: { ...type.caption, color: color.textMuted },
  remove: {
    width: touch.min,
    height: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: -(touch.min - size.iconInline) / 2,
    // Always under the switch, level with the caption, over the row's own room: it adds no height.
    marginTop: -(type.caption.lineHeight + space.sm),
    marginBottom: -space.sm,
  },
  heading: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  headingMark: { height: type.heading.lineHeight, justifyContent: 'center' },
  headingTitle: { ...type.heading, color: color.text },
});
