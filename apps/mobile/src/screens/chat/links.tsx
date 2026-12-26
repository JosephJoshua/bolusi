/**
 * Web addresses and phone numbers in a message: a press on an address opens the browser, a press on
 * a number asks what to do with it. An address the phone cannot open is offered to copy.
 */
import type { ChatLink } from '@bolusi/device/models/chat/links';
import type { ChatBodyPart } from '@bolusi/device/models/chat/mentions';
import { formatPhone, keepNumbersWhole, t } from '@bolusi/i18n';
import { openLink, whatsAppAppUrl, whatsAppUrl } from '@bolusi/modules/repair/screens';
import { Banner, Icon, ListRow, Sheet, Text, color, size, type IconName } from '@bolusi/ui';
import { useCallback, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { copyText } from './copy-text.js';

/** One address or number among the message's words. A long press is the bubble's own. */
export function ChatLinkText({
  part,
  onLink,
  onLongPress,
}: {
  readonly part: ChatBodyPart;
  readonly onLink: (link: ChatLink) => void;
  readonly onLongPress: (() => void) | undefined;
}): React.JSX.Element {
  const { link } = part;
  return (
    <Text
      accessibilityRole="link"
      onPress={link === undefined ? undefined : () => onLink(link)}
      onLongPress={onLongPress}
      style={styles.link}
      testID="chat-link"
    >
      {part.text}
    </Text>
  );
}

type Trouble = 'failed' | 'whatsAppFailed' | 'callFailed';

/** What a pressed address or number does, and the sheet it asks in. */
export function useChatLinks(): {
  readonly onLink: (link: ChatLink) => void;
  readonly sheet: React.JSX.Element | null;
} {
  const [asked, setAsked] = useState<ChatLink | null>(null);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const onLink = useCallback((link: ChatLink) => {
    setTrouble(null);
    if (link.kind === 'phone') {
      setAsked(link);
      return;
    }
    openLink(link.url).catch(() => {
      setAsked(link);
      setTrouble('failed');
    });
  }, []);
  if (asked === null) return { onLink, sheet: null };

  const close = (): void => setAsked(null);
  const tryOpen = (url: string, otherwise: Trouble): void => {
    setTrouble(null);
    openLink(url).then(close, () => setTrouble(otherwise));
  };
  const local = asked.kind === 'phone' ? `0${asked.number.slice(2)}` : null;
  const rows: readonly {
    readonly key: string;
    readonly label: string;
    readonly icon: IconName;
    readonly press: () => void;
  }[] =
    asked.kind === 'phone'
      ? [
          {
            key: 'whatsapp',
            label: t('auth.chat.link.whatsApp'),
            icon: 'chat',
            press: () =>
              tryOpen(
                (Platform.OS === 'web' ? whatsAppUrl : whatsAppAppUrl)(asked.number, ''),
                'whatsAppFailed',
              ),
          },
          {
            key: 'call',
            label: t('auth.chat.link.call'),
            icon: 'phone',
            press: () => tryOpen(`tel:+${asked.number}`, 'callFailed'),
          },
          {
            key: 'copy',
            label: t('auth.chat.link.copyNumber'),
            icon: 'copy',
            press: () => {
              copyText(local ?? '');
              close();
            },
          },
        ]
      : [
          {
            key: 'copy',
            label: t('auth.chat.link.copyLink'),
            icon: 'copy',
            press: () => {
              copyText(asked.url);
              close();
            },
          },
        ];
  return {
    onLink,
    sheet: (
      <Sheet
        title={
          local === null
            ? asked.kind === 'web'
              ? asked.url
              : ''
            : keepNumbersWhole(formatPhone(local))
        }
        closeLabel={t('core.action.close')}
        onClose={close}
        testID="chat-link-sheet"
      >
        <View>
          {trouble === null ? null : (
            <Banner
              variant="danger"
              message={t(`auth.chat.link.${trouble}`)}
              testID="chat-link-trouble"
            />
          )}
          {rows.map((row) => (
            <ListRow
              key={row.key}
              primaryText={row.label}
              leading={<Icon name={row.icon} size={size.iconInline} color={color.text} />}
              onPress={row.press}
              testID={`chat-link-${row.key}`}
            />
          ))}
        </View>
      </Sheet>
    ),
  };
}

const styles = StyleSheet.create({
  link: { color: color.primary, textDecorationLine: 'underline' },
});
