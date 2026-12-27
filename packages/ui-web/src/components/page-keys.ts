// Which key presses are the page's own shortcuts, and which belong to a field or a dialog.

/**
 * Whether a key press was meant for a field rather than for the page. A sheet whose cell takes
 * the first key, or a pad drawn on by keys, says so itself with `data-takes-typing`.
 */
export function typingInField(target: EventTarget | null): boolean {
  if (target instanceof Element && target.hasAttribute('data-takes-typing')) return true;
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/**
 * Whether a dialog or menu is up: it owns the keyboard, Escape included, so page shortcuts stand
 * down. (A filter's popover is a dialog too; a tooltip is not, so hovering never mutes the keys.)
 */
export function overlayOpen(): boolean {
  return document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null;
}
