/**
 * A signature taken from a photo of signed paper: the photo with a box around the signature, and
 * the signature as it will be kept. The box finds the signature by itself; a person moves it, or a
 * corner of it, only where it is wrong, and the signature below follows when they let go.
 */
import { t } from '@bolusi/i18n';
import {
  AppShell,
  border,
  Button,
  color,
  ErrorState,
  LoadingState,
  radius,
  space,
  Text,
  TextButton,
  type,
  useViewport,
} from '@bolusi/ui';
import {
  draggedRegion,
  handleAt,
  type PaperHandle,
  type PaperSignature,
} from '@bolusi/device/media/paper-signature';
import type { PhotoRegion } from '@bolusi/device/media/signature-photo';
import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

/** The photo being opened, one that cannot be read, or the signature being taken from it. */
export type SignaturePaperState =
  | { readonly kind: 'opening' | 'failed' | 'refused_low_storage' | 'not_saved' }
  | { readonly kind: 'open' | 'saving'; readonly paper: PaperSignature };

export interface SignaturePaperScreenProps {
  /** Already-localized: whose signature it is. */
  readonly title: string;
  readonly state: SignaturePaperState;
  /** Draws a picture whole inside its box. */
  readonly renderPicture: (uri: string) => ReactNode;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  readonly onRetake: () => void;
  readonly onSave: () => void;
  readonly onBack: () => void;
}

export function SignaturePaperScreen(props: SignaturePaperScreenProps): React.JSX.Element {
  const { state } = props;
  if (state.kind === 'open' || state.kind === 'saving') {
    return <OpenPaper {...props} paper={state.paper} saving={state.kind === 'saving'} />;
  }
  return (
    <PaperShell {...props}>
      {state.kind === 'opening' ? (
        <LoadingState variant="spinner" testID="signature-paper-loading" />
      ) : (
        <PaperTrouble kind={state.kind} onRetake={props.onRetake} />
      )}
    </PaperShell>
  );
}

function PaperShell({
  title,
  syncChip,
  avatar,
  onBack,
  bottomAction,
  children,
}: Pick<SignaturePaperScreenProps, 'title' | 'syncChip' | 'avatar' | 'onBack'> & {
  readonly bottomAction?: ReactNode;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <AppShell
      title={title}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={syncChip}
      avatar={avatar}
      bottomAction={bottomAction}
      testID="signature-paper-screen"
    >
      {children}
    </AppShell>
  );
}

function PaperTrouble({
  kind,
  onRetake,
}: {
  readonly kind: 'failed' | 'refused_low_storage' | 'not_saved';
  readonly onRetake: () => void;
}): React.JSX.Element {
  const full = kind === 'refused_low_storage';
  return (
    <ErrorState
      title={
        full
          ? t('media.capture.refusedTitle')
          : t(kind === 'failed' ? 'core.signature.paperFailed' : 'core.signature.notSaved')
      }
      hint={
        full
          ? t('media.capture.refusedBody')
          : kind === 'failed'
            ? t('core.signature.brighter')
            : undefined
      }
      retryLabel={t('media.action.retake')}
      onRetry={onRetake}
      testID="signature-paper-failed"
    />
  );
}

function OpenPaper({
  paper,
  saving,
  renderPicture,
  onRetake,
  onSave,
  ...shell
}: SignaturePaperScreenProps & {
  readonly paper: PaperSignature;
  readonly saving: boolean;
}): React.JSX.Element {
  const view = useSyncExternalStore(paper.subscribe, paper.snapshot, paper.snapshot);
  const viewport = useViewport();
  const sideBySide = viewport.width > viewport.height;
  if (view.failed) {
    return (
      <PaperShell {...shell}>
        <PaperTrouble kind="failed" onRetake={onRetake} />
      </PaperShell>
    );
  }
  return (
    <PaperShell
      {...shell}
      bottomAction={
        <View style={styles.actions}>
          <Button
            label={t('media.action.retake')}
            variant="secondary"
            icon="camera"
            disabled={saving}
            onPress={onRetake}
            testID="signature-paper-retake"
          />
          <Button
            label={t('core.signature.use')}
            disabled={view.reading || view.signature === null}
            busy={saving}
            onPress={onSave}
            testID="signature-paper-save"
          />
        </View>
      }
    >
      <View style={[styles.body, sideBySide && styles.sideBySide]}>
        <View style={styles.photo}>
          <Text style={view.cut ? styles.cut : styles.hint}>
            {t(view.cut ? 'core.signature.cut' : 'core.signature.cropHint')}
          </Text>
          <PaperPhotoBox
            paper={paper}
            region={view.region}
            locked={saving}
            picture={renderPicture(paper.photo.uri)}
          />
        </View>
        <View style={sideBySide ? styles.resultBeside : undefined}>
          <View style={styles.resultTitle}>
            <Text style={styles.resultLabel}>{t('core.signature.result')}</Text>
            <TextButton
              label={t('core.signature.turn')}
              edge="end"
              disabled={saving || view.region === null}
              onPress={paper.turn}
              testID="signature-paper-turn"
            />
          </View>
          <View style={styles.result} testID="signature-paper-result">
            {view.reading ? (
              <LoadingState variant="spinner" testID="signature-paper-reading" />
            ) : view.uri === null ? (
              <Text style={styles.noInk} testID="signature-paper-none">
                {t('core.signature.noInk')}
              </Text>
            ) : (
              renderPicture(view.uri)
            )}
          </View>
        </View>
      </View>
    </PaperShell>
  );
}

/** A corner is taken hold of from this far, in dp: half a finger more than it is drawn. */
const REACH = 32;
const HANDLE = 20;

function PaperPhotoBox({
  paper,
  region,
  locked,
  picture,
}: {
  readonly paper: PaperSignature;
  readonly region: PhotoRegion | null;
  readonly locked: boolean;
  readonly picture: ReactNode;
}): React.JSX.Element {
  const [room, setRoom] = useState<{ readonly width: number; readonly height: number } | null>(
    null,
  );
  const held = useRef<{
    readonly handle: PaperHandle;
    readonly from: PhotoRegion;
    readonly pageX: number;
    readonly pageY: number;
  } | null>(null);
  const { photo } = paper;
  const scale = room === null ? 0 : Math.min(room.width / photo.width, room.height / photo.height);
  const width = photo.width * scale;
  const height = photo.height * scale;
  const release = (): void => {
    if (held.current === null) return;
    held.current = null;
    paper.settle();
  };
  return (
    <View style={styles.photoRoom} onLayout={(event) => setRoom(event.nativeEvent.layout)}>
      <View style={{ width, height }}>
        {picture}
        {region === null ? null : (
          <View
            style={styles.cover}
            accessible
            accessibilityLabel={t('core.signature.cropHint')}
            testID="signature-paper-box"
            onStartShouldSetResponder={() => !locked}
            onMoveShouldSetResponder={() => !locked}
            // A drag begun on the box stays the box's, whatever holds the screen would rather do.
            onResponderTerminationRequest={() => false}
            onResponderGrant={({ nativeEvent }) => {
              const { locationX, locationY, pageX, pageY } = nativeEvent;
              const handle = handleAt(region, locationX / width, locationY / height, {
                x: REACH / width,
                y: REACH / height,
              });
              held.current = { handle, from: region, pageX, pageY };
            }}
            onResponderMove={({ nativeEvent: { pageX, pageY } }) => {
              const hold = held.current;
              if (hold === null) return;
              const dx = (pageX - hold.pageX) / width;
              const dy = (pageY - hold.pageY) / height;
              paper.moveTo(draggedRegion(hold.from, hold.handle, dx, dy));
            }}
            onResponderRelease={release}
            onResponderTerminate={release}
          >
            <CropBox region={region} width={width} height={height} />
          </View>
        )}
      </View>
    </View>
  );
}

/** The box and its corners, with the rest of the photo dimmed. Nothing in it takes a touch. */
function CropBox({
  region,
  width,
  height,
}: {
  readonly region: PhotoRegion;
  readonly width: number;
  readonly height: number;
}): React.JSX.Element {
  const left = region.x * width;
  const top = region.y * height;
  const wide = region.width * width;
  const tall = region.height * height;
  const corners = [
    { left, top },
    { left: left + wide, top },
    { left, top: top + tall },
    { left: left + wide, top: top + tall },
  ];
  return (
    <View style={styles.cover} pointerEvents="none">
      <View style={[styles.dim, { left: 0, right: 0, top: 0, height: top }]} />
      <View style={[styles.dim, { left: 0, right: 0, top: top + tall, bottom: 0 }]} />
      <View style={[styles.dim, { left: 0, top, width: left, height: tall }]} />
      <View style={[styles.dim, { left: left + wide, right: 0, top, height: tall }]} />
      <View style={[styles.box, { left, top, width: wide, height: tall }]} />
      {corners.map((corner, index) => (
        <View
          key={index}
          style={[styles.corner, { left: corner.left - HANDLE / 2, top: corner.top - HANDLE / 2 }]}
        />
      ))}
    </View>
  );
}

const COVER = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;

const styles = StyleSheet.create({
  actions: { gap: space.sm },
  body: { flex: 1, gap: space.sm },
  sideBySide: { flexDirection: 'row', gap: space.xl },
  photo: { flex: 1, gap: space.sm },
  hint: { ...type.body, color: color.textMuted },
  cut: { ...type.bodyBold, color: color.warning },
  photoRoom: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  cover: COVER,
  dim: { position: 'absolute', backgroundColor: color.overlay, opacity: 0.45 },
  box: { position: 'absolute', borderWidth: border.focus, borderColor: color.primary },
  corner: {
    position: 'absolute',
    width: HANDLE,
    height: HANDLE,
    borderRadius: radius.full,
    borderWidth: border.focus,
    borderColor: color.primary,
    backgroundColor: color.surface,
  },
  resultBeside: { flex: 1, justifyContent: 'center' },
  resultTitle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  resultLabel: { ...type.bodyBold, color: color.text },
  result: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 400,
    aspectRatio: 5 / 2,
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: color.surface,
    borderColor: color.border,
    borderRadius: radius.md,
    borderWidth: border.hairline,
  },
  noInk: { ...type.bodySm, color: color.textMuted, textAlign: 'center', padding: space.lg },
});
