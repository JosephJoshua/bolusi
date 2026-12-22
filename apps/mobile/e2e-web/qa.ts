/**
 * What every browser test of the phone screens shares: `test` draws the page at the project's font
 * scale, and `shoot` saves a screenshot and fails the test when the screen breaks a layout rule of
 * the design guide (packages/test-support/src/layout-audit.ts). So every screenshot is checked.
 */
import path from 'node:path';

import { test as base, type Locator, type Page } from '@playwright/test';

import {
  expectCleanLayout,
  fontScaleScript,
  type LayoutRule,
} from '@bolusi/test-support/layout-audit';
import * as tokens from '@bolusi/ui/tokens';

export { expect } from '@playwright/test';

export const test = base.extend<{ fontScale: number }>({
  fontScale: [1, { option: true }],
  page: async ({ page, fontScale }, use) => {
    await page.addInitScript(fontScaleScript(fontScale));
    await use(page);
  },
});

const LADDER = Object.values(tokens.type).map((style) => style.fontSize);

export interface ShootOptions {
  /** Rules a deliberate state breaks on purpose, said where it is used. */
  readonly allow?: readonly LayoutRule[];
  readonly fullPage?: boolean;
}

/** Save `artifacts/<project>/<folder>/<name>.png` and check the screen's layout. */
export async function shoot(
  page: Page,
  folder: string,
  name: string,
  options: ShootOptions = {},
): Promise<void> {
  const info = test.info();
  const fontScale = (info.project.use as { fontScale?: number }).fontScale ?? 1;
  // A sheet still rising is checked where it will rest, whichever spec opened it.
  await sheetsUp(page);
  await page.screenshot({
    path: path.join(__dirname, 'artifacts', info.project.name, folder, `${name}.png`),
    animations: 'disabled',
    fullPage: options.fullPage ?? false,
  });
  await expectCleanLayout(
    page,
    {
      ladder: LADDER,
      fontScale,
      minTarget: tokens.size.control,
      primaryFill: tokens.color.primary,
      skip: options.allow ?? [],
    },
    `${folder}/${name}`,
  );
}

/**
 * Waits for every open sheet to finish rising (its place unchanged across a few frames), so a check
 * sees each where it rests, whichever spec opened it and wherever the sheet rests on that screen.
 */
async function sheetsUp(page: Page): Promise<void> {
  const places = () =>
    page.locator('[data-testid$=".sheet"]').evaluateAll((all) =>
      all.map((one) => {
        const rect = one.getBoundingClientRect();
        return `${rect.x},${rect.y},${rect.width},${rect.height}`;
      }),
    );
  await base
    .expect(async () => {
      const before = await places();
      await page.waitForTimeout(100);
      base.expect(await places()).toStrictEqual(before);
    })
    .toPass({ timeout: 5_000 });
}

/** Waits for something to stop moving where it is seen: a message its list still scrolls to. */
export async function atRest(one: Locator): Promise<void> {
  await base.expect(one).toBeInViewport();
  await base
    .expect(async () => {
      const before = await one.boundingBox();
      await one.page().waitForTimeout(200);
      base.expect(await one.boundingBox()).toStrictEqual(before);
    })
    .toPass({ timeout: 5_000 });
}

/**
 * Waits for a bottom sheet (`<testID>.sheet` of a `ConfirmSheet` or `Sheet`) to finish rising, so a
 * screenshot shows it where it rests, not part-way up off the bottom of the screen.
 */
export async function sheetUp(page: Page, testID: string): Promise<void> {
  const sheet = page.getByTestId(`${testID}.sheet`).first();
  await sheet.waitFor();
  const height = page.viewportSize()?.height ?? 0;
  await base
    .expect(async () => {
      const box = await sheet.boundingBox();
      base.expect(Math.abs((box?.y ?? 0) + (box?.height ?? 0) - height)).toBeLessThan(1);
    })
    .toPass({ timeout: 5_000 });
}
