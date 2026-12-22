import type { RecordPage } from './record-page.js';
import { useJustReplaced } from './settled.js';

/**
 * Hands the page's moves to `onMove`, except the main button's for a moment after another step took
 * its spot ("Pesan" becomes "Terima barang"): the second tap of a double tap lands on nothing. The
 * button is held, not greyed, so it does not flash.
 */
export function useRecordMove<Move>(
  page: RecordPage<Move> | undefined,
  onMove: (move: Move) => void,
): (move: Move) => void {
  const held = useJustReplaced(page?.primary?.id ?? null);
  return (move) => {
    if (held && move === page?.primary?.move) return;
    onMove(move);
  };
}
