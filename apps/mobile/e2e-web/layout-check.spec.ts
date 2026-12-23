/**
 * The layout check itself: a page that starts moving between its two calls into the page is read
 * at its settled colours. A real screen does this when a timer makes its buttons active again.
 */
import { test } from '@playwright/test';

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
