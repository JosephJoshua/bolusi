// What the customer wrote back to the store's WhatsApp, on the phone's servisan page: the latest
// few, oldest first as in a chat. Nothing shows until there is one.
import type { CustomerReply } from '@bolusi/schemas';
import {
  Icon,
  Text,
  TextButton,
  color,
  radius,
  size,
  space,
  type,
  type IconName,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { repliesView, type ReplyKind } from '../customer-replies.js';
import { tn } from '../i18n.js';
import { Section } from './parts.js';

const KIND_ICON: Readonly<Record<ReplyKind, IconName>> = {
  image: 'photos',
  video: 'video',
  audio: 'speak',
  document: 'document',
  sticker: 'sticker',
  location: 'location',
  contacts: 'customer',
  other: 'info',
};

export function CustomerReplies({
  replies,
  priceWaits,
  testID,
}: {
  readonly replies: readonly CustomerReply[];
  /** A price waits for the customer's answer, and this person may record it. */
  readonly priceWaits: boolean;
  readonly testID: string;
}): React.JSX.Element | null {
  const [all, setAll] = useState(false);
  const view = repliesView(replies, all);
  if (view === null) return null;
  return (
    <Section title={tn('repair.replies.title')} testID={testID}>
      {priceWaits ? (
        <View style={styles.note} testID={`${testID}.priceNote`}>
          <Icon name="info" size={size.iconInline} color={color.primary} />
          <Text style={styles.noteText}>{tn('repair.replies.priceNote')}</Text>
        </View>
      ) : null}
      {view.earlier === null ? null : (
        <View style={styles.earlier}>
          <TextButton
            label={view.earlier}
            edge="start"
            onPress={() => setAll(true)}
            testID={`${testID}.earlier`}
          />
        </View>
      )}
      <View style={styles.list}>
        {view.lines.map(({ id, kind, text, when }) => (
          <View key={id} style={styles.message} testID={`${testID}.row.${id}`}>
            {kind === null ? null : (
              <View style={styles.kind}>
                <Icon name={KIND_ICON[kind.icon]} size={size.iconInline} color={color.textMuted} />
                <Text style={styles.kindText}>{kind.label}</Text>
              </View>
            )}
            {text === null ? null : <Text style={styles.text}>{text}</Text>}
            <Text style={styles.when}>{when}</Text>
          </View>
        ))}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  note: { flexDirection: 'row', gap: space.sm, marginBottom: space.md },
  noteText: { ...type.bodySm, color: color.text, flex: 1 },
  earlier: { alignItems: 'flex-start', marginBottom: space.sm },
  list: { gap: space.sm },
  message: {
    backgroundColor: color.surfaceAlt,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.xs,
  },
  kind: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  kindText: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  text: { ...type.body, color: color.text },
  when: { ...type.caption, color: color.textMuted },
});
