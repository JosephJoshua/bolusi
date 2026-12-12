// The scanner surface: the viewfinder fills the screen, dimmed around a frame to aim the code into,
// with one line saying what to do. A scan needs no button: the first code the camera reads ends
// it. Under it the code can be typed by hand, for a barcode the camera cannot read or a camera
// that was refused.
import { t } from '@bolusi/i18n';
import {
  AppShell,
  Button,
  LoadingState,
  TextInput,
  UnauthorizedState,
  border,
  color,
  radius,
  space,
  type,
  Text,
  overlayOpacity,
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
  /** A code typed by hand; false when it is not a code the screen that asked takes. */
  readonly onTyped: (code: string) => boolean;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  readonly onBack: () => void;
}

export function ScanScreen({
  state,
  hint,
  preview,
  onTyped,
  syncChip,
  avatar,
  onBack,
}: ScanScreenProps): React.JSX.Element {
  const [typed, setTyped] = useState('');
  const [refused, setRefused] = useState(false);
  const use = (): void => {
    if (!onTyped(typed)) setRefused(true);
  };
  const typing =
    state.kind === 'permission_pending' ? null : (
      <View style={styles.typing} testID="scan-typing">
        <View style={styles.typedField}>
          <TextInput
            label={t('media.scan.typeLabel')}
            value={typed}
            onChangeText={(text) => {
              setTyped(text);
              setRefused(false);
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            errorMessage={refused ? t('media.scan.typedRefused') : undefined}
            onSubmitEditing={use}
            testID="scan-typed"
          />
        </View>
        <Button
          label={t('media.scan.use')}
          variant="secondary"
          onPress={use}
          disabled={typed.trim() === ''}
          testID="scan-use"
        />
      </View>
    );
  return (
    <AppShell
      title={t('media.scan.title')}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={syncChip}
      avatar={avatar}
      bottomAction={typing}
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
        <View style={styles.viewfinder} testID="scan-viewfinder">
          {preview}
          {/* Dimmed all round the frame, so the frame shows on any picture. */}
          <View style={styles.overlay} pointerEvents="none">
            <View style={[styles.scrim, styles.scrimGrow]} />
            <View style={styles.frameRow}>
              <View style={[styles.scrim, styles.scrimGrow]} />
              <View style={styles.frame} testID="scan-frame">
                <View style={[styles.corner, styles.topLeft]} />
                <View style={[styles.corner, styles.topRight]} />
                <View style={[styles.corner, styles.bottomLeft]} />
                <View style={[styles.corner, styles.bottomRight]} />
              </View>
              <View style={[styles.scrim, styles.scrimGrow]} />
            </View>
            <View style={[styles.scrim, styles.scrimGrow, styles.hintArea]}>
              <Text style={styles.hint} testID="scan-hint">
                {hint ?? t('media.scan.hint')}
              </Text>
            </View>
          </View>
        </View>
      )}
    </AppShell>
  );
}

/** The dim around the frame: the overlay colour at the scrim's strength, as ConfirmSheet's. */
const SCRIM = `rgba(24, 24, 27, ${String(overlayOpacity + 0.15)})`;
/** The frame's corners: long enough to read as a frame, thick enough to see on a busy picture. */
const CORNER = 28;
const EDGE = border.hairline * 4;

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
  },
  scrim: { backgroundColor: SCRIM },
  scrimGrow: { flex: 1 },
  frameRow: { flexDirection: 'row' },
  // Wide rather than square: most codes on parts are 1D barcodes; a QR code fits too.
  frame: { width: '80%', aspectRatio: 1.6 },
  // Each corner is a square with two of its edges drawn.
  corner: {
    position: 'absolute',
    width: CORNER,
    height: CORNER,
    borderWidth: EDGE,
    borderColor: 'transparent',
  },
  topLeft: {
    top: 0,
    left: 0,
    borderTopColor: color.surface,
    borderLeftColor: color.surface,
    borderTopLeftRadius: radius.md,
  },
  topRight: {
    top: 0,
    right: 0,
    borderTopColor: color.surface,
    borderRightColor: color.surface,
    borderTopRightRadius: radius.md,
  },
  bottomLeft: {
    bottom: 0,
    left: 0,
    borderBottomColor: color.surface,
    borderLeftColor: color.surface,
    borderBottomLeftRadius: radius.md,
  },
  bottomRight: {
    bottom: 0,
    right: 0,
    borderBottomColor: color.surface,
    borderRightColor: color.surface,
    borderBottomRightRadius: radius.md,
  },
  hintArea: { alignItems: 'center', paddingTop: space.lg, paddingHorizontal: space.lg },
  typing: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  typedField: { flex: 1 },
  hint: {
    ...type.bodySm,
    color: color.surface,
    backgroundColor: color.text,
    maxWidth: '80%',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    overflow: 'hidden',
    textAlign: 'center',
  },
});
