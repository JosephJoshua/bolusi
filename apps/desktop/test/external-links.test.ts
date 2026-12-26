import { describe, expect, it } from 'vitest';

import { opensExternally } from '../src/main/external-links.js';

describe('links the counter app opens outside itself', () => {
  it('opens a WhatsApp message link', () => {
    expect(opensExternally('https://wa.me/6281234567890?text=Halo')).toBe(true);
  });

  it('opens the store spot on Google Maps', () => {
    expect(opensExternally('https://maps.google.com/?q=-0.861453,134.062042')).toBe(true);
  });

  it('opens a web address a colleague sent in Chat', () => {
    for (const url of [
      'https://www.google.com/search?q=x',
      'http://sumberjaya.example/lcd',
      'https://toko.example:8443/',
    ]) {
      expect(opensExternally(url), url).toBe(true);
    }
  });

  it('keeps every other scheme, and an address with a login part, inside the window', () => {
    for (const url of [
      'https://user@wa.me/6281234567890',
      'https://bca.co.id:x@example.com/',
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
      'data:text/html,x',
      'whatsapp://send?phone=62',
      'ms-settings:privacy',
      'tel:0812',
      '//example.com',
      'not a url',
    ]) {
      expect(opensExternally(url), url).toBe(false);
    }
  });
});
