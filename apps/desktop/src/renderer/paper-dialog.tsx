// A signature taken from a photo of signed paper, on the PC: the photo with a box around the
// signature, and beside it the signature as it will be kept. The box finds the signature by itself;
// the person drags it, or a corner of it, where it is wrong. The phone's screen for the same step is
// apps/mobile/src/media/SignaturePaperScreen.tsx.
import {
  draggedRegion,
  handleAt,
  type PaperHandle,
  type PaperSignature,
} from '@bolusi/device/media/paper-signature';
import type { PhotoRegion } from '@bolusi/device/media/signature-photo';
import type { SignatureBitmap } from '@bolusi/device/media/signature-png';
import { t } from '@bolusi/i18n';
import { Banner, Button, Dialog, Spinner } from '@bolusi/ui-web';
import { Camera, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

const percent = (share: number): string => `${share * 100}%`;
/** A corner is taken hold of from this far, in px. */
const REACH = 28;

export function PaperDialog({
  open,
  title,
  paper,
  onRetake,
  onUse,
  onClose,
}: {
  readonly open: boolean;
  readonly title: string;
  /** Null while the photo is opened; 'failed' when it cannot be. */
  readonly paper: PaperSignature | 'failed' | null;
  readonly onRetake: () => void;
  /** Resolve when it is stored; a rejection keeps the dialog to try again. */
  readonly onUse: (signature: SignatureBitmap) => Promise<void>;
  readonly onClose: () => void;
}): React.JSX.Element {
  const source = paper === 'failed' ? null : paper;
  const view = useSyncExternalStore(
    source?.subscribe ?? noSubscribe,
    source?.snapshot ?? noSnapshot,
  );
  const failed = paper === 'failed' || view?.failed === true;
  const signature = view?.signature ?? null;
  const reading = view?.reading ?? true;
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => setSaveFailed(false), [paper]);

  const use = (): void => {
    if (signature === null || reading) return;
    setSaving(true);
    setSaveFailed(false);
    void onUse(signature)
      .catch(() => setSaveFailed(true))
      .finally(() => setSaving(false));
  };

  return (
    <Dialog
      open={open}
      onRequestClose={onClose}
      title={title}
      description={failed ? undefined : t('core.signature.cropHint')}
      closeLabel={t('core.action.close')}
      size="lg"
      testId="desktop.paper"
      banner={
        failed || saveFailed ? (
          <Banner
            tone="danger"
            message={t(failed ? 'core.signature.paperFailed' : 'core.signature.saveFailed')}
          />
        ) : undefined
      }
      aside={
        failed ? undefined : (
          <Button
            label={t('core.camera.retake')}
            icon={Camera}
            variant="text"
            edge="start"
            onClick={onRetake}
            disabled={saving}
            data-testid="desktop.paper.retake"
          />
        )
      }
      footer={
        failed ? (
          <Button
            label={t('core.camera.retake')}
            icon={Camera}
            onClick={onRetake}
            data-testid="desktop.paper.retake"
          />
        ) : (
          <Button
            label={t('core.signature.use')}
            variant="primary"
            onClick={use}
            disabled={reading || signature === null}
            busy={saving}
            data-testid="desktop.paper.use"
          />
        )
      }
    >
      {failed ? null : source === null || view === null ? (
        <div className="flex min-h-[280px] items-center justify-center">
          <Spinner size={24} />
        </div>
      ) : (
        // Beside each other, or under each other in a narrow window.
        <div className="flex flex-col items-center gap-4 [--rest:520px] sm:flex-row sm:[--rest:300px]">
          <div className="flex w-full min-w-0 flex-1 justify-center">
            <PhotoBox paper={source} region={view.region} locked={saving} />
          </div>
          <div className="w-full min-w-0 max-w-[400px] flex-1">
            <div className="flex items-center justify-between">
              <p className="text-body font-semibold text-text">{t('core.signature.result')}</p>
              <Button
                label={t('core.signature.turn')}
                icon={RotateCw}
                variant="text"
                edge="end"
                onClick={source.turn}
                disabled={saving || view.region === null}
                data-testid="desktop.paper.turn"
              />
            </div>
            <div
              className="flex aspect-[5/2] w-full items-center justify-center overflow-hidden rounded-sm border border-border bg-white"
              data-testid="desktop.paper.result"
            >
              {reading ? (
                <Spinner />
              ) : view.uri === null ? (
                <p
                  className="p-4 text-center text-body text-text-muted"
                  data-testid="desktop.paper.none"
                >
                  {t('core.signature.noInk')}
                </p>
              ) : (
                <img
                  src={view.uri}
                  alt={title}
                  className="h-full w-full object-contain"
                  data-testid="desktop.paper.signature"
                />
              )}
            </div>
            {view.cut ? (
              <p role="status" className="mt-2 text-body font-semibold text-warning">
                {t('core.signature.cut')}
              </p>
            ) : null}
          </div>
        </div>
      )}
    </Dialog>
  );
}

const noSubscribe = (): (() => void) => () => undefined;
const noSnapshot = (): null => null;

function PhotoBox({
  paper,
  region,
  locked,
}: {
  readonly paper: PaperSignature;
  readonly region: PhotoRegion | null;
  readonly locked: boolean;
}): React.JSX.Element {
  const held = useRef<{
    readonly handle: PaperHandle;
    readonly from: PhotoRegion;
    readonly x: number;
    readonly y: number;
    readonly box: DOMRect;
  } | null>(null);
  const { uri, width, height } = paper.photo;

  const down = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (locked || region === null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const box = event.currentTarget.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    const handle = handleAt(region, (x - box.left) / box.width, (y - box.top) / box.height, {
      x: REACH / box.width,
      y: REACH / box.height,
    });
    held.current = { handle, from: region, x, y, box };
  };
  const move = (event: React.PointerEvent<HTMLDivElement>): void => {
    const hold = held.current;
    if (hold === null) return;
    const dx = (event.clientX - hold.x) / hold.box.width;
    const dy = (event.clientY - hold.y) / hold.box.height;
    paper.moveTo(draggedRegion(hold.from, hold.handle, dx, dy));
  };
  const up = (): void => {
    if (held.current === null) return;
    held.current = null;
    paper.settle();
  };

  return (
    <div
      // Whole at any window height: the dialog keeps the rest for its title, result and buttons.
      className="relative touch-none select-none overflow-hidden rounded-sm"
      style={{
        aspectRatio: `${width} / ${height}`,
        width: `min(100%, clamp(160px, 100vh - var(--rest), 440px) * ${width / height})`,
      }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      data-testid="desktop.paper.photo"
    >
      <img src={uri} alt="" draggable={false} className="block h-full w-full" />
      {region === null ? null : (
        <div
          className="absolute cursor-move border-2 border-primary shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
          style={{
            left: percent(region.x),
            top: percent(region.y),
            width: percent(region.width),
            height: percent(region.height),
          }}
          data-testid="desktop.paper.box"
        >
          {CORNERS.map((place) => (
            <span
              key={place}
              className={`absolute h-4 w-4 rounded-full border-2 border-primary bg-white ${place}`}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const CORNERS = [
  '-left-2 -top-2 cursor-nwse-resize',
  '-right-2 -top-2 cursor-nesw-resize',
  '-bottom-2 -left-2 cursor-nesw-resize',
  '-bottom-2 -right-2 cursor-nwse-resize',
] as const;
