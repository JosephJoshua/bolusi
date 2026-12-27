// The counter page's only door into the main process. A sandboxed preload runs as CommonJS, hence
// `.cts`. Each call is a fixed IPC channel with plain data; the page never sees `ipcRenderer`.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a sandboxed preload is CommonJS
import electron = require('electron');

import type { CorePortMode, DesktopBridge, UpdateState } from './bridge.js';

// Duplicated from bridge.ts: a sandboxed preload can require only `electron`, not its own modules.
const CORE_PORT_MESSAGE = 'bolusi:core-port';

// A port cannot cross the context bridge as a value; posting it to the page's own window is the
// documented way. The page accepts it only from its own window (see the renderer's core client).
const page = globalThis as unknown as {
  postMessage(message: unknown, targetOrigin: string, transfer: readonly unknown[]): void;
};
electron.ipcRenderer.on('core:port', (event, mode: CorePortMode) => {
  page.postMessage({ type: CORE_PORT_MESSAGE, mode }, '*', event.ports);
});

const bridge: DesktopBridge = {
  printers: {
    list: () => electron.ipcRenderer.invoke('printers:list'),
    settings: () => electron.ipcRenderer.invoke('printers:settings'),
    choose: (printer) => electron.ipcRenderer.invoke('printers:choose', printer),
    setPaper: (paper) => electron.ipcRenderer.invoke('printers:set-paper', paper),
    printRaw: (bytes, jobName) => electron.ipcRenderer.invoke('printers:raw', bytes, jobName),
    printPage: (html, paper) => electron.ipcRenderer.invoke('printers:page', html, paper),
    pagePdf: (html, paper) => electron.ipcRenderer.invoke('printers:pdf', html, paper),
    chooseLabel: (printer) => electron.ipcRenderer.invoke('printers:choose-label', printer),
    printLabels: (bytes, jobName) => electron.ipcRenderer.invoke('printers:labels', bytes, jobName),
    chooseReceipt: (printer) => electron.ipcRenderer.invoke('printers:choose-receipt', printer),
    setReceiptWidth: (width) => electron.ipcRenderer.invoke('printers:receipt-width', width),
    setOpensDrawer: (on) => electron.ipcRenderer.invoke('printers:opens-drawer', on),
    setReceiptPrintsAlone: (on) => electron.ipcRenderer.invoke('printers:receipt-prints-alone', on),
    printReceipt: (bytes, jobName) =>
      electron.ipcRenderer.invoke('printers:receipt', bytes, jobName),
    pulseDrawer: (bytes, jobName) => electron.ipcRenderer.invoke('printers:drawer', bytes, jobName),
  },
  media: {
    choices: () => electron.ipcRenderer.invoke('media:choices'),
    choose: (kind, choice) => electron.ipcRenderer.invoke('media:choose', kind, choice),
  },
  updates: {
    version: () => electron.ipcRenderer.invoke('updates:version'),
    state: () => electron.ipcRenderer.invoke('updates:state'),
    onChange: (listener) => {
      const relay = (_event: unknown, state: UpdateState): void => listener(state);
      electron.ipcRenderer.on('updates:changed', relay);
      return () => electron.ipcRenderer.removeListener('updates:changed', relay);
    },
    check: () => electron.ipcRenderer.invoke('updates:check'),
    install: () => electron.ipcRenderer.invoke('updates:install'),
    busy: (busy) => electron.ipcRenderer.send('updates:busy', busy),
  },
  window: {
    fullscreen: () => electron.ipcRenderer.invoke('window:fullscreen'),
    onFullscreenChange: (listener) => {
      const relay = (_event: unknown, fullscreen: boolean): void => listener(fullscreen);
      electron.ipcRenderer.on('window:fullscreen-changed', relay);
      return () => electron.ipcRenderer.removeListener('window:fullscreen-changed', relay);
    },
    bringForward: () => electron.ipcRenderer.send('window:bring-forward'),
  },
  startup: {
    get: () => electron.ipcRenderer.invoke('startup:get'),
    set: (open) => electron.ipcRenderer.invoke('startup:set', open),
  },
  sentFiles: {
    open: (name, bytes) => electron.ipcRenderer.invoke('sent-files:open', name, bytes),
    saveAs: (name, bytes) => electron.ipcRenderer.invoke('sent-files:save', name, bytes),
    clear: () => electron.ipcRenderer.invoke('sent-files:clear'),
  },
  core: {
    connect: () => electron.ipcRenderer.send('core:connect'),
  },
};

electron.contextBridge.exposeInMainWorld('bolusi', bridge);
