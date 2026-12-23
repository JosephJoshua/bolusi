// What a file someone asks Tanya AI about holds, once read (read.ts): rows of cells, whether it was
// a sheet or a printed page, and a picture of each page that is only a scan.
import type { AskFileTrouble } from '@bolusi/schemas';

/** A row as it stands in the file: its number there, from 1, and its cells by column. */
export interface FileRow {
  readonly at: number;
  readonly cells: readonly string[];
  /** A printed line whose cells could not be put under the columns of its page. */
  readonly loose?: true;
}

/** A sheet of a workbook, or a page. */
export interface FilePart {
  readonly title: string;
  readonly rows: readonly FileRow[];
}

export interface FileContent {
  readonly kind: 'pdf' | 'sheet';
  readonly parts: readonly FilePart[];
  /** Pages with no words of their own, as pictures (JPEG, base64). */
  readonly scans: readonly { readonly page: number; readonly base64: string }[];
  /** The file holds more than was read. */
  readonly cut: boolean;
}

/**
 * Why a file cannot be read: it is no kind that is read, or damaged; it needs a password; it holds
 * nothing; or it unpacks to more than is read, or takes too long.
 */
export type FileTrouble = AskFileTrouble;

export class FileReadError extends Error {
  constructor(readonly trouble: FileTrouble) {
    super(`file: ${trouble}`);
    this.name = 'FileReadError';
  }
}
