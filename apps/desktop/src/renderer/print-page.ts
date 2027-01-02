// Printing one page from a browser. It is the tab itself that prints: on paper the app is hidden and
// the page to print stands in its place. An iPhone draws the paper again at a second tap or a changed
// option, long after print() and "afterprint", so whatever it draws then must still be the page.

/**
 * How long after asking to print a touch is still taken for an impatient second tap: an iPhone
 * answers at once, then takes a moment to draw the paper and open its print window.
 */
const OPENING_MS = 3_000;

/** Puts the tab back as it was; null while nothing is laid out to print. */
let clear: (() => void) | null = null;

/** The app may fix its height or stop its scrolling; on paper only the page's own rules count. */
const ONLY_THE_PAGE = `
@media screen { body > [data-print-page] { display: none !important; } }
@media print {
  html, body { display: block !important; position: static !important; width: auto !important;
    height: auto !important; min-height: 0 !important; max-height: none !important;
    overflow: visible !important; transform: none !important; }
  body > :not([data-print-page]) { display: none !important; }
  body > [data-print-page] { all: initial !important; display: block !important; }
}`;

/** What says the person is back at the app: no touch or key reaches it under a print window. */
const BACK = ['pointerdown', 'keydown'] as const;

/** The sheet's size and margins (`@page`, with a footer's own braces) count only in the tab itself. */
const SHEET_RULES = /@page[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g;

/** Lays `html`, a whole document, out as what this tab prints; the screen keeps showing the app. */
function layOut(html: string): ShadowRoot {
  clear?.();
  const source = new DOMParser().parseFromString(html, 'text/html');
  const pageTitle = source.title;
  const sheetRules = [...source.querySelectorAll('style')].flatMap(
    (each) => each.textContent.match(SHEET_RULES) ?? [],
  );
  const style = document.createElement('style');
  style.textContent = [ONLY_THE_PAGE, ...sheetRules].join('\n');

  // In a shadow root the app's styles cannot reach the page, nor the page's styles the app.
  const page = document.createElement('div');
  page.setAttribute('data-print-page', '');
  page.setAttribute('aria-hidden', 'true');
  const root = page.attachShadow({ mode: 'open' });
  root.append(source.documentElement);
  document.head.append(style);
  document.body.append(page);

  // A PDF saved from the print window is named after the title.
  const title = document.title;
  document.title = pageTitle;

  const done = (): void => {
    clear = null;
    for (const event of BACK) window.removeEventListener(event, done, true);
    page.remove();
    style.remove();
    if (document.title === pageTitle) document.title = title;
  };
  clear = done;
  return root;
}

/** Prints one HTML page through the system dialog; resolves once the dialog is up or done. */
export async function printHtml(html: string): Promise<void> {
  const page = layOut(html);
  try {
    // A logo that cannot be read leaves its place empty rather than stopping the print.
    await Promise.allSettled([...page.querySelectorAll('img')].map((image) => image.decode()));
    window.print();
    // Safari says "afterprint" while its print window is still open and draws the paper again when
    // a choice there changes. So the page stays until the person is back.
    const done = clear;
    setTimeout(() => {
      if (done === null || done !== clear) return;
      for (const event of BACK) window.addEventListener(event, done, true);
    }, OPENING_MS);
  } catch (error) {
    clear?.();
    throw error;
  }
}
