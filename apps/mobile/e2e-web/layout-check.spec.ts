/**
 * The layout check itself: a page that starts moving between its two calls into the page is read
 * at its settled colours. A real screen does this when a timer makes its buttons active again.
 */
import { expect, test, type Page } from '@playwright/test';

import { expectCleanLayout } from '@bolusi/test-support/layout-audit';

test('a button turning active as the check starts is read at its settled colour', async ({
  page,
}) => {
  await page.setContent(`<!doctype html>
    <style>
      button { font-size: 16px; padding: 16px; background: #fff; color: #18181b; transition: color 0.15s }
      button:disabled { color: #85858e }
    </style>
    <button disabled>Cocok</button>`);
  let calls = 0;
  await expectCleanLayout(
    {
      evaluate: async (fn, arg) => {
        const answer = await page.evaluate(fn as never, arg as never);
        calls += 1;
        // Settled, and only then active again.
        if (calls === 1) {
          await page.evaluate(() => {
            document.querySelector('button')!.disabled = false;
          });
        }
        return answer as never;
      },
    },
    { ladder: [16], fontScale: 1, minTarget: 24 },
  );
});

// A text button's words stand 8 px in from its unseen box. `above` is the text over its row.
const rowUnder = (above: string, row: string) => `<!doctype html>
  <style>
    body { margin: 0; padding: 16px; width: 328px; font: 16px Arial; color: #18181b }
    button { font: inherit; color: #1d4ed8; background: none; border: 0; padding: 12px 8px; width: 90px; text-align: right }
    .row { display: flex; align-items: center; justify-content: space-between; ${row} }
  </style>
  <div>${above}<div class="row"><span>DP</span><button>Ubah</button></div></div>`;
const audit = (page: Page) =>
  expectCleanLayout(page, { ladder: [16], fontScale: 1, minTarget: 24 });

test('a text button standing short of the edge its column shares is refused', async ({ page }) => {
  await page.setContent(rowUnder('<div style="text-align: right">Rp 650.000</div>', ''));
  await expect(audit(page)).rejects.toThrow(/edge-missed/);
});

test('words on the left that happen to end where the button does make no column', async ({
  page,
}) => {
  await page.setContent(
    rowUnder(
      '<div><span style="display: inline-block; letter-spacing: 0">Sisa bayar</span></div>',
      'width: max-content',
    ),
  );
  // The row is exactly as wide as the words above it.
  await page.evaluate(() => {
    const words = document.querySelector('span')!.getBoundingClientRect().width;
    const row = document.querySelector<HTMLElement>('.row')!;
    row.style.width = `${String(words)}px`;
    row.querySelector('button')!.style.width = '50px';
  });
  await audit(page);
});
