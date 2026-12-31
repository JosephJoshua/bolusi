// When a store's servisan fall well below its usual (product-scope.md, "Servisan staff did not
// record"). Weeks of a small store vary more, so it takes a deeper fall to stand out: tried on years
// of the stores' old servisan, these limits showed a busy store about twice a year.

/** Weeks the usual is the average of. */
export const USUAL_WEEKS = 8;
/** Servisan a week from which a store counts as busy (about 7 a day). */
const BUSY_WEEK = 49;
const BUSY_SHARE = 0.7;
const QUIET_SHARE = 0.6;

/**
 * The usual week's servisan when the last one is well below it, else null. `weeks` holds the usual
 * weeks, oldest first; a store that had nothing in the oldest is too new to have a usual.
 */
export function wellBelowUsual(count: number, weeks: readonly number[]): number | null {
  if (weeks.length !== USUAL_WEEKS || weeks[0] === 0) return null;
  const usual = weeks.reduce((sum, week) => sum + week, 0) / USUAL_WEEKS;
  const share = usual >= BUSY_WEEK ? BUSY_SHARE : QUIET_SHARE;
  // Below that share, and further than chance alone takes a week with this few servisan.
  return count < usual * share && count <= usual - 2 * Math.sqrt(usual) ? Math.round(usual) : null;
}
