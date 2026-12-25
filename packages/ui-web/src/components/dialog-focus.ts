// Where the keyboard goes when a dialog opens and closes. Opened, it is in the first field, else on
// the dialog itself: on the close button, Enter threw away what was typed. Closed, it is back on
// what opened the dialog, so Tab goes on from there instead of from the top of the window.
import { useCallback, useEffect, useState, type RefObject } from 'react';

/** Each open dialog's opener, for one that opens another and closes behind it. */
const openers = new WeakMap<Element, readonly HTMLElement[]>();

const FIELD =
  'input:not([type="hidden"], [type="file"], :disabled, [tabindex="-1"]), textarea:not(:disabled), select:not(:disabled)';

/** What has the keyboard now, then what to go back to instead should that be gone by then. */
function openersNow(): readonly HTMLElement[] {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return [];
  // A menu's items go with it; the button it hangs from stays.
  const menu = active.closest('[role="menu"]')?.getAttribute('aria-labelledby');
  const trigger = menu == null ? null : document.getElementById(menu);
  const dialog = active.closest('[role="dialog"]');
  return [trigger ?? active, ...(dialog === null ? [] : (openers.get(dialog) ?? []))];
}

function firstField(dialog: HTMLElement): HTMLElement | undefined {
  const box = dialog.getBoundingClientRect();
  return [...dialog.querySelectorAll<HTMLElement>(FIELD)].find((field) => {
    // One further down is not scrolled to: the dialog is read from its top.
    const at = field.getBoundingClientRect();
    return field.checkVisibility?.() !== false && at.bottom <= box.bottom;
  });
}

/** For a Radix dialog's content. `open` is whether the dialog shows. */
export function useDialogFocus(open: boolean): {
  readonly ref: (dialog: HTMLElement | null) => void;
  readonly onOpenAutoFocus: (event: Event) => void;
  readonly onCloseAutoFocus: (event: Event) => void;
} {
  // Read as it opens, before a field of its own takes the keyboard.
  const [opened, setOpened] = useState(() => ({ open, by: open ? openersNow() : [] }));
  if (opened.open !== open) setOpened({ open, by: open ? openersNow() : opened.by });
  const { by } = opened;
  const ref = useCallback(
    (dialog: HTMLElement | null) => {
      if (dialog !== null) openers.set(dialog, by);
    },
    [by],
  );
  return {
    ref,
    onOpenAutoFocus: (event) => {
      const dialog = event.currentTarget;
      if (!(dialog instanceof HTMLElement)) return;
      event.preventDefault();
      const field = firstField(dialog);
      (field ?? dialog).focus({ preventScroll: true });
      if (field instanceof HTMLInputElement) field.select();
    },
    onCloseAutoFocus: (event) => {
      event.preventDefault();
      // The next dialog or page may have the keyboard already.
      const { activeElement } = document;
      if (activeElement !== null && activeElement !== document.body) return;
      by.find((opener) => opener.isConnected && !opener.matches(':disabled'))?.focus({
        preventScroll: true,
      });
    },
  };
}

/**
 * Gives the dialog's main button the keyboard once it can be pressed, such as the shutter when the
 * camera has started; whoever moved on to something else in the meantime stays there.
 */
export function useFocusOnceReady(button: RefObject<HTMLElement | null>, ready: boolean): void {
  useEffect(() => {
    const { activeElement } = document;
    if (!ready || button.current === null) return;
    if (activeElement === null || activeElement.contains(button.current)) button.current.focus();
  }, [button, ready]);
}
