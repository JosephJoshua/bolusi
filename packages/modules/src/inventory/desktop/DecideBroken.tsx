// Broken pieces of a Kiriman on the counter PC: the photo the receiving store takes of them, and the
// dialog where the sending owner sees it and says, part by part, which store pays.
import { t } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import {
  CaptureTile,
  ConfirmDialog,
  IconChoice,
  PhotoFace,
  PhotoViewer,
  TextArea,
} from '@bolusi/ui-web';
import { Store } from 'lucide-react';
import { useState } from 'react';

import { TaskDialog } from '../../screen-kit/desktop/index.js';
import { ti, type InventoryKey } from '../i18n.js';
import { useDecideBroken } from '../transfers/actions.js';
import {
  damageBy,
  damageLines,
  useDamagePhoto,
  usePayerChoices,
} from '../transfers/damage-view.js';
import { brokenLines } from '../transfers/form.js';
import { MAX_TRANSFER_NOTE } from '../transfers/operations.js';
import type { TransferDamageRow, TransferDetailRow } from '../transfers/queries.js';
import { discardCopy } from './dialogs.js';

const photoLabels = () => ({
  unavailable: ti('inventory.transfer.broken.photoMissing'),
  mismatch: ti('inventory.transfer.broken.photoMismatch'),
});

/** The photo of what came in broken: the camera until there is one, then the photo. */
export function DamageSlot({
  photo,
  onCapture,
  testId,
}: {
  readonly photo: MediaRef | null;
  readonly onCapture: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const state = useDamagePhoto(photo);
  return (
    <div className="w-56">
      <CaptureTile
        label={ti('inventory.transfer.broken.photo')}
        actionLabel={ti(
          photo === null ? 'inventory.use.rusakPhotoTake' : 'inventory.use.rusakPhotoRetake',
        )}
        state={photo === null ? null : state}
        labels={photoLabels()}
        onCapture={onCapture}
        testId={testId}
      />
    </div>
  );
}

/** That photo full size. */
export function DamagePhotoViewer({
  photo,
  about,
  onClose,
}: {
  readonly photo: MediaRef;
  /** The line under the title: which Kiriman it belongs to. */
  readonly about: string;
  readonly onClose: () => void;
}): React.JSX.Element {
  const state = useDamagePhoto(photo);
  return (
    <PhotoViewer
      photos={[
        {
          key: photo.mediaId,
          caption: ti('inventory.transfer.broken.photo'),
          group: about,
          state,
        },
      ]}
      index={0}
      onIndexChange={() => undefined}
      onClose={onClose}
      labels={{
        ...photoLabels(),
        close: t('core.action.close'),
        // One photo: there is none before or after it, and nothing is saved from here.
        previous: '',
        next: '',
        download: '',
        position: () => about,
      }}
    />
  );
}

function Report({
  damage,
  onOpen,
  testId,
}: {
  readonly damage: TransferDamageRow;
  readonly onOpen: (photo: MediaRef) => void;
  readonly testId: string;
}): React.JSX.Element {
  const { photo } = damage;
  const state = useDamagePhoto(photo);
  return (
    <div className="flex items-start gap-4" data-testid={testId}>
      {photo === null ? null : (
        <button
          type="button"
          aria-label={ti('inventory.transfer.broken.openPhoto')}
          onClick={() => onOpen(photo)}
          className="block aspect-[4/3] w-48 shrink-0 cursor-zoom-in overflow-hidden rounded-sm border border-border"
          data-testid={`${testId}.photo`}
        >
          <PhotoFace
            state={state}
            labels={photoLabels()}
            alt={ti('inventory.transfer.broken.photo')}
          />
        </button>
      )}
      <div className="min-w-0">
        <p className="text-body font-semibold text-text">{damageLines(damage)}</p>
        {damage.note === null ? null : <p className="text-body text-text">{damage.note}</p>}
        <p className="text-small text-text-muted">{damageBy(damage)}</p>
      </div>
    </div>
  );
}

/** The sending owner sees what came in broken and says, part by part, which store pays. */
export function DecideBrokenDialog({
  transfer,
  onClose,
  onDone,
}: {
  readonly transfer: TransferDetailRow;
  readonly onClose: () => void;
  /** Gets who pays, to say on the transfer. */
  readonly onDone: (said: InventoryKey) => void;
}): React.JSX.Element {
  const form = useDecideBroken(transfer, onDone);
  const choicesOf = usePayerChoices(transfer);
  const lines = brokenLines(transfer);
  const reports = transfer.damages.filter((damage) => damage.waits);
  // One report of one part names it, and how many, right above the question.
  const named = lines.length === 1 && reports.length === 1;
  const [zoomed, setZoomed] = useState<MediaRef | null>(null);
  const testId = 'inventory.desk.decideBroken';
  return (
    <TaskDialog
      title={ti('inventory.transfer.broken.decideTitle')}
      description={transfer.transferNumber}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.transfer.settle.save')}
      onSubmit={form.ask}
      submitDisabled={!form.ready}
      hint={form.ready ? null : ti('inventory.transfer.broken.pickFirst')}
      size="lg"
      testId={testId}
    >
      {reports.map((damage) => (
        <Report
          key={damage.id}
          damage={damage}
          onOpen={setZoomed}
          testId={`${testId}.report.${damage.id}`}
        />
      ))}
      {lines.map((line) => (
        <IconChoice
          key={line.itemId}
          label={
            named
              ? ti('inventory.transfer.broken.decideTitle')
              : `${line.name} · ${ti('inventory.transfer.broken.open', { count: line.broken })}`
          }
          options={choicesOf(line).map((choice) => ({ ...choice, icon: Store }))}
          value={form.payers[line.itemId] ?? null}
          onChange={(payer) => form.pick(line.itemId, payer)}
          testId={`${testId}.line.${line.itemId}`}
        />
      ))}
      <TextArea
        label={ti('inventory.transfer.broken.decideNote')}
        value={form.note}
        onChange={(event) => form.setNote(event.target.value)}
        maxLength={MAX_TRANSFER_NOTE}
        rows={2}
        data-testid={`${testId}.note`}
      />
      {form.confirming === null ? null : (
        <ConfirmDialog
          open
          title={ti('inventory.transfer.broken.confirmTitle')}
          message={form.confirming}
          confirmLabel={ti('inventory.transfer.broken.confirm')}
          cancelLabel={t('core.action.back')}
          closeLabel={t('core.action.close')}
          onConfirm={form.save}
          onCancel={form.back}
          testId={`${testId}.confirm`}
        />
      )}
      {zoomed === null ? null : (
        <DamagePhotoViewer
          photo={zoomed}
          about={transfer.transferNumber}
          onClose={() => setZoomed(null)}
        />
      )}
    </TaskDialog>
  );
}
