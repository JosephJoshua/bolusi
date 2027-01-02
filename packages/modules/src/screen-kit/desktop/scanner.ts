// A USB barcode scanner is a keyboard: it types the code wherever the cursor stands and presses
// Enter. On a page that sells by barcode that must never press a button or fill a quantity, so the
// page listens for it: keys that mostly follow each other faster than anyone types, ending in Enter,
// are a scan. People's typing passes through untouched.
//
// On Windows a key's time is when the browser read it, not when it was pressed. A PC busy for a
// moment reads one key late and the waiting ones at once, so a slow key never decides by itself.
import { useEffect, useRef, type RefObject } from 'react';

import { overlayOpen, typingInField } from './index.js';

/** Between two keys of a scan. The fastest typist leaves twice as long. */
export const SCAN_GAP_MS = 50;
/** Fewer keys than this in a row are a person's. */
export const SCAN_MIN_KEYS = 4;
/** A scan may stall this long on a busy PC; cut there, its tail would pass for another code. */
export const SCAN_STALL_MS = 300;
/** Longer than this between two keys in the search, and what stood there is not part of the scan. */
export const SEARCH_PAUSE_MS = 1_000;

export interface Scanner {
  /** The page a scan is for: a field outside it (a chat beside the page) keeps what is typed there. */
  readonly page: RefObject<HTMLElement | null>;
  /** The page's search, which takes a code like any typing; nothing in it is put back. */
  readonly search: RefObject<HTMLInputElement | null>;
  /**
   * What the page's other fields hold as a key goes down in one of them; the result puts it back
   * when the keys turn out to be a scan. Left out where the search is the only field of `page`.
   */
  readonly mark?: (() => () => void) | undefined;
  readonly onScan: (code: string) => void;
  /**
   * The window's own, for a scan on a page that takes none: it waits while any page listens, and
   * leaves every field to what is typed in it.
   */
  readonly fallback?: boolean | undefined;
}

/** How many pages on screen take scans themselves. */
let pagesListening = 0;

interface Burst {
  code: string;
  at: number;
  /** How many of its keys came within SCAN_GAP_MS of the one before, and how many later. */
  fast: number;
  slow: number;
  readonly putBack: (() => void) | null;
}

/** Whether these keys are a scanner's: at most one in three came late. A person's nearly all do. */
const isScan = ({ fast, slow }: Burst): boolean => fast > 0 && fast >= slow * 2;

/** Hands each scanned code to `onScan`, wherever on the page the cursor stands; never with a dialog up. */
export function useScanner(scanner: Scanner): void {
  const latest = useRef(scanner);
  latest.current = scanner;
  const fallback = scanner.fallback === true;
  useEffect(() => {
    if (fallback) return undefined;
    pagesListening += 1;
    return () => {
      pagesListening -= 1;
    };
  }, [fallback]);
  useEffect(() => {
    let burst: Burst | null = null;
    // What the search took without a pause: all of a code, however its keys stalled on their way.
    // The fast keys alone may be only its tail, which can be another item's code.
    let searched = { text: '', at: 0 };
    const start = (event: KeyboardEvent): Burst | null => {
      const { page, search, mark } = latest.current;
      const field = typingInField(event.target);
      if (overlayOpen() || (fallback && pagesListening > 0)) return null;
      if (field && page.current?.contains(event.target as Node) !== true) return null;
      return {
        code: event.key,
        at: event.timeStamp,
        fast: 0,
        slow: 0,
        putBack: field && event.target !== search.current ? (mark?.() ?? null) : null,
      };
    };
    const onKey = (event: KeyboardEvent): void => {
      // A scanner holds Shift for a capital.
      if (event.key === 'Shift') return;
      const gap = burst === null ? Infinity : event.timeStamp - burst.at;
      const running = gap <= SCAN_STALL_MS ? burst : null;
      burst = null;
      if (running !== null) {
        if (gap <= SCAN_GAP_MS) running.fast += 1;
        else running.slow += 1;
      }
      const inSearch = event.target === latest.current.search.current;
      const before = event.timeStamp - searched.at <= SEARCH_PAUSE_MS ? searched.text : '';
      if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.repeat) {
        return;
      }
      // A shortcut may have moved the cursor into a field halfway: from there on it is typing.
      if (fallback && typingInField(event.target)) return;
      if (event.key === 'Enter') {
        // Entered by a scanner or by hand, the next key begins another code.
        searched = { text: '', at: 0 };
        if (running === null || running.code.length < SCAN_MIN_KEYS) return;
        if (!isScan(running) || overlayOpen()) return;
        // Not for the button or the field the cursor happens to be on.
        event.preventDefault();
        event.stopPropagation();
        running.putBack?.();
        latest.current.onScan(inSearch ? before : running.code);
        return;
      }
      if (event.key.length !== 1) {
        searched = { text: '', at: 0 };
        return;
      }
      searched = {
        text: inSearch ? before + event.key : '',
        at: event.timeStamp,
      };
      if (running === null) {
        burst = start(event);
        return;
      }
      // A space in a code would press the button the cursor is on.
      if (event.key === ' ' && isScan(running) && !typingInField(event.target)) {
        event.preventDefault();
      }
      running.code += event.key;
      running.at = event.timeStamp;
      burst = running;
    };
    // A press of the mouse is a person's: what was typed before it is no part of a scan after it.
    const onPress = (): void => {
      burst = null;
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPress, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPress, true);
    };
  }, [fallback]);
}
