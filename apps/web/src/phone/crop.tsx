// The square a person cuts from a picture for their profile photo, as the phone's own gallery and
// camera let them in the app: dragged under a finger, and larger or smaller.
import {
  croppedJpeg,
  dragged,
  drawCrop,
  WHOLE,
  within,
  ZOOM_MAX,
} from '@desktop/renderer/photo-crop.js';
import { t } from '@bolusi/i18n';
import type { PersonPhotoTaking } from '@bolusi/modules/screen-kit';
import { Button, color, Sheet, space, Text, TextButton, type } from '@bolusi/ui';
import type { PersonPhotoPicker } from '@mobile/src/media/person-photo-picker.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { pickFace } from './device.js';

interface Cutting {
  readonly picture: ImageBitmap;
  readonly done: (jpeg: string | null) => void;
}

/**
 * The two places a profile photo comes from, and the page they are cut on while one is open. It
 * closes when `userId` changes (the lock, another person), and a picture chosen by then is dropped.
 */
export function usePersonPhotoPicker(userId: string): {
  readonly picker: PersonPhotoPicker;
  readonly page: React.JSX.Element | null;
} {
  const [cutting, setCutting] = useState<Cutting | null>(null);
  const person = useRef(userId);
  const close = useRef<(() => void) | null>(null);
  useEffect(() => {
    person.current = userId;
    return () => close.current?.();
  }, [userId]);
  const picker = useMemo((): PersonPhotoPicker => {
    const taking =
      (from: 'camera' | 'gallery'): PersonPhotoTaking =>
      async () => {
        const asked = person.current;
        const file = await pickFace(from);
        if (file === null) return 'closed';
        const picture = await createImageBitmap(file).catch(() => null);
        if (picture === null) return 'unreadable';
        const jpeg = await new Promise<string | null>((done) => {
          if (person.current !== asked) return done(null);
          close.current = () => done(null);
          setCutting({ picture, done });
        });
        close.current = null;
        setCutting(null);
        picture.close();
        return jpeg === null ? 'closed' : { jpeg };
      };
    return { camera: taking('camera'), gallery: taking('gallery') };
  }, []);
  return { picker, page: cutting === null ? null : <CropSheet {...cutting} /> };
}

const FRAME = 256;
const ZOOM_STEP = 0.5;

function CropSheet({ picture, done }: Cutting): React.JSX.Element {
  const [crop, setCrop] = useState(WHOLE);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** The fingers on the picture, by pointer. */
  const fingers = useRef(new Map<number, { readonly x: number; readonly y: number }>());
  useEffect(() => {
    if (canvas.current !== null) drawCrop(canvas.current, picture, crop);
  }, [picture, crop]);
  const zoom = (by: number): void =>
    setCrop((now) => within(picture, { ...now, zoom: now.zoom + by }));
  const spread = (): number => {
    const [one, other] = [...fingers.current.values()];
    return one === undefined || other === undefined
      ? 0
      : Math.hypot(one.x - other.x, one.y - other.y);
  };
  return (
    <Sheet
      title={t('auth.profilePhoto.crop.title')}
      closeLabel={t('core.action.close')}
      onClose={() => done(null)}
      testID="person-photo-crop"
      footer={
        <Button
          label={t('auth.profilePhoto.crop.save')}
          onPress={() => done(croppedJpeg(picture, crop))}
          testID="person-photo-crop-save"
        />
      }
    >
      <View style={styles.body}>
        <canvas
          ref={canvas}
          width={FRAME * 2}
          height={FRAME * 2}
          role="img"
          aria-label={t('auth.profilePhoto.crop.hint')}
          style={{ width: FRAME, height: FRAME, borderRadius: FRAME / 2, touchAction: 'none' }}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          }}
          onPointerMove={(event) => {
            const from = fingers.current.get(event.pointerId);
            if (from === undefined) return;
            const before = spread();
            fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
            const by = { dx: event.clientX - from.x, dy: event.clientY - from.y };
            if (before === 0) setCrop((now) => dragged(picture, now, by, FRAME));
            else {
              const grown = spread() / before;
              setCrop((now) => within(picture, { ...now, zoom: now.zoom * grown }));
            }
          }}
          onPointerUp={(event) => void fingers.current.delete(event.pointerId)}
          onPointerCancel={(event) => void fingers.current.delete(event.pointerId)}
        />
        <Text style={styles.hint}>{t('auth.profilePhoto.crop.hint')}</Text>
        <View style={styles.zoom}>
          <TextButton
            label={t('auth.profilePhoto.crop.smaller')}
            disabled={crop.zoom <= 1}
            onPress={() => zoom(-ZOOM_STEP)}
            testID="person-photo-crop-smaller"
          />
          <TextButton
            label={t('auth.profilePhoto.crop.larger')}
            disabled={crop.zoom >= ZOOM_MAX}
            onPress={() => zoom(ZOOM_STEP)}
            testID="person-photo-crop-larger"
          />
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { alignItems: 'center', gap: space.md },
  hint: { ...type.bodySm, color: color.textMuted, textAlign: 'center' },
  zoom: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
});
