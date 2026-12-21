// On Linux every Playwright worker drives its windows on a virtual screen of its own, so windows of
// tests running side by side never take the focus from each other.
const DISPLAYS = 'BOLUSI_E2E_DISPLAYS';

/** Called once before the run; the workers inherit the environment. */
export function setDisplays(displays: readonly string[]): void {
  process.env[DISPLAYS] = displays.join(' ');
}

/** Called as a worker loads the config: the apps it launches open on its own screen. */
export function useOwnDisplay(): void {
  const worker = process.env['TEST_PARALLEL_INDEX'];
  const display = process.env[DISPLAYS]?.split(' ')[Number(worker)];
  if (worker !== undefined && display !== undefined) process.env['DISPLAY'] = display;
}
