/**
 * The card a piece of work Tanya AI filled in stands on in the chat (phone): what it is, what it
 * holds, and its one next step. Once saved it says so in place, with the way to the record.
 */
import {
  border,
  Button,
  color,
  Icon,
  radius,
  size,
  space,
  Text,
  TextButton,
  type,
  type IconName,
} from '@bolusi/ui';
import { useContext, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { t } from '@bolusi/i18n';

import { DraftDropContext, DraftPlaceContext, useDraftTitle } from '../draft-drop.js';
import type { DraftLine } from '../draft.js';
import { UnreadFields, useHasUnread } from '../unread-fields.js';
import { ActionErrorBanner } from './views.js';

export interface DraftAction {
  readonly label: string;
  readonly onPress: () => void;
}

export interface DraftCardProps {
  /** "Biaya toko · belum disimpan". */
  readonly title: string;
  /** The one thing it is about, large; null while its fields are open instead. */
  readonly headline: string | null;
  /** The headline is the amount being decided: larger than a name. */
  readonly amount?: boolean | undefined;
  readonly lines: readonly DraftLine[];
  /** The store it is for. */
  readonly place?: string | undefined;
  /** Beside the words: the receipt photo. */
  readonly aside?: ReactNode;
  /** The open fields, or words written for someone else. */
  readonly children?: ReactNode;
  /** What to look at: words, or what it is about and then each thing on its own line. */
  readonly warning?:
    string | { readonly said: string; readonly items: readonly string[] } | null | undefined;
  readonly errorCode?: string | null | undefined;
  readonly onClearError?: (() => void) | undefined;
  /** What still stops the button, said over it. */
  readonly hint?: string | null | undefined;
  /** The hint is something to see to first, not only what the button does. */
  readonly hintWarns?: boolean | undefined;
  readonly primary?:
    | (DraftAction & {
        readonly disabled?: boolean | undefined;
        readonly busy?: boolean | undefined;
      })
    | undefined;
  readonly secondary?: readonly (DraftAction & { readonly testID: string })[] | undefined;
  /** Nothing is left to do: what became of it, and where to see it. */
  readonly outcome?:
    | {
        readonly said: string;
        readonly tone: 'success' | 'warning' | 'muted';
        readonly open?: DraftAction | undefined;
      }
    | undefined;
  readonly testID: string;
}

const OUTCOME: Readonly<
  Record<'success' | 'warning' | 'muted', { readonly icon: IconName; readonly color: string }>
> = {
  success: { icon: 'check', color: color.success },
  warning: { icon: 'pending', color: color.warning },
  muted: { icon: 'remove', color: color.textMuted },
};

/** Something to look at, marked, with what it is about under it. */
export function Warned({
  said,
  items = [],
}: {
  readonly said: string;
  readonly items?: readonly string[] | undefined;
}): React.JSX.Element {
  return (
    <View style={styles.said}>
      <View style={styles.mark}>
        <Icon name="warning" size={size.iconChip} color={color.warning} />
      </View>
      <View style={styles.warned}>
        <Text style={styles.warning}>{said}</Text>
        {items.map((item) => (
          <Text key={item} style={styles.line}>
            {item}
          </Text>
        ))}
      </View>
    </View>
  );
}

export function DraftCard(props: DraftCardProps): React.JSX.Element {
  return (
    <UnreadFields>
      <DraftFrame {...props} />
    </UnreadFields>
  );
}

function DraftFrame({
  title,
  headline,
  amount = false,
  lines,
  place,
  aside,
  children,
  warning = null,
  errorCode = null,
  onClearError,
  hint = null,
  hintWarns = false,
  primary,
  secondary = [],
  outcome,
  testID,
}: DraftCardProps): React.JSX.Element {
  const unread = useHasUnread();
  const warned = typeof warning === 'string' ? { said: warning, items: [] } : warning;
  const drop = useContext(DraftDropContext);
  const after = useContext(DraftPlaceContext).at > 1;
  const named = useDraftTitle(title);
  // Until it is saved, or being saved, it can be let go of.
  const droppable =
    drop !== null && primary !== undefined && primary.busy !== true && outcome === undefined;
  return (
    <View style={styles.card} testID={testID}>
      <View style={styles.top}>
        <View style={styles.words}>
          <Text style={styles.title}>{named}</Text>
          {headline === null ? null : (
            <Text style={amount ? styles.amount : styles.headline}>{headline}</Text>
          )}
          {lines.map((line, i) =>
            typeof line === 'string' ? (
              <Text key={i} style={styles.line}>
                {line}
              </Text>
            ) : line.tone === 'muted' ? (
              <Text key={i} style={styles.place}>
                {line.said}
              </Text>
            ) : (
              <Warned key={i} said={line.said} />
            ),
          )}
          {place === undefined ? null : <Text style={styles.place}>{place}</Text>}
        </View>
        {aside === undefined || aside === null ? null : <View style={styles.aside}>{aside}</View>}
      </View>
      {children}
      {warned === null ? null : (
        <View accessibilityLiveRegion="polite">
          <Warned {...warned} />
        </View>
      )}
      {onClearError === undefined ? null : (
        <ActionErrorBanner
          errorCode={errorCode}
          onDismiss={onClearError}
          testID={`${testID}.error`}
        />
      )}
      {outcome === undefined ? null : (
        <View style={styles.done} accessibilityLiveRegion="polite" testID={`${testID}.outcome`}>
          <Icon
            name={OUTCOME[outcome.tone].icon}
            size={size.iconInline}
            color={OUTCOME[outcome.tone].color}
          />
          <Text style={[styles.outcome, { color: OUTCOME[outcome.tone].color }]}>
            {outcome.said}
          </Text>
          {outcome.open === undefined ? null : (
            <TextButton
              label={outcome.open.label}
              onPress={outcome.open.onPress}
              edge="end"
              testID={`${testID}.open`}
            />
          )}
        </View>
      )}
      {!droppable || drop.failure === null ? null : (
        <View accessibilityLiveRegion="polite" testID={`${testID}.dropFailed`}>
          <Warned said={t(`auth.assistant.dropFailed.${drop.failure}`)} />
        </View>
      )}
      {hint === null || primary === undefined || unread ? null : hintWarns ? (
        <View testID={`${testID}.hint`}>
          <Warned said={hint} />
        </View>
      ) : (
        <Text style={styles.hint} testID={`${testID}.hint`}>
          {hint}
        </Text>
      )}
      {primary === undefined ? null : (
        <Button
          variant={after ? 'secondary' : 'primary'}
          label={primary.label}
          onPress={primary.onPress}
          disabled={primary.disabled === true || unread}
          busy={primary.busy}
          testID={`${testID}.primary`}
        />
      )}
      {secondary.length === 0 ? null : (
        <View style={styles.secondary}>
          {secondary.map((action) => (
            <TextButton
              key={action.testID}
              label={action.label}
              onPress={action.onPress}
              testID={action.testID}
            />
          ))}
        </View>
      )}
      {!droppable ? null : (
        <View style={styles.drop}>
          <TextButton
            label={t('auth.assistant.drop')}
            tone="danger"
            onPress={drop.ask}
            testID={`${testID}.drop`}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  words: { flex: 1, gap: space.xs },
  aside: { width: size.photoStrip },
  title: { ...type.caption, color: color.textMuted, fontWeight: '700' },
  headline: { ...type.heading, color: color.text },
  amount: { ...type.title, color: color.text },
  line: { ...type.bodySm, color: color.text },
  place: { ...type.caption, color: color.textMuted },
  said: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  warned: { flex: 1, gap: space.xs },
  warning: { ...type.bodySm, color: color.warning, fontWeight: '700' },
  mark: { height: type.bodySm.lineHeight, justifyContent: 'center' },
  done: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  outcome: { ...type.bodySm, fontWeight: '700', flex: 1 },
  hint: { ...type.bodySm, color: color.textMuted },
  secondary: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space.sm },
  drop: {
    alignItems: 'center',
    paddingTop: space.sm,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
  },
});
