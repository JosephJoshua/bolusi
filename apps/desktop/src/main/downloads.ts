// "Unduh Excel" on the counter PC: a download from the window goes straight into the person's
// Downloads folder, as a browser does, without a Save dialog to answer. A name already there gets
// " (2)", " (3)"…, so an earlier file is never overwritten.
import { existsSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

/** Where a download named `fileName` goes in `folder`: its own name, or the first free " (n)". */
export function freeDownloadPath(
  folder: string,
  fileName: string,
  exists: (path: string) => boolean = existsSync,
): string {
  // Only the name: a download never picks its own folder.
  const name = basename(fileName.replace(/\\/g, '/')) || 'Bolusi';
  const extension = extname(name);
  const stem = name.slice(0, name.length - extension.length);
  let candidate = join(folder, name);
  for (let n = 2; exists(candidate); n += 1) {
    candidate = join(folder, `${stem} (${String(n)})${extension}`);
  }
  return candidate;
}

/**
 * Saves the files the app makes itself (a `blob:` download, "Unduh Excel") into `folder` (the
 * person's Downloads). Anything else keeps Electron's own Save dialog.
 */
export function registerDownloads(session: Electron.Session, folder: () => string): void {
  // Paths handed out but maybe not written yet, so two files of one minute never share a name.
  const handedOut = new Set<string>();
  session.on('will-download', (_event, item) => {
    if (!item.getURL().startsWith('blob:')) return;
    const path = freeDownloadPath(
      folder(),
      item.getFilename(),
      (candidate) => handedOut.has(candidate) || existsSync(candidate),
    );
    handedOut.add(path);
    item.setSavePath(path);
    item.once('done', () => handedOut.delete(path));
  });
}
