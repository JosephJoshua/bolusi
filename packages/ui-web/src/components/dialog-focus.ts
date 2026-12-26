// Where the keyboard goes when a dialog opens and closes. Opened, it is on the answer marked for it
// (a confirm's), else in the field the dialog begins with, else on the dialog itself: on the close
// button, Enter threw away what was typed. Closed, it is back on what opened the dialog, so Tab goes
// on from there instead of from the top of the window.
import { useCallback, useEffect, useState, type RefObject } from 'react';

/** Each open dialog's opener, for one that opens another and closes behind it. */
const openers = new WeakMap<Element, readonly HTMLElement[]>();

const TABBABLE =
  'input:not([type="hidden"], :disabled, [tabindex="-1"]), textarea:not(:disabled), select:not(:disabled), button:not(:disabled, [tabindex="-1"]), a[href], [tabindex="0"]';
/** Fields a person types in, as against a tick or a file. */
const TYPED =
  'textarea, input:not([type="checkbox"], [type="radio"], [type="file"], [type="range"], [type="color"])';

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

/** Where a dialog's keyboard starts; undefined for the dialog itself. */
function startOf(dialog: HTMLElement): HTMLElement | undefined {
  const answer = dialog.querySelector<HTMLElement>('[data-dialog-focus]');
  if (answer !== null) return answer;
  const first = [
    ...dialog.querySelectorAll<HTMLElement>(`[data-dialog-body] :is(${TABBABLE})`),
  ].find((control) => control.checkVisibility?.() !== false);
  // One further down is not scrolled to: the dialog is read from its top.
  const inView =
    first !== undefined &&
    first.getBoundingClientRect().bottom <= dialog.getBoundingClientRect().bottom;
  return inView && first.matches(TYPED) ? first : undefined;
}

/** For a Radix dialog's content. `open` is whether the dialog shows; `named`, what to start on. */
export function useDialogFocus(
  open: boolean,
  named?: RefObject<HTMLElement | null>,
): {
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
      const start = named?.current ?? startOf(dialog);
      (start ?? dialog).focus({ preventScroll: true });
      if (start instanceof HTMLInputElement) start.select();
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

/** Longer than any double click, so a third, meant one gets through. */
const DOUBLE_CLICK_MS = 500;

/**
 * The second click of a double click that closed a dialog lands on what was behind it, where it
 * would press a row or a button nobody meant. It is dropped.
 */
export function useNoClickThrough(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    // Held, for the timer may outlive the page that set it.
    const page = window;
    return () => {
      const drop = (event: MouseEvent): void => {
        // A first click after the close is meant, and so is the one after it.
        if (event.detail < 2) {
          page.removeEventListener('click', drop, true);
          return;
        }
        event.preventDefault();
        event.stopPropagation();
      };
      page.addEventListener('click', drop, true);
      setTimeout(() => page.removeEventListener('click', drop, true), DOUBLE_CLICK_MS);
    };
  }, [open]);
}
