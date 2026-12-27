// The Electron main process: one locked-down window for the counter screens (drawing its own title
// bar, `window-chrome.ts`), and the offline core in its own utility process. The renderer gets no Node and no way to open other pages; the preload
// gives it a few narrow calls (`bridge.ts`): printing, updates and a port to the core. A web
// address pressed in it opens in the PC's own browser.
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  screen,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { quitAfter, registerCore } from './core-process.js';
import { DeviceSettingsFile } from './device-settings.js';
import { registerDownloads } from './downloads.js';
import { opensExternally } from './external-links.js';
import { registerMediaChoice } from './media-choice.js';
import { registerPrinting } from './printing.js';
import { serverAddress } from './server-address.js';
import { createSentFiles } from './sent-files.js';
import { registerStartup } from './startup.js';
import { textMenu } from './text-menu.js';
import { registerUpdates } from './updater.js';
import {
  bringForward,
  frameOptions,
  registerWindowChrome,
  reportFullscreen,
  windowSize,
} from './window-chrome.js';

// The dev server is for development only; an installed app never loads a page from elsewhere.
const DEV_SERVER_URL = app.isPackaged ? undefined : process.env['BOLUSI_DESKTOP_DEV_URL'];
const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set([
  'clipboard-sanitized-write',
  'notifications',
]);
const RENDERER_INDEX = fileURLToPath(new URL('../renderer/index.html', import.meta.url));
const PRELOAD = fileURLToPath(new URL('./preload.cjs', import.meta.url));
const BUILD_CONFIG = fileURLToPath(new URL('./build-config.json', import.meta.url));
// The seeded demo instead of the core, for previews and the screen tests (also against the installed
// app in the Windows CI job). It holds only made-up data in memory and opens nothing on disk.
const DEMO = process.env['BOLUSI_DESKTOP_DEMO'] === '1';
const API_BASE_URL = apiBaseUrl();

// A developer build or a test may keep its data elsewhere, so it never touches a real counter's.
const DATA_DIR_OVERRIDE = app.isPackaged ? undefined : process.env['BOLUSI_DESKTOP_DATA_DIR'];
if (DATA_DIR_OVERRIDE !== undefined) app.setPath('userData', join(DATA_DIR_OVERRIDE));

/**
 * Where this build syncs: `BOLUSI_API_URL` when the build ran (written beside main by the core's
 * build, so an installed app carries it), or from the shell when developing. An installed app
 * takes only an https address.
 */
function apiBaseUrl(): string {
  const fromShell = app.isPackaged ? undefined : process.env['BOLUSI_API_URL'];
  let built: string | undefined;
  try {
    const config = JSON.parse(readFileSync(BUILD_CONFIG, 'utf8')) as { apiBaseUrl?: unknown };
    if (typeof config.apiBaseUrl === 'string') built = config.apiBaseUrl;
  } catch {
    built = undefined;
  }
  return serverAddress(fromShell ?? built ?? '', app.isPackaged);
}

/** The counter windows this process opened; only their own page may call in. */
const counterWindows = new Set<BrowserWindow>();

function trusted(event: IpcMainInvokeEvent | IpcMainEvent): boolean {
  const frame = event.senderFrame;
  if (frame === null || frame !== event.sender.mainFrame) return false;
  return [...counterWindows].some((window) => window.webContents === event.sender);
}

function createWindow(): void {
  const window = new BrowserWindow({
    ...windowSize(screen.getPrimaryDisplay().workAreaSize),
    show: false,
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    ...frameOptions(process.platform),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      // An installed app opens no developer tools, also not from the keyboard.
      devTools: !app.isPackaged,
      preload: PRELOAD,
    },
  });
  counterWindows.add(window);
  window.on('closed', () => counterWindows.delete(window));
  window.once('ready-to-show', () => window.show());
  reportFullscreen(window);

  // The app is one page: nothing navigates it or opens another window. A web address
  // opens outside it, in the browser or the app that handles it (WhatsApp Desktop for wa.me).
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (opensExternally(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('context-menu', (_event, at) => {
    const items = textMenu(at);
    if (items.length > 0) Menu.buildFromTemplate(items).popup({ window });
  });

  if (DEV_SERVER_URL !== undefined) void window.loadURL(DEV_SERVER_URL);
  else void window.loadFile(RENDERER_INDEX);
}

/**
 * An installed app's menu, in place of Electron's default whose View menu opens the developer tools
 * and reloads the page. The bar stays hidden; only the shortcuts the counter uses remain: editing
 * keys in fields, zoom, and F11 for fullscreen.
 */
const INSTALLED_MENU: Electron.MenuItemConstructorOptions[] = [
  { role: 'editMenu' },
  {
    label: 'View',
    submenu: [
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  },
];

// Indonesian for what Chromium draws itself, such as a date field's dd/mm/yyyy order.
app.commandLine.appendSwitch('lang', 'id');

// Windows shows an app's notifications only under the id its Start menu shortcut carries
// (electron-builder.yml `appId`).
app.setAppUserModelId('id.bolusi.counter');

// One counter window per PC: a second launch (a double click on the shortcut) brings the open one
// forward instead of starting a second copy over the same local data.
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
app.on('second-instance', () => {
  const [window] = BrowserWindow.getAllWindows();
  if (window !== undefined) bringForward(window);
});

void app.whenReady().then(() => {
  if (!primary) return;
  if (app.isPackaged) Menu.setApplicationMenu(Menu.buildFromTemplate(INSTALLED_MENU));
  // Only copying (a phone number), Windows notifications (the renderer's `window-alerts.ts`), the
  // webcam and its microphone are allowed: no location, screen
  // capture or other device.
  const counter = (contents: Electron.WebContents | null): boolean =>
    contents !== null && [...counterWindows].some((window) => window.webContents === contents);
  // The webcam for intake and handover photos, and with the microphone for the ownership video
  // (the customer says the phone is theirs), only for the counter's own page.
  const camera = (permission: string, kinds: readonly string[] | undefined): boolean =>
    permission === 'media' &&
    kinds !== undefined &&
    kinds.length > 0 &&
    kinds.every((kind) => kind === 'video' || kind === 'audio');
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const kinds = 'mediaTypes' in details ? details.mediaTypes : undefined;
    callback(
      ALLOWED_PERMISSIONS.has(permission) ||
        (counter(contents) && details.isMainFrame && camera(permission, kinds)),
    );
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) => {
    const kind = details.mediaType;
    return (
      ALLOWED_PERMISSIONS.has(permission) ||
      (counter(contents) &&
        details.isMainFrame &&
        camera(permission, kind === undefined ? undefined : [kind]))
    );
  });
  registerDownloads(session.defaultSession, () => app.getPath('downloads'));
  const sentFiles = createSentFiles({
    folder: join(app.getPath('temp'), 'bolusi-chat'),
    windows: process.platform === 'win32',
    openPath: (path) => shell.openPath(path),
    askPath: async (name) => {
      const kind = extname(name).slice(1);
      const options = {
        defaultPath: join(app.getPath('downloads'), name),
        filters: [{ name: kind.toUpperCase(), extensions: [kind] }],
      };
      const [window] = counterWindows;
      const { canceled, filePath } =
        window === undefined
          ? await dialog.showSaveDialog(options)
          : await dialog.showSaveDialog(window, options);
      return canceled || filePath === '' ? null : filePath;
    },
  });
  void sentFiles.clear();
  ipcMain.handle('sent-files:open', (event, name: unknown, bytes: unknown) => {
    if (!trusted(event)) throw new Error('sent-files:open: refused');
    return sentFiles.open(name, bytes);
  });
  ipcMain.handle('sent-files:save', (event, name: unknown, bytes: unknown) => {
    if (!trusted(event)) throw new Error('sent-files:save: refused');
    return sentFiles.saveAs(name, bytes);
  });
  ipcMain.handle('sent-files:clear', (event) => {
    if (!trusted(event)) throw new Error('sent-files:clear: refused');
    return sentFiles.clear();
  });
  // One file object, so the printer's and the camera's writes queue behind each other.
  const deviceSettings = new DeviceSettingsFile(app.getPath('userData'));
  const printing = registerPrinting(deviceSettings, trusted);
  registerMediaChoice(deviceSettings, trusted);
  const pages = (): Electron.WebContents[] =>
    [...counterWindows].map((window) => window.webContents);
  registerWindowChrome(trusted);
  registerStartup(trusted);
  if (!DEMO && API_BASE_URL === '')
    console.error(
      'BOLUSI_API_URL is not set, or not https in an installed app: nothing to sync with',
    );
  const core = registerCore({
    dataDir: app.getPath('userData'),
    apiBaseUrl: API_BASE_URL,
    appVersion: app.getVersion(),
    demo: DEMO,
    unsealedSecretsForDev: !app.isPackaged && process.platform === 'linux',
    trusted,
    windows: pages,
  });
  // The core closes its database and a setting picked just now reaches its file, whether the app is
  // quitting or restarting into an update.
  const stop = async (): Promise<void> => {
    await core.stop();
    await deviceSettings.settled();
  };
  quitAfter(stop);
  registerUpdates({
    trusted,
    windows: pages,
    printing: () => printing.busy(),
    stopCore: stop,
  });
  createWindow();
});

app.on('window-all-closed', () => app.quit());
