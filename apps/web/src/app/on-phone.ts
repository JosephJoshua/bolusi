/** A phone's shorter side, in CSS pixels; a tablet's is longer (Material's compact width). */
const PHONE_SIDE = 600;

/**
 * Whether this page opens as the phone app: on a phone, whichever way it is held, and in a window
 * as narrow as one. Decided as the page opens, so turning the phone or its keyboard never swaps the
 * app under the person. "Situs desktop" in the browser's menu reports a computer's width, which
 * opens the PC's pages.
 */
export function onPhone(page: Pick<Window, 'innerWidth' | 'innerHeight' | 'matchMedia'> = window) {
  if (page.innerWidth < PHONE_SIDE) return true;
  return page.innerHeight < PHONE_SIDE && page.matchMedia('(pointer: coarse)').matches;
}
