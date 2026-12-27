/** The pages of a supplier's nota on the whole screen. */
import type { ThumbnailLoader } from '../../screen-kit/index.js';
import { PaperViewer, type PaperViewerPage } from '../../screen-kit/screens/paper-viewer.js';
import { tp } from '../i18n.js';
import { usePurchasingRuntime } from '../runtime.js';

const NO_PHOTO: ThumbnailLoader = () => Promise.resolve({ kind: 'unavailable' });

export function NotaViewer({
  pages,
  index,
  onClose,
  testID,
}: {
  readonly pages: readonly PaperViewerPage[];
  readonly index: number;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const runtime = usePurchasingRuntime();
  return (
    <PaperViewer
      load={runtime.loadPhoto ?? NO_PHOTO}
      pages={pages}
      index={index}
      position={(number, total) =>
        total === 1
          ? tp('purchasing.receive.nota.camera')
          : tp('purchasing.receive.nota.pageOf', { number, pages: total })
      }
      words={{
        unavailable: tp('purchasing.receive.nota.photoUnavailable'),
        mismatch: tp('purchasing.receive.nota.photoMismatch'),
      }}
      onClose={onClose}
      testID={testID}
    />
  );
}
