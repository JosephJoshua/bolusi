// Every PC screenshot goes through here (lint: bolusi/e2e-shoot). Chromium sometimes fails to copy
// a composited frame of an Electron window under xvfb ("Page.captureScreenshot: Unable to capture
// screenshot", seen once on CI at 1024×520 on a page that was fine): no fault of the page, so the
// shot is taken again after the next two frames, once. Any other failure stands.
import type { Page, PageScreenshotOptions } from '@playwright/test';

const NO_FRAME = 'Unable to capture screenshot';

export async function shoot(page: Page, options: PageScreenshotOptions): Promise<Buffer> {
  try {
    return await page.screenshot(options);
  } catch (error) {
    if (!String(error).includes(NO_FRAME)) throw error;
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
    return page.screenshot(options);
  }
}
