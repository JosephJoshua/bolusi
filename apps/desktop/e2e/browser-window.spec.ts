// The web app shows these pages in any browser window: every place an owner opens, and its first row,
// keeps the layout rules on a laptop (a MacBook's 1440 px) and in windows narrower than the PC app's
// own smallest, such as half its screen. Screenshots go to e2e/artifacts/browser-window/.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { _electron as electron, expect, test, type Page } from '@playwright/test';

import { expectCleanLayout } from '@bolusi/test-support/layout-audit';
import { desktopType, themeVariables } from '@bolusi/ui-web/theme';

import { shoot } from './shoot.js';

const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'browser-window');
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

/** The pages in the sidebar; a count beside one is not a page. */
const pagesShown = (page: Page): Promise<string[]> =>
  page
    .getByRole('navigation')
    .first()
    .locator('button[data-testid^="nav."]')
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-testid') ?? ''));

/** What a page holds ends level with its header's buttons, or well short of them, never nearly level. */
const edgeProblems = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const header = document.querySelector('main h1')?.closest('header') ?? null;
    if (header === null) return [];
    const edge =
      header.getBoundingClientRect().right - parseFloat(getComputedStyle(header).paddingRight);
    const near = new Set<string>();
    for (const el of document.querySelectorAll<HTMLElement>('main div, main section, main table')) {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      // Cards and tables with their own frame, as wide as a page's content.
      if (box.width < 400 || box.top > innerHeight || parseFloat(style.borderRightWidth) === 0)
        continue;
      const off = Math.round(edge - box.right);
      if (off > 1 && off < 24)
        near.add(`${el.dataset['testid'] ?? el.className}: ${String(off)} px`);
    }
    return [...near].map((name) => `ends nearly level with the header: ${name}`);
  });

/** A page's own buttons stand in one order, as tall as each other: its main (filled) one is last. */
const headerProblems = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const title = document.querySelector('main h1');
    const actions = [
      ...(title?.closest('header')?.querySelectorAll<HTMLElement>(':scope > :last-child button') ??
        []),
    ].filter((button) => button.closest('nav, label') === null && button.offsetHeight > 0);
    const filled = actions.findIndex((button) => button.className.includes('bg-primary '));
    const heights = new Set(actions.map((button) => button.offsetHeight));
    return [
      ...(filled >= 0 && filled < actions.length - 1 ? ['the main button is not last'] : []),
      ...(heights.size > 1 ? [`header buttons of ${[...heights].join(' and ')} px`] : []),
    ];
  });

/** An open record's filled step leads the row under its name; a decision read first is at the foot. */
const paneProblems = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('main button')]
      .filter(
        (button) =>
          button.className.includes('bg-primary ') &&
          button.offsetHeight > 0 &&
          button.closest('header')?.querySelector('h1') == null &&
          button.closest('footer') === null &&
          button.closest('[data-pane-actions]')?.querySelector('button') !== button,
      )
      .map((button) => `"${button.innerText}" does not lead the steps of its pane`),
  );

for (const [width, height] of [
  [756, 860],
  [900, 800],
  [1440, 790],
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
        problems.push(...(await edgeProblems(page)).map((problem) => `${label}: ${problem}`));
        problems.push(...(await headerProblems(page)).map((problem) => `${label}: ${problem}`));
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
        problems.push(
          ...(await paneProblems(page)).map((one) => `${next}-${String(width)}: ${one}`),
        );
        await page.keyboard.press('Escape');
        // A dialog hides the sidebar until it has faded out.
        await expect(page.getByRole('dialog')).toHaveCount(0);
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
