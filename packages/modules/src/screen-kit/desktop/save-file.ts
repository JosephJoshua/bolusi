// A file the PC hands over as a browser download: the desktop app saves it into Downloads
// (apps/desktop main `registerDownloads`); in a browser it goes where the browser puts downloads.
import type { SaveFile } from '../download.js';

export const saveAsDownload: SaveFile = (file) => {
  const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // Kept a while: the download reads it after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return Promise.resolve('saved');
};
