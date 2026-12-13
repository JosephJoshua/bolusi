import { expect, test } from 'vitest';

import { browserName } from '../src/renderer/auth/browser-name.js';

const on = (browser: string, system: string): string => `${browser} di ${system}`;

test('a browser suggests its own name from what it says about itself', () => {
  const chromeWin =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
  const edge = `${chromeWin} Edg/142.0.0.0`;
  const safariMac =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
  const firefoxLinux = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
  const chromeAndroid =
    'Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36';

  expect(browserName(chromeWin, on)).toBe('Chrome di Windows');
  expect(browserName(edge, on)).toBe('Edge di Windows');
  expect(browserName(safariMac, on)).toBe('Safari di Mac');
  expect(browserName(firefoxLinux, on)).toBe('Firefox di Linux');
  expect(browserName(chromeAndroid, on)).toBe('Chrome di Android');
  expect(browserName('Mozilla/5.0 (Windows NT 10.0)', on)).toBe('Windows');
  expect(browserName('curl/8', on)).toBe('');
});
