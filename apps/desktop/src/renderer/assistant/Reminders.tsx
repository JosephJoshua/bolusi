// What Tanya AI tells the person later on the PC (docs/ai.md, "Reminders"): the card that switches
// one on under its answer, the list of them all, and what was told since they last looked.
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
import { DraftCard } from '@bolusi/modules/screen-kit/desktop/draft-card';
import type { ReminderDraft } from '@bolusi/schemas';
import { Banner, Button, IconButton, Section, Spinner, Switch } from '@bolusi/ui-web';
import { Bell, CircleAlert, MessageCircleQuestion, Trash2, WifiOff } from 'lucide-react';

const TEST_ID = 'desktop.assistant';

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
              icon: Bell,
              label: card.action,
              onPress: () => reminders.start(turnId),
              busy: reminders.starting(turnId),
            }
      }
      secondary={
        failed === 'full' && card.action !== null
          ? [{ ...open, testId: `${TEST_ID}.reminderList` }]
          : []
      }
      outcome={
        card.outcome === null
          ? undefined
          : { ...card.outcome, open: card.outcome.listed ? open : undefined }
      }
      testId={`${TEST_ID}.reminderCard`}
    />
  );
}

/** Every reminder of the person's: when each is told, a switch, what it said last, and delete. */
export function Reminders({
  reminders,
  onAsk,
  onOpenTold,
  onRemove,
}: {
  readonly reminders: Reminding;
  readonly onAsk: (question: string) => void;
  readonly onOpenTold: (conversationId: string) => void;
  readonly onRemove: (reminder: AssistantReminder) => void;
}): React.JSX.Element {
  const { state } = reminders.list;
  return (
    <section
      className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 [scrollbar-gutter:stable_both-edges]"
      data-testid={`${TEST_ID}.reminders`}
    >
      <div className="mx-auto flex max-w-[45rem] flex-col gap-4">
        <h2 className="text-heading font-semibold text-text">
          {t('auth.assistant.reminder.title')}
        </h2>
        {state.kind === 'closed' || state.kind === 'loading' ? (
          <p className="flex items-center gap-2 text-small text-text-muted" role="status">
            <Spinner size={14} />
            {t('auth.assistant.reminder.loading')}
          </p>
        ) : state.kind !== 'listed' ? (
          <Banner
            tone={state.kind === 'offline' ? 'warning' : 'danger'}
            icon={state.kind === 'offline' ? WifiOff : CircleAlert}
            message={assistantFailure(state.kind)}
          />
        ) : state.items.length === 0 ? (
          <div className="flex flex-col gap-3" data-testid={`${TEST_ID}.remindersEmpty`}>
            <div>
              <p className="text-body font-semibold text-text">
                {t('auth.assistant.reminder.empty')}
              </p>
              <p className="text-body text-text-muted">{t('auth.assistant.reminder.emptyHint')}</p>
            </div>
            <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
              {REMINDER_EXAMPLES.map((example) => (
                <li key={example.id}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-body text-text hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    onClick={() => onAsk(example.question())}
                    data-testid={`${TEST_ID}.reminderExample`}
                  >
                    <MessageCircleQuestion
                      size={18}
                      className="shrink-0 text-primary"
                      aria-hidden
                    />
                    {example.question()}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            <ul className="flex flex-col divide-y divide-border">
              {state.items.map((one) => (
                <ReminderRow
                  key={one.id}
                  reminder={one}
                  reminders={reminders}
                  onOpenTold={onOpenTold}
                  onRemove={() => onRemove(one)}
                />
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

function ReminderRow({
  reminder,
  reminders,
  onOpenTold,
  onRemove,
}: {
  readonly reminder: AssistantReminder;
  readonly reminders: Reminding;
  readonly onOpenTold: (conversationId: string) => void;
  readonly onRemove: () => void;
}): React.JSX.Element {
  const { last } = reminder;
  const failed = reminders.failed(reminder.id);
  const about = [reminder.next, reminder.place].filter((one) => one !== null).join(' · ');
  return (
    <li className="flex items-start gap-3 py-4" data-testid={`${TEST_ID}.reminder`}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {reminder.over ? (
          <>
            <p className="break-words text-body font-semibold text-text">{reminder.title}</p>
            <p className="break-words text-small text-text-muted">{reminder.when}</p>
          </>
        ) : (
          <Switch
            label={reminder.title}
            emphasis
            caption={reminder.when}
            checked={reminder.active}
            onChange={(active) => reminders.switchTo(reminder.id, active)}
            testId={`${TEST_ID}.reminderSwitch`}
          />
        )}
        {/* Beside the facts however long they are, and never pushing them down. */}
        <div className="flex items-start justify-between gap-x-4">
          <p className="min-w-0 break-words text-small text-text-muted">{about}</p>
          {last === null ? null : (
            <Button
              className="-my-2 shrink-0"
              variant="text"
              edge="end"
              icon={Bell}
              label={last.said}
              aria-label={t('auth.assistant.reminder.latestOne', { title: reminder.title })}
              onClick={() => onOpenTold(last.conversationId)}
              data-testid={`${TEST_ID}.reminderLast`}
            />
          )}
        </div>
        {failed === null ? null : (
          <p className="text-small text-danger" role="status">
            {reminderFailure(failed)}
          </p>
        )}
      </div>
      <IconButton
        icon={Trash2}
        size="sm"
        label={t('auth.assistant.reminder.deleteOne', { title: reminder.title })}
        onClick={onRemove}
        data-testid={`${TEST_ID}.reminderDelete`}
      />
    </li>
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
    <Section title={t('auth.assistant.reminder.news')} testId={`${TEST_ID}.news`}>
      <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
        {news.map((one) =>
          one.last === null ? null : (
            <li key={one.id}>
              <button
                type="button"
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                onClick={() => onOpen(one.last?.conversationId ?? '')}
                data-testid={`${TEST_ID}.newsItem`}
              >
                <Bell size={18} className="shrink-0 text-primary" aria-hidden />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="break-words text-body font-semibold text-text">{one.title}</span>
                  <span className="text-small text-text-muted">{one.last.when}</span>
                </span>
              </button>
            </li>
          ),
        )}
      </ul>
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
    <div className="flex items-start gap-3" data-testid={`${TEST_ID}.reminded`}>
      <Bell size={18} className="mt-1 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0">
        <h2 className="break-words text-heading font-semibold text-text">{title}</h2>
        <p className="text-small text-text-muted">
          {`${t('auth.assistant.reminder.one')} · ${at}`}
        </p>
      </div>
    </div>
  );
}
