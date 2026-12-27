// "Foto profil" from the person's menu on the PC and the web: their photo as colleagues see it, a
// new one from the camera or a file, cut to a square, and taking it away. And the owner's button in
// Tim that takes away a colleague's.
import { t } from '@bolusi/i18n';
import { usePersonPhotoEdit, type PersonPhotoTaking } from '@bolusi/modules/screen-kit';
import { Avatar, Banner, Button, ConfirmDialog, Dialog } from '@bolusi/ui-web';
import { Camera, ImageUp, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { pickPhotoFile, type PcCapture, type PcPhoto } from './capture.js';
import {
  croppedJpeg,
  dragged,
  drawCrop,
  WHOLE,
  within,
  ZOOM_MAX,
  type Crop,
} from './photo-crop.js';

/** The square on screen, in CSS pixels; it leaves room for the buttons in the smallest window. */
const FRAME = 192;

export function PersonPhotoDialog({
  person,
  capture,
  onClose,
}: {
  readonly person: { readonly userId: string; readonly name: string };
  readonly capture: Pick<PcCapture, 'photo'>;
  readonly onClose: () => void;
}): React.JSX.Element | null {
  const edit = usePersonPhotoEdit(person.userId);
  /** The picture being cut, and who waits for what comes of it. */
  const [cutting, setCutting] = useState<{
    readonly picture: ImageBitmap;
    readonly done: (jpeg: string | null) => void;
  } | null>(null);
  const [taking, setTaking] = useState(false);
  if (edit === null) return null;

  const cutFrom =
    (from: () => Promise<PcPhoto | null>): PersonPhotoTaking =>
    async () => {
      setTaking(true);
      const photo = await from().finally(() => setTaking(false));
      if (photo === null) return 'closed';
      const picture = await createImageBitmap(new Blob([photo.bytes], { type: photo.mime })).catch(
        () => null,
      );
      if (picture === null) return 'unreadable';
      const jpeg = await new Promise<string | null>((done) => setCutting({ picture, done }));
      setCutting(null);
      picture.close();
      return jpeg === null ? 'closed' : { jpeg };
    };

  if (cutting !== null) {
    return <CropDialog picture={cutting.picture} onDone={cutting.done} />;
  }
  return (
    <Dialog
      // The camera and the file window stand alone; this one is there again after them.
      open={!taking}
      onRequestClose={onClose}
      title={t('auth.profilePhoto.title')}
      closeLabel={t('core.action.close')}
      size="sm"
      banner={edit.problem === null ? undefined : <Banner tone="warning" message={edit.problem} />}
      testId="desktop.photo"
      footer={<Button label={t('core.action.close')} onClick={onClose} />}
    >
      <div className="flex items-center gap-4">
        <Avatar userId={person.userId} name={person.name} size={96} />
        <p className="min-w-0 text-body text-text-muted">{t('auth.profilePhoto.hint')}</p>
      </div>
      <div className="mt-4 flex flex-col items-start gap-1">
        <Button
          label={t('auth.profilePhoto.camera')}
          variant="text"
          icon={Camera}
          edge="start"
          disabled={edit.busy}
          onClick={() =>
            void edit.set(
              cutFrom(() =>
                capture.photo({ title: t('auth.profilePhoto.title'), facing: 'front' }, (photo) =>
                  Promise.resolve(photo),
                ),
              ),
            )
          }
          data-testid="desktop.photo.camera"
        />
        <Button
          label={t('auth.profilePhoto.file')}
          variant="text"
          icon={ImageUp}
          edge="start"
          disabled={edit.busy}
          onClick={() => void edit.set(cutFrom(pickPhotoFile))}
          data-testid="desktop.photo.file"
        />
        {edit.has ? (
          <Button
            label={t('auth.profilePhoto.remove')}
            variant="dangerText"
            icon={Trash2}
            edge="start"
            disabled={edit.busy}
            onClick={() => void edit.remove()}
            data-testid="desktop.photo.remove"
          />
        ) : null}
      </div>
    </Dialog>
  );
}

const STEP = 12;
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [STEP, 0],
  ArrowRight: [-STEP, 0],
  ArrowUp: [0, STEP],
  ArrowDown: [0, -STEP],
};

function CropDialog({
  picture,
  onDone,
}: {
  readonly picture: ImageBitmap;
  readonly onDone: (jpeg: string | null) => void;
}): React.JSX.Element {
  const [crop, setCrop] = useState<Crop>(WHOLE);
  const canvas = useRef<HTMLCanvasElement>(null);
  const held = useRef<{ readonly x: number; readonly y: number } | null>(null);
  useEffect(() => {
    if (canvas.current !== null) drawCrop(canvas.current, picture, crop);
  }, [picture, crop]);
  const move = (dx: number, dy: number): void =>
    setCrop((now) => dragged(picture, now, { dx, dy }, FRAME));
  return (
    <Dialog
      open
      onRequestClose={() => onDone(null)}
      title={t('auth.profilePhoto.crop.title')}
      closeLabel={t('core.action.close')}
      size="sm"
      testId="desktop.photo.crop"
      footer={
        <>
          <Button label={t('core.action.back')} onClick={() => onDone(null)} />
          <Button
            label={t('auth.profilePhoto.crop.save')}
            variant="primary"
            onClick={() => onDone(croppedJpeg(picture, crop))}
            data-testid="desktop.photo.crop.save"
          />
        </>
      }
    >
      <div className="flex flex-col items-center gap-3">
        <canvas
          ref={canvas}
          width={FRAME * 2}
          height={FRAME * 2}
          role="img"
          tabIndex={0}
          aria-label={t('auth.profilePhoto.crop.hint')}
          style={{ width: FRAME, height: FRAME, touchAction: 'none' }}
          className="cursor-grab rounded-full border border-border focus-visible:outline-2 focus-visible:outline-primary active:cursor-grabbing"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            held.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerMove={(event) => {
            const from = held.current;
            if (from === null) return;
            held.current = { x: event.clientX, y: event.clientY };
            move(event.clientX - from.x, event.clientY - from.y);
          }}
          onPointerUp={() => {
            held.current = null;
          }}
          onPointerCancel={() => {
            held.current = null;
          }}
          onKeyDown={(event) => {
            const arrow = ARROWS[event.key];
            if (arrow === undefined) return;
            event.preventDefault();
            move(...arrow);
          }}
          data-testid="desktop.photo.crop.frame"
        />
        <p className="text-center text-small text-text-muted">{t('auth.profilePhoto.crop.hint')}</p>
        <label className="flex w-full items-center gap-3 text-body text-text">
          {t('auth.profilePhoto.crop.zoom')}
          <input
            type="range"
            min={1}
            max={ZOOM_MAX}
            step={0.05}
            value={crop.zoom}
            onChange={(event) => {
              const zoom = Number(event.target.value);
              setCrop((now) => within(picture, { ...now, zoom }));
            }}
            className="h-9 min-w-0 flex-1 accent-primary"
            data-testid="desktop.photo.crop.zoom"
          />
        </label>
      </div>
    </Dialog>
  );
}

/** For an owner, in the form of someone with a photo: takes it away after asking. */
export function RemovePhotoButton({
  userId,
  name,
  disabled,
}: {
  readonly userId: string;
  readonly name: string;
  readonly disabled: boolean;
}): React.JSX.Element | null {
  const edit = usePersonPhotoEdit(userId);
  const [asking, setAsking] = useState(false);
  if (edit === null || (!edit.mayRemove && edit.problem === null)) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <Avatar userId={userId} name={name} size={40} />
        <Button
          label={t('auth.profilePhoto.removeOf')}
          variant="dangerText"
          disabled={disabled || edit.busy}
          onClick={() => setAsking(true)}
          data-testid="desktop.staff.photo"
        />
      </div>
      {edit.problem === null ? null : (
        <p role="alert" className="text-small text-danger">
          {edit.problem}
        </p>
      )}
      <ConfirmDialog
        open={asking}
        title={t('auth.profilePhoto.removeConfirm.title', { name })}
        message={t('auth.profilePhoto.removeConfirm.body', { name })}
        confirmLabel={t('auth.profilePhoto.removeConfirm.confirm')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setAsking(false);
          void edit.remove();
        }}
        onCancel={() => setAsking(false)}
        testId="desktop.staff.photo.confirm"
      />
    </div>
  );
}
