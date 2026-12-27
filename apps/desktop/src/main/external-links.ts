// Links the counter app may open outside itself. Kept apart from main.ts so it is tested without Electron.

/**
 * Whether a link may leave the app for the PC's own browser: a web address of any site, since staff
 * send each other addresses in Chat. Never another scheme, which could start a program or open a
 * file, and never one with a login part, which reads as another site than it opens.
 */
export function opensExternally(url: string): boolean {
  try {
    const { protocol, username, password } = new URL(url);
    return ['https:', 'http:'].includes(protocol) && username === '' && password === '';
  } catch {
    return false;
  }
}
