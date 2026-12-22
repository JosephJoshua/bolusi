// Browsers waiting for an owner's approval, in Perlu dicek (owner decision 2026-12-13: a Manajer's
// or bookkeeper's new browser for the web back office waits for an owner). Each is a row as
// Perangkat shows it; a row opens Perangkat, where it is approved with its confirmation. Read from
// the server once as Perlu dicek opens: online only, nothing kept. The phone and the PC lay this
// out; the state lives here.
import { useEffect, useRef, useState } from 'react';

import type { AttentionLine } from './attention.js';

/** A waiting browser as Perangkat's list shows it. */
export interface WaitingBrowser {
  readonly id: string;
  /** "Chrome di Windows · Rina". */
  readonly name: string;
  /** "Diminta oleh Rina · 6 menit lalu". */
  readonly detail: string;
}

/** Perangkat's list as the server has it now, and opening Perangkat (device `DeviceControls`). */
export interface WaitingBrowsersPort {
  readonly load: () => Promise<{ readonly waiting: readonly WaitingBrowser[] }>;
  readonly onOpen: () => void;
}

/** The browser as a Perlu dicek row: its name, and who asked when. */
export function waitingBrowserLine(browser: WaitingBrowser): AttentionLine {
  return {
    what: browser.name,
    value: null,
    on: null,
    note: null,
    meta: browser.detail,
    tone: 'text',
  };
}

/**
 * The browsers waiting for this person: none while it loads, when it cannot be read (offline: the
 * phone's notification and Perangkat itself still say so), and for someone who may not decide. A new
 * port on a re-render does not read again: once per visit.
 */
export function useWaitingBrowsers(
  port: WaitingBrowsersPort | undefined,
): readonly WaitingBrowser[] {
  const portRef = useRef(port);
  portRef.current = port;
  const present = port !== undefined;
  const [waiting, setWaiting] = useState<readonly WaitingBrowser[]>([]);
  useEffect(() => {
    const current = portRef.current;
    if (current === undefined) return;
    let live = true;
    void (async () => {
      let next: readonly WaitingBrowser[] = [];
      try {
        next = (await current.load()).waiting;
      } catch {
        next = [];
      }
      if (live) setWaiting(next);
    })();
    return () => {
      live = false;
    };
  }, [present]);
  return waiting;
}
