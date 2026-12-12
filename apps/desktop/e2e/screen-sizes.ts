// The PC sizes the long layout walk checks every main screen at. Each size is its own Playwright
// project (playwright.config.ts), so CI runs the walks side by side instead of one after another.
export const LAYOUT_WALK_SIZES = [
  [1024, 520],
  [1366, 768],
  [1920, 1080],
] as const;

export const layoutWalkTitle = (width: number, height: number): string =>
  `the main screens keep the layout rules at ${String(width)}×${String(height)}`;
