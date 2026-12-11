/**
 * ErrorState (design-system §5).
 *
 * §5 forbids a dead end: an error screen ALWAYS offers retry. It also forbids raw exception text —
 * the message is a label-catalog string keyed by `DomainError.code` (07-i18n §4.2), resolved by the
 * screen. The `errorCode` is the support handle: it waits behind `detailsLabel` ("Lihat detail untuk
 * laporan", design guide §2), so nobody meets a raw code, and a cashier who is asked for it reads
 * it down the phone instead of describing a screenshot.
 *
 * The code is rendered verbatim and is NOT localized — it is an identifier (07-i18n §4.2: `code` is
 * the contract, `message` is developer-facing and never rendered).
 */
import { errorAboveRetry } from '@bolusi/i18n';
import { useState } from 'react';
import { Text } from '../text.js';
import { StyleSheet, View } from 'react-native';

import { PIN_REFUSED, useSignInAgain } from '../sign-in-again.js';
import { color, size, space, type } from '../tokens.js';
import { Button } from './Button.js';
import { Icon } from './Icon.js';
import { TextButton } from './TextButton.js';

export type ErrorStateProps = {
  /** Already-localized: `t('core.errors.' + code)` (07-i18n §4.2). */
  readonly title: string;
  /** Already-localized elaboration. */
  readonly hint?: string | undefined;
  /** Already-localized. §5: retry is mandatory, never a dead end. */
  readonly retryLabel: string;
  readonly onRetry: () => void;
  /**
   * The read needs the internet and this device has none: not a fault, so it is drawn calm (a cloud,
   * muted) and carries no code.
   */
  readonly offline?: boolean | undefined;
  readonly testID?: string | undefined;
} & (
  | { readonly errorCode?: undefined; readonly detailsLabel?: undefined }
  | {
      /** `DomainError.code` verbatim — an identifier for support, never translated. */
      readonly errorCode: string;
      /** Already-localized link that shows the code ("Lihat detail untuk laporan"). */
      readonly detailsLabel: string;
    }
);

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  title: { ...type.heading, color: color.text, textAlign: 'center', marginTop: space.lg },
  hint: { ...type.bodySm, color: color.textMuted, textAlign: 'center', marginTop: space.sm },
  code: { ...type.caption, color: color.textMuted, marginTop: space.lg },
  details: { marginTop: space.md },
  cta: { marginTop: space.xl, alignSelf: 'stretch' },
});

const NOT_ON_DEVICE = 'NOT_ON_DEVICE';

export function ErrorState({
  title,
  hint,
  errorCode,
  detailsLabel,
  retryLabel,
  onRetry,
  offline = false,
  testID = 'ui.errorState',
}: ErrorStateProps): React.JSX.Element {
  // Data this device does not hold and has not pulled for this person yet (core `NOT_ON_DEVICE`)
  // is not a failure: it shows as offline, and there is no code worth reading out to support.
  const notHere = offline || errorCode === NOT_ON_DEVICE;
  // The server did not take the person's PIN: trying the read again cannot help, signing in again
  // does. Calm like the above, since nothing broke, and with no code to read out.
  const signInAgain = useSignInAgain();
  const refused = errorCode === PIN_REFUSED && signInAgain !== null ? signInAgain : null;
  const shownHint = hint ?? refused?.hint;
  const quiet = notHere || refused !== null;
  // The code is for support (design guide §2): it waits behind a quiet link, never read out raw.
  const [codeShown, setCodeShown] = useState(false);
  // "Terjadi kesalahan. Coba lagi." above a "Coba lagi" button says it twice: the button says it.
  const shownTitle = refused === null ? errorAboveRetry(title, retryLabel) : title;
  return (
    <View testID={testID} style={styles.root}>
      <Icon
        name={refused !== null ? 'key' : notHere ? 'syncOffline' : 'error'}
        size={size.iconState}
        color={quiet ? color.textMuted : color.danger}
      />
      <Text testID={`${testID}.title`} style={styles.title}>
        {shownTitle}
      </Text>
      {shownHint === undefined ? null : (
        <Text testID={`${testID}.hint`} style={styles.hint}>
          {shownHint}
        </Text>
      )}
      <View style={styles.cta}>
        {refused === null ? (
          <Button
            testID={`${testID}.retry`}
            label={retryLabel}
            onPress={onRetry}
            variant="secondary"
          />
        ) : (
          <Button
            testID={`${testID}.signInAgain`}
            label={refused.label}
            onPress={refused.onPress}
          />
        )}
      </View>
      {/* Support comes after the way out, quieter than it. */}
      {errorCode === undefined || quiet ? null : codeShown ? (
        <Text testID={`${testID}.code`} style={styles.code} selectable>
          {errorCode}
        </Text>
      ) : (
        <View style={styles.details}>
          <TextButton
            label={detailsLabel ?? ''}
            onPress={() => setCodeShown(true)}
            testID={`${testID}.details`}
          />
        </View>
      )}
    </View>
  );
}
