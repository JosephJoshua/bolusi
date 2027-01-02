// What a browser prints is the tab itself, so the page to print stands in the tab, without the app,
// until the person is back: an iPhone draws the paper again after "afterprint".
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { printHtml } from '../src/renderer/print-page.js';

const page = (name: string): string =>
  `<!doctype html><html><head><title>${name}</title><style>@page { size: 80mm 90mm; } .r { color: #000; }</style></head><body><div class="r">${name}</div></body></html>`;
const laidOut = (): (string | undefined)[] =>
  [...document.querySelectorAll('body > [data-print-page]')].map(
    (each) => each.shadowRoot?.querySelector('body')?.textContent,
  );

beforeEach(() => {
  vi.useFakeTimers();
  document.head.innerHTML = '<title>Bolusi</title><style>body { position: fixed; }</style>';
  document.body.innerHTML = '<div id="root">Penjualan berhasil</div>';
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('prints from the tab itself, with only the page on the paper', async () => {
  const print = vi.spyOn(window, 'print').mockImplementation(() => {
    expect(laidOut()).toEqual(['Struk J-1']);
    expect(document.title).toBe('Struk J-1');
    expect(document.head.textContent).toContain('size: 80mm 90mm');
    expect(document.head.textContent).not.toContain('.r {');
    expect(document.head.textContent).toContain('body > :not([data-print-page]) { display: none');
  });
  await printHtml(page('Struk J-1'));
  expect(print).toHaveBeenCalledTimes(1);
  expect(document.querySelector('iframe')).toBeNull();
});

it('keeps the page after "afterprint", and puts the tab back at the next touch', async () => {
  vi.spyOn(window, 'print').mockImplementation(() => undefined);
  await printHtml(page('Struk J-1'));
  window.dispatchEvent(new Event('afterprint'));
  const touch = (): unknown =>
    document.getElementById('root')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  // A second tap on "Cetak struk" while the print window is still opening.
  touch();
  expect(laidOut()).toHaveLength(1);

  vi.advanceTimersByTime(3_000);
  touch();
  expect(laidOut()).toHaveLength(0);
  expect(document.title).toBe('Bolusi');
  expect(document.head.querySelectorAll('style')).toHaveLength(1);
});

it('prints the second page alone when the first was never touched away', async () => {
  vi.spyOn(window, 'print').mockImplementation(() => undefined);
  await printHtml(page('Struk J-1'));
  await printHtml(page('Struk J-2'));
  expect(laidOut()).toEqual(['Struk J-2']);
  vi.advanceTimersByTime(3_000);
  window.dispatchEvent(new Event('keydown'));
  expect(document.title).toBe('Bolusi');
});

it('puts the tab back when the browser refuses to print', async () => {
  vi.spyOn(window, 'print').mockImplementation(() => {
    throw new Error('refused');
  });
  await expect(printHtml(page('Struk J-1'))).rejects.toThrow('refused');
  expect(laidOut()).toHaveLength(0);
  expect(document.title).toBe('Bolusi');
});
