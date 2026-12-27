// The browser's Back as Android's hardware back (`BackHandler`, which React Native's web port leaves
// empty): an open sheet closes, a page goes back, and at the top of the app it leaves the site.
//
// A page hears Back only by having somewhere of its own to go back to, so entries of its own lie
// under it. They are put there as the person touches the page, several at once: a browser passes
// over entries a page made while nobody touched it, so none could be put back after each press.
import { BackHandler } from 'react-native';

type Press = () => boolean | null | undefined;

/** Back presses in a row, with no touch between them, that the app still hears. */
const DEEP = 10;
const KEY = 'bolusiBack';

export function depthOf(state: unknown): number {
  const depth = (state as Record<string, unknown> | null)?.[KEY];
  return typeof depth === 'number' ? depth : 0;
}

export function installBrowserBack(page: Window = window): void {
  const presses: Press[] = [];
  let depth = depthOf(page.history.state);

  const refill = (): void => {
    while (depth < DEEP) {
      depth += 1;
      page.history.pushState({ [KEY]: depth }, '');
    }
  };
  page.addEventListener('pointerup', refill, true);
  page.addEventListener('keydown', refill, true);

  page.addEventListener('popstate', (event) => {
    const before = depth;
    depth = depthOf(event.state);
    if (depth >= before) return;
    // The latest to listen answers first, as on Android.
    if ([...presses].reverse().some((press) => press() === true)) return;
    // Nothing here to go back to: down to the page's own entry, so the next Back leaves the site.
    if (depth > 0) page.history.go(-depth);
  });

  Object.assign(BackHandler, {
    addEventListener: (_event: string, press: Press) => {
      presses.push(press);
      return {
        remove: () => {
          const at = presses.lastIndexOf(press);
          if (at >= 0) presses.splice(at, 1);
        },
      };
    },
  });
}
