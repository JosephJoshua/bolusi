/** A phone's shorter side, in CSS pixels; a tablet's is longer (Material's compact width). */
const PHONE_SIDE = 600;
/** The narrowest window the PC's pages are laid out for, such as half a small laptop's screen. */
const PC_WIDTH = 720;

/**
 * Whether this page opens as the phone app: on a phone, whichever way it is held, and in a window
 * too narrow for the PC's pages. Decided as the page opens, so turning the phone or its keyboard
 * never swaps the app under the person. "Situs desktop" in the browser's menu reports a computer's
 * width, which opens the PC's pages. A tab loaded behind another one may have no width yet: its
 * screen's counts.
 */
export function onPhone(
  page: Pick<Window, 'innerWidth' | 'innerHeight' | 'matchMedia'> & {
    readonly screen: Pick<Screen, 'width' | 'height'>;
  } = window,
) {
  const width = page.innerWidth || page.screen.width;
  const height = page.innerHeight || page.screen.height;
  if (width < PC_WIDTH) return true;
  return height < PHONE_SIDE && page.matchMedia('(pointer: coarse)').matches;
}
