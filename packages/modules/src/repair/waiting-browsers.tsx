// Browsers waiting for an owner's approval, in Perlu dicek (owner decision 2026-12-13: a Manajer's
// or bookkeeper's new browser for the web back office waits for an owner). Each is a row as
// Perangkat shows it; a row opens Perangkat, where it is approved with its confirmation. Read from
// the server as Perlu dicek opens and each minute it is looked at: online only, nothing kept. The
// phone and the PC lay this out; the state lives here.
import { useEffect, useRef, useState } from 'react';

import { FRESH_MS, type FrontPort } from '../screen-kit/index.js';
import { onPulled } from '../screen-kit/pulled.js';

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
 * The browsers waiting for this person: none while it loads, until it can be read (offline: the
 * phone's notification and Perangkat itself still say so), and for someone who may not decide. Read
 * again when the app comes back in front and each minute it stays there, so one that asks while
 * Perlu dicek is open shows up, and one answered elsewhere goes. A new port on a re-render does not
 * read again.
 */
export function useWaitingBrowsers(
  port: WaitingBrowsersPort | undefined,
  front: FrontPort,
): readonly WaitingBrowser[] {
  const portRef = useRef(port);
  portRef.current = port;
  const present = port !== undefined;
  const [waiting, setWaiting] = useState<readonly WaitingBrowser[]>([]);
  useEffect(() => {
    if (!present) {
      setWaiting([]);
      return undefined;
    }
    let live = true;
    let asked = 0;
    const read = (): void => {
      const ask = (asked += 1);
      portRef.current?.load().then(
        (list) => {
          if (live && ask === asked) setWaiting(list.waiting);
        },
        // The next read fills it in.
        () => undefined,
      );
    };
    read();
    const beat = setInterval(() => {
      if (front.inFront()) read();
    }, FRESH_MS);
    const stop = front.subscribe(read);
    const stopPulled = onPulled(read);
    return () => {
      live = false;
      clearInterval(beat);
      stop();
      stopPulled();
    };
  }, [present, front]);
  return waiting;
}
