/**
 * Where somebody is, sent once. The sheet reads the place as it opens, says how sure it is and sends
 * it only when pressed; the card opens it in the phone's map app. No map picture is fetched.
 */
import { t } from '@bolusi/i18n';
import { accuracyText, useStaffChatPlace, type LocationAccess } from '@bolusi/modules/screen-kit';
import { openLink } from '@bolusi/modules/repair/screens';
import { mapsUrl, type ChatLocation } from '@bolusi/schemas';
import {
  Button,
  Icon,
  Sheet,
  Text,
  border,
  color,
  radius,
  size,
  space,
  touch,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { useBrowserHost } from '../../browser/host.js';
import { useSettingsVisit } from '../../media/settings-visit.js';
import { CHAT_VOICE_WIDTH } from './voice.js';

export function ChatPlaceCard({
  place,
  onLongPress,
  testID,
}: {
  readonly place: ChatLocation;
  readonly onLongPress?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const [failed, setFailed] = useState(false);
  return (
    <View style={styles.card} testID={testID}>
      <View style={styles.head}>
        <View style={styles.disc}>
          <Icon name="location" size={size.iconInline} color={color.primary} />
        </View>
        <View style={styles.words}>
          <Text style={styles.name}>{t('auth.chat.location.name')}</Text>
          <Text style={styles.sure}>{accuracyText(place.accuracyMeters)}</Text>
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setFailed(false);
          openLink(mapsUrl(place)).catch(() => setFailed(true));
        }}
        onLongPress={onLongPress}
        style={({ pressed }) => [styles.open, pressed ? styles.pressed : null]}
        testID={`${testID}-open`}
      >
        <Text style={styles.openText}>{t('auth.chat.location.open')}</Text>
      </Pressable>
      {failed ? <Text style={styles.failed}>{t('auth.chat.location.failed')}</Text> : null}
    </View>
  );
}

const TROUBLE = {
  denied: 'auth.chat.location.denied',
  off: 'auth.chat.location.off',
  none: 'auth.chat.location.none',
} as const;

export function SendPlaceSheet({
  access,
  onSend,
  onClose,
}: {
  readonly access: LocationAccess;
  readonly onSend: (place: ChatLocation) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { at, again } = useStaffChatPlace(access, true);
  const openSettings = useSettingsVisit(again);
  const inBrowser = useBrowserHost() !== null;
  return (
    <Sheet
      title={t('auth.chat.location.title')}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      testID="chat-place"
      footer={
        at.kind === 'found' ? (
          <View style={styles.foot}>
            {/* A place that far off is looked for again before it is sent. */}
            {at.rough ? (
              <Button
                label={t('auth.chat.location.again')}
                onPress={again}
                testID="chat-place-again"
              />
            ) : null}
            <Button
              label={t('auth.chat.location.submit')}
              variant={at.rough ? 'secondary' : 'primary'}
              onPress={() => onSend(at.place)}
              testID="chat-place-send"
            />
          </View>
        ) : at.kind === 'finding' ? undefined : at.kind === 'none' || inBrowser ? (
          <Button label={t('auth.chat.location.again')} onPress={again} testID="chat-place-again" />
        ) : (
          // Asking again changes nothing until it is allowed or switched on.
          <View style={styles.foot}>
            <Button
              label={t('auth.setup.openSettings')}
              onPress={() => openSettings(at.kind === 'off' ? 'location' : 'app')}
              testID="chat-place-settings"
            />
            <Button
              label={t('auth.chat.location.again')}
              variant="secondary"
              onPress={again}
              testID="chat-place-again"
            />
          </View>
        )
      }
    >
      <View style={styles.sheet}>
        <Text style={styles.body}>{t('auth.chat.location.body')}</Text>
        <View style={styles.head} accessibilityLiveRegion="polite" testID={`chat-place-${at.kind}`}>
          <View style={styles.disc}>
            {at.kind === 'finding' ? (
              <ActivityIndicator color={color.primary} />
            ) : (
              <Icon
                name="location"
                size={size.iconInline}
                color={at.kind === 'found' ? color.primary : color.textMuted}
              />
            )}
          </View>
          <View style={styles.words}>
            {at.kind === 'finding' ? (
              <Text style={styles.sure}>{t('auth.chat.location.finding')}</Text>
            ) : at.kind === 'found' ? (
              <>
                <Text style={styles.name}>{accuracyText(at.place.accuracyMeters)}</Text>
                {at.rough ? <Text style={styles.sure}>{t('auth.chat.location.wide')}</Text> : null}
              </>
            ) : (
              <Text style={styles.sure}>
                {t(
                  at.kind === 'denied' && inBrowser
                    ? 'auth.chat.location.deniedBrowser'
                    : TROUBLE[at.kind],
                )}
              </Text>
            )}
          </View>
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  card: { minWidth: CHAT_VOICE_WIDTH },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  disc: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.full,
    backgroundColor: color.surface,
    borderWidth: border.hairline,
    borderColor: color.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  words: { flex: 1 },
  name: { ...type.bodyBold, color: color.text },
  sure: { ...type.body, color: color.text },
  open: { minHeight: touch.min, justifyContent: 'center', alignSelf: 'flex-start' },
  pressed: { opacity: 0.7 },
  openText: { ...type.bodyBold, color: color.primary },
  failed: { ...type.bodySm, color: color.danger },
  sheet: { gap: space.lg, paddingBottom: space.sm },
  body: { ...type.body, color: color.text },
  foot: { gap: space.sm },
});
