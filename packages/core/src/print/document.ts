// A printable document, independent of how it reaches paper. A module builds one from its data with
// every string already in the reader's language; `renderHtml` (plain paper, PDF) and `renderEscp`
// (dot-matrix text mode) lay it out for the paper in use. The renderers own no copy and no business
// rules, so the repair slips now and POS receipts later share one printing layer.
import type { MonoBitmap } from './bitmap.js';

/**
 * An image a document carries: a `data:` URI for HTML, and optionally the same picture as a 1-bit
 * bitmap for a dot-matrix printer. Without `mono`, text mode leaves the image out.
 */
export interface PrintImage {
  readonly dataUri: string;
  readonly mono: MonoBitmap | null;
}

/** The business printed at the top: name, address and phone lines, and an optional logo. */
export interface PrintHeader {
  readonly name: string;
  readonly lines: readonly string[];
  readonly logo: PrintImage | null;
}

/**
 * A link the reader opens by scanning or typing it, such as the customer's status page: a QR code
 * with what it is for and its address, printed beside the signatures.
 */
export interface PrintLink {
  /** The QR code's modules, row by row, true = dark, without a quiet zone. */
  readonly modules: readonly (readonly boolean[])[];
  /** What it opens, e.g. "Cek status servisan". */
  readonly title: string;
  /** The address to type when the code will not scan, e.g. `bolusi.id/c/K7M2Q9XA4BRS`. */
  readonly address: string;
}

export interface PrintField {
  readonly label: string;
  readonly value: string;
}

export interface PrintAmountRow {
  readonly label: string;
  /** Already formatted, e.g. `Rp 250.000`. */
  readonly amount: string;
  readonly strong?: boolean;
}

export interface PrintSignature {
  /** Who signs, e.g. "Pelanggan". */
  readonly role: string;
  /** Printed under the line; null leaves room to write it. */
  readonly name: string | null;
  /** A signature taken on screen, shown above the line on plain paper. Text mode leaves it out. */
  readonly image: PrintImage | null;
}

/** A column of a `table` block. */
export interface PrintColumn {
  readonly label: string;
  /**
   * `fit`: as wide as its longest cell, up to a third of the line; `fill`: what the other columns
   * leave (one column fills); `write`: an empty box to fill in by hand, its cells ignored.
   */
  readonly size: 'fit' | 'fill' | 'write';
  /** Numbers read right-aligned. */
  readonly align?: 'start' | 'end';
}

/** A run of a table's rows under an optional title, such as a category. */
export interface PrintTableSection {
  readonly title: string | null;
  readonly rows: readonly (readonly string[])[];
}

export type PrintBlock =
  /** A section title. */
  | { readonly kind: 'heading'; readonly text: string }
  /** Label and value pairs, laid out in two columns where the paper is wide enough. */
  | { readonly kind: 'fields'; readonly fields: readonly PrintField[] }
  | { readonly kind: 'paragraph'; readonly text: string; readonly muted?: boolean }
  /** Short items (checks, accessories), packed into columns where they fit. */
  | { readonly kind: 'list'; readonly items: readonly string[] }
  /** Numbered lines of running text, such as terms. */
  | { readonly kind: 'terms'; readonly items: readonly string[] }
  /** Priced lines with right-aligned amounts, then totals. */
  | {
      readonly kind: 'amounts';
      readonly rows: readonly PrintAmountRow[];
      readonly totals: readonly PrintAmountRow[];
    }
  /** Side-by-side signature boxes, kept on one page. */
  | { readonly kind: 'signatures'; readonly slots: readonly PrintSignature[] }
  /**
   * Rows under column labels, such as a count sheet, in sections that share the columns so they
   * line up down the page. Each cell wraps inside its column. `writeRoom` leaves room under every
   * row to write in a `write` column by hand.
   */
  | {
      readonly kind: 'table';
      readonly columns: readonly PrintColumn[];
      readonly sections: readonly PrintTableSection[];
      readonly writeRoom?: boolean;
    }
  /** A test pattern that shows the printable width and alignment. */
  | { readonly kind: 'ruler'; readonly caption: string };

export interface PrintDocument {
  /** Names the PDF file and the print job, e.g. `Tanda terima K7Q-0042`. */
  readonly jobName: string;
  readonly header: PrintHeader;
  /** e.g. "TANDA TERIMA SERVISAN". */
  readonly title: string;
  /** The number staff look the paper up by, printed large, e.g. the ticket number. */
  readonly reference: string;
  /** Short lines under the title: dates, "Cetak ulang ke-2". */
  readonly meta: readonly string[];
  /** The body: what the paper is about (the customer, the phone, its condition). */
  readonly blocks: readonly PrintBlock[];
  /**
   * Secondary sections (money, terms). On landscape paper they sit in a column beside the body, so
   * a slip fits one short form; on portrait paper they follow it.
   */
  readonly aside: readonly PrintBlock[];
  /** Full width under everything, kept on one page: the signatures. */
  readonly closing: readonly PrintBlock[];
  /** Printed beside the signatures (or on its own at the foot); absent or null for none. */
  readonly link?: PrintLink | null;
  /**
   * `sign`: a page to hang up and read from across a counter: the title and the body large and
   * centred over the link's QR code, the store's name small at its foot, and no reference. Text
   * mode prints it like any other page.
   */
  readonly look?: 'sign' | undefined;
  /**
   * One label per copy, e.g. ["Untuk toko", "Untuk pelanggan"]. On carbonless paper the printer
   * makes every copy in one pass, so the labels are left off.
   */
  readonly copies: readonly string[];
}
