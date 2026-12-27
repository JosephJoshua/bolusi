// "Unduh Excel" on every list, for the owners. The app says how this device hands over a file (a
// download on the PC, the share sheet on a phone) and whether the signed-in person may take one;
// a list gives its sheet and its rows, and this writes the file and hands it over.
//
// Who may: the owners' `platform.export_data`, granted by the server to the owner roles only. A
// download holds only rows this device already has, which least-privilege sync limits to what the
// person may read, through the list's own permission-checked reads.
import { t } from '@bolusi/i18n';
import { PLATFORM_PERMISSION } from '@bolusi/core';
import { isBookReport, type ReportId } from '@bolusi/schemas';
import { createContext, useContext, useRef, useState, type ReactNode } from 'react';

import { sheetFileName, XLSX_MIME, type ListDownload } from './sheet.js';
import { useToast } from './toast.js';
import { paperDateTime } from './paper-dates.js';

export interface SavedFile {
  readonly name: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
}

/**
 * Hand a file to the platform: `saved` when it is in the person's downloads (the PC), `shared` when
 * the share sheet took it (a phone), `failed` when neither.
 */
export type SaveFile = (file: SavedFile) => Promise<'saved' | 'shared' | 'failed'>;

const DownloadContext = createContext<SaveFile | null>(null);

/**
 * How this app saves a download, given only to someone who may take one: `save` is null for
 * everyone else, and for a build that cannot save a file, and no list offers "Unduh Excel".
 */
export function DownloadProvider({
  save,
  children,
}: {
  readonly save: SaveFile | null;
  readonly children: ReactNode;
}): React.JSX.Element {
  return <DownloadContext.Provider value={save}>{children}</DownloadContext.Provider>;
}

/** The app's saver when this person may download lists, else null. */
export function downloadsFor(
  saveFile: SaveFile | undefined,
  hasPermission: (permissionId: string) => boolean,
): SaveFile | null {
  return saveFile !== undefined && hasPermission(PLATFORM_PERMISSION.exportData) ? saveFile : null;
}

/**
 * Laporan's downloads: beside whoever may download every list, someone who reads the books takes the
 * bookkeeping reports to Excel, and nothing else.
 */
export function ReportDownloads({
  report,
  saveFile,
  hasPermission,
  children,
}: {
  readonly report: ReportId;
  readonly saveFile: SaveFile | undefined;
  readonly hasPermission: (permissionId: string) => boolean;
  readonly children: ReactNode;
}): React.JSX.Element {
  const save = useContext(DownloadContext);
  const books =
    saveFile !== undefined && isBookReport(report) && hasPermission(PLATFORM_PERMISSION.readBooks);
  return <DownloadProvider save={save ?? (books ? saveFile : null)}>{children}</DownloadProvider>;
}

export interface ListDownloader {
  readonly start: () => void;
  /** While the rows are read and the file written; a second press waits for it. */
  readonly busy: boolean;
  readonly label: string;
}

/**
 * A list's "Unduh Excel": null when nothing is offered (no download for this list, or not for
 * this person). `narrowed`: a search or a filter leaves rows out, which the file's first line says.
 */
export function useListDownload(
  download: ListDownload | null,
  narrowed: boolean,
): ListDownloader | null {
  const save = useContext(DownloadContext);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  if (save === null || download === null) return null;
  const start = (): void => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    void (async () => {
      const at = new Date();
      const { title, about = [], remark } = download;
      const said = t(narrowed ? 'core.table.downloadNoteNarrowed' : 'core.table.downloadNote', {
        title: [title, ...about].join(' · '),
        at: paperDateTime(at.getTime()),
      });
      const file = await download.write(remark === undefined ? said : `${said} · ${remark}`);
      const result = await save({
        name: sheetFileName(title, at.getTime(), about),
        mime: XLSX_MIME,
        bytes: file.bytes,
      });
      return { result, count: file.rows };
    })()
      .catch(() => ({ result: 'failed' as const, count: 0 }))
      .then(({ result, count }) => {
        running.current = false;
        setBusy(false);
        if (result === 'saved') toast?.({ message: t('core.table.downloaded', { count }) });
        if (result === 'failed')
          toast?.({ message: t('core.table.downloadFailed'), tone: 'neutral' });
      });
  };
  return {
    start,
    busy,
    label: busy ? t('core.table.downloading') : t('core.table.download'),
  };
}
