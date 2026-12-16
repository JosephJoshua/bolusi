// The scanner surface: the viewfinder fills the screen with a frame to aim the code into and one
// line saying what to do. A scan needs no button: the first code the camera reads ends it. A scan
// that also takes its code from printed text offers "Baca tulisan" under the viewfinder for a box
// whose barcode will not read. A code the camera cannot read at all is typed there instead.
import { t } from '@bolusi/i18n';
import {
  AppShell,
  Button,
  Icon,
  LoadingState,
  TextInput,
  UnauthorizedState,
  border,
  color,
  radius,
  size,
  space,
  type,
  Text,
} from '@bolusi/ui';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ScanScreenState } from './ScanHost.js';

export interface ScanScreenProps {
  readonly state: ScanScreenState;
  /** What to aim at; the scanner's own line when the screen that asked gave none. */
  readonly hint?: string | undefined;
  /** The live scanner on a device; a plain node under test. */
  readonly preview: ReactNode;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  readonly onBack: () => void;
  /** A typed code; false when it is not a code this scan takes. */
  readonly onTyped: (code: string) => boolean;
  /** What a refused typed code is told; the scanner's own line when the screen gave none. */
  readonly refused?: string | undefined;
  /** Typing opens the number pad. */
  readonly digits?: boolean | undefined;
  /** Read the printed text in view; absent when this scan or this build cannot. */
  readonly readText?: (() => void) | undefined;
  /** The text is being read. */
  readonly reading?: boolean | undefined;
  /** What the last text read is told when it held no code. */
  readonly textMissing?: string | undefined;
}

export function ScanScreen({
  state,
  hint,
  preview,
  syncChip,
  avatar,
  onBack,
  onTyped,
  refused: refusedText,
  digits = false,
  readText,
  reading = false,
  textMissing,
}: ScanScreenProps): React.JSX.Element {
  const [typed, setTyped] = useState('');
  const [refused, setRefused] = useState(false);
  // While the keyboard is up for a typed code the viewfinder is a strip: the frame then fits its
  // height and the hint, read already, steps aside, so neither is cut in half.
  const [finderHeight, setFinderHeight] = useState(0);
  const strip = finderHeight > 0 && finderHeight < ROOM_FOR_HINT;
  // A long refusal under the field can leave only a sliver: a frame squeezed into it reads as a pill.
  const sliver = finderHeight > 0 && finderHeight < ROOM_FOR_FRAME;
  const scanning = state.kind === 'scanning';
  const use = () => setRefused(!onTyped(typed));
  return (
    <AppShell
      title={t('media.scan.title')}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={syncChip}
      avatar={avatar}
      bottomAction={
        scanning ? (
          <Button
            label={t('media.scan.useTyped')}
            disabled={typed.trim() === ''}
            onPress={use}
            testID="scan-use-typed"
          />
        ) : undefined
      }
      testID="scan-screen"
    >
      {state.kind === 'permission_pending' ? (
        <LoadingState variant="spinner" testID="scan-loading" />
      ) : state.kind === 'permission_denied' ? (
        <UnauthorizedState
          title={t('media.permission.cameraDeniedTitle')}
          hint={t('media.permission.cameraDeniedBody')}
          backLabel={t('core.action.back')}
          onBack={onBack}
          testID="scan-unauthorized"
        />
      ) : (
        <View
          style={styles.viewfinder}
          onLayout={(event) => setFinderHeight(event.nativeEvent.layout.height)}
          testID="scan-viewfinder"
        >
          {preview}
          <View style={styles.overlay} pointerEvents="none">
            {/* A dark edge around the light one, so the frame shows on a bright or a pale view. */}
            {sliver ? null : (
              <View style={[styles.frameEdge, strip && styles.frameEdgeStrip]}>
                <View style={styles.frame} />
              </View>
            )}
            {strip ? null : (
              <Text style={styles.hint} testID="scan-hint">
                {hint ?? t('media.scan.hint')}
              </Text>
            )}
          </View>
        </View>
      )}
      {scanning && readText !== undefined && !strip ? (
        <View style={styles.readText}>
          <View style={styles.readTextButton}>
            <Button
              label={t('media.scan.readText')}
              variant="secondary"
              size="compact"
              busy={reading}
              onPress={readText}
              testID="scan-read-text"
            />
          </View>
          {textMissing !== undefined ? (
            <View style={styles.missingRow} testID="scan-text-missing">
              <Icon name="warning" size={size.iconChip} color={color.danger} />
              <Text style={styles.missingText}>{textMissing}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
      {scanning ? (
        <View style={styles.typed}>
          <TextInput
            label={t('media.scan.typeLabel')}
            value={typed}
            onChangeText={(next) => {
              setTyped(next);
              setRefused(false);
            }}
            autoCorrect={false}
            autoCapitalize="characters"
            keyboardType={digits ? 'number-pad' : undefined}
            errorMessage={refused ? (refusedText ?? t('media.scan.typedRefused')) : undefined}
            onSubmitEditing={use}
            testID="scan-typed"
          />
        </View>
      ) : null}
    </AppShell>
  );
}

/** Below this height the viewfinder shows the frame alone. */
const ROOM_FOR_HINT = 280;
/** Below this height the viewfinder shows the camera alone. */
const ROOM_FOR_FRAME = 120;

const styles = StyleSheet.create({
  viewfinder: {
    flex: 1,
    backgroundColor: color.surfaceAlt,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.lg,
    gap: space.lg,
  },
  // Wide rather than square: most codes on parts are 1D barcodes; a QR code fits too.
  frameEdge: {
    width: '80%',
    aspectRatio: 1.6,
    borderWidth: border.hairline * 2,
    borderColor: color.overlay,
    borderRadius: radius.md + border.hairline * 2,
  },
  frame: {
    flex: 1,
    borderWidth: border.hairline * 3,
    borderColor: color.surface,
    borderRadius: radius.md,
  },
  typed: { marginTop: space.md },
  readText: { marginTop: space.md },
  // Its own width, not the screen's: a secondary step among content, under the bottom bar's one.
  readTextButton: { alignSelf: 'flex-start' },
  missingRow: { flexDirection: 'row', alignItems: 'center', marginTop: space.xs },
  missingText: { ...type.bodySm, color: color.danger, marginLeft: space.xs, flex: 1 },
  // Fits the strip's height, at the same shape, rather than a width the strip cannot hold.
  frameEdgeStrip: { width: undefined, height: '100%' },
  hint: {
    ...type.bodySm,
    color: color.text,
    backgroundColor: color.surface,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    textAlign: 'center',
  },
});
