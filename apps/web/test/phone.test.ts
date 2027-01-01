// The web app on a phone: which window a page opens as, and the browser's Back as the phone's own.
import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('react-native', () => ({ BackHandler: {} }));

import { BackHandler } from 'react-native';

import { onPhone } from '../src/app/on-phone.js';
import { depthOf, installBrowserBack } from '../src/phone/back.js';

const page = (innerWidth: number, innerHeight: number, touch: boolean, screen = [1512, 982]) => ({
  screen: { width: screen[0]!, height: screen[1]! },
  innerWidth,
  innerHeight,
  matchMedia: (query: string) =>
    ({ matches: query === '(pointer: coarse)' && touch }) as MediaQueryList,
});

describe('which window opens', () => {
  test.each([
    ['a phone held upright', 390, 740, true, true],
    ['a phone held sideways', 844, 340, true, true],
    ['a tablet', 800, 1200, true, false],
    ['a tablet held sideways', 1200, 730, true, false],
    ['a PC', 1366, 680, false, false],
    ['a low window on a PC', 1366, 400, false, false],
    ['a window as narrow as a phone on a PC', 420, 900, false, true],
    ['a small tablet held upright', 600, 960, true, true],
    ["half a laptop's screen", 756, 860, false, false],
    ['a phone asked for the desktop site', 980, 1860, true, false],
  ])('%s', (_name, width, height, touch, phone) => {
    expect(onPhone(page(width, height, touch))).toBe(phone);
  });

  test('a tab loaded behind another one has no width yet, and goes by its screen', () => {
    expect(onPhone(page(0, 0, false))).toBe(false);
    expect(onPhone(page(0, 0, true, [390, 844]))).toBe(true);
  });
});

describe('Back', () => {
  /** A tab's history: where Back goes, and what tells the page. */
  function tab() {
    const entries: unknown[] = [null];
    let at = 0;
    const listeners = new Map<string, ((event: unknown) => void)[]>();
    const tell = (type: string, event: unknown = {}): void =>
      listeners.get(type)?.forEach((listener) => listener(event));
    const go = (by: number): void => {
      at += by;
      if (at >= 0) tell('popstate', { state: entries[at] });
    };
    return {
      touch: () => tell('pointerup'),
      back: () => go(-1),
      left: () => at < 0,
      window: {
        history: {
          get state() {
            return entries[at];
          },
          pushState: (state: unknown) => {
            entries.splice(at + 1, Infinity, state);
            at += 1;
          },
          go,
        },
        addEventListener: (type: string, listener: (event: unknown) => void) =>
          listeners.set(type, [...(listeners.get(type) ?? []), listener]),
      } as unknown as Window,
    };
  }
  let phone: ReturnType<typeof tab>;
  beforeEach(() => {
    phone = tab();
    installBrowserBack(phone.window);
    phone.touch();
  });
  const listen = (press: () => boolean) => BackHandler.addEventListener('hardwareBackPress', press);

  test('the page opened last hears it, and only that one', () => {
    const under = vi.fn(() => true);
    const sheet = vi.fn(() => true);
    listen(under);
    const opened = listen(sheet);
    phone.back();
    expect(sheet).toHaveBeenCalledTimes(1);
    expect(under).not.toHaveBeenCalled();
    opened.remove();
    phone.back();
    expect(under).toHaveBeenCalledTimes(1);
    expect(sheet).toHaveBeenCalledTimes(1);
  });

  test('it leaves the site only once nothing in the app goes back', () => {
    let deep = 3;
    listen(() => {
      deep -= 1;
      return deep >= 0;
    });
    for (let press = 0; press < 3; press += 1) phone.back();
    expect(phone.left()).toBe(false);
    // At the top of the app: this press is the last one the page takes, the next leaves.
    phone.back();
    expect(phone.left()).toBe(false);
    phone.back();
    expect(phone.left()).toBe(true);
  });

  test('it keeps working for as long as the page is touched between presses', () => {
    const press = vi.fn(() => true);
    listen(press);
    for (let times = 0; times < 30; times += 1) {
      phone.back();
      phone.touch();
    }
    expect(press).toHaveBeenCalledTimes(30);
    expect(phone.left()).toBe(false);
  });

  test("another page's history entry holds none of ours", () => {
    expect(depthOf(null)).toBe(0);
    expect(depthOf({ bolusiBack: 'x' })).toBe(0);
    expect(depthOf({ bolusiBack: 4 })).toBe(4);
  });
});
