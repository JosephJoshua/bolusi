// The web app shows these pages in any browser window, such as half a laptop's screen: every place an
// owner opens, and its first row, keeps the layout rules in windows narrower than the PC app's own
// smallest. Screenshots go to e2e/artifacts/narrow/.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { _electron as electron, expect, test, type Page } from '@playwright/test';

import { expectCleanLayout } from '@bolusi/test-support/layout-audit';
import { desktopType, themeVariables } from '@bolusi/ui-web/theme';

import { shoot } from './shoot.js';

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'narrow');
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

/** The pages in the sidebar; a count beside one is not a page. */
const pagesShown = (page: Page): Promise<string[]> =>
  page
    .getByRole('navigation')
    .first()
    .locator('button[data-testid^="nav."]')
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-testid') ?? ''));

for (const [width, height] of [
  [756, 860],
  [900, 800],
] as const) {
  test(`every place keeps the layout rules in a window ${String(width)} px wide`, async () => {
    test.setTimeout(180_000);
    const env = {
      ...process.env,
      BOLUSI_DESKTOP_DEMO: '1',
      BOLUSI_DESKTOP_DATA_DIR: mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-')),
    };
    const app = await electron.launch(
      INSTALLED === undefined
        ? { args: ['--no-sandbox', `${import.meta.dirname}/..`], env }
        : { executablePath: INSTALLED, args: ['--no-sandbox'], env },
    );
    try {
      const page = await app.firstWindow();
      await page.setViewportSize({ width, height });
      await page.getByTestId('desktop.person').click();
      await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();
      await expect(page.getByTestId('nav.attention')).toBeVisible();

      const problems: string[] = [];
      const check = async (name: string): Promise<void> => {
        // Its data first, not the grey blocks that stand in for it.
        await expect(page.locator('main .animate-pulse')).toHaveCount(0, { timeout: 10_000 });
        await page.waitForTimeout(250);
        const label = `${name.replace('nav.', '')}-${String(width)}`;
        await shoot(page, { path: path.join(ARTIFACTS, `${label}.png`) });
        await expectCleanLayout(
          page,
          {
            ladder: Object.values(desktopType).map((style) => style.size),
            fontScale: 1,
            minTarget: 24,
            primaryFill: themeVariables()['--b-primary'] ?? '',
          },
          label,
        ).catch((error: unknown) => problems.push(String(error)));
      };

      // The sidebar is down to icons here; opening a place brings its sections, so look again.
      const seen = new Set<string>();
      for (;;) {
        const next = (await pagesShown(page)).find((id) => !seen.has(id));
        if (next === undefined) break;
        seen.add(next);
        await page.getByTestId(next).click();
        await page.mouse.move(width / 2, height - 5);
        await check(next);
        const row = page.getByRole('grid').first().getByRole('row').nth(1);
        // A sheet's first row is typed in, not opened.
        if (next === 'nav.prices' || !(await row.isVisible())) continue;
        // Near its foot: a group's heading stands over its first row and opens nothing.
        const box = await row.boundingBox();
        await row.click({ position: { x: 180, y: (box?.height ?? 40) - 12 } });
        await check(`${next}-open`);
        await page.keyboard.press('Escape');
      }
      expect(seen.size).toBeGreaterThan(15);
      expect(problems.join('\n')).toBe('');
    } finally {
      await app
        .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
        .catch(() => undefined);
      await app.close().catch(() => undefined);
    }
  });
}
