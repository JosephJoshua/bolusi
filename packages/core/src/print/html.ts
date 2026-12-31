// A document as a self-contained HTML page for plain paper and PDF: what the phone hands to the
// system print dialog or saves as a PDF, and what the desktop app prints to an ordinary printer.
// No external fonts, scripts or images: everything is inline so it renders offline.
import type { PrintBlock, PrintDocument, PrintField, PrintImage, PrintLink } from './document.js';
import { isLandscape, type PaperSettings } from './paper.js';

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only inline raster images: a document never makes the renderer fetch anything. */
const SAFE_IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

function img(image: PrintImage | null, className: string): string {
  if (image === null || !SAFE_IMAGE.test(image.dataUri)) return '';
  return `<img class="${className}" src="${image.dataUri}" alt="">`;
}

/** A value longer than this gets a field row of its own rather than half of one. */
const WIDE_FIELD_CHARS = 24;
// Centimetre ticks across the widest paper (420 mm); the frame cuts them at the printable edge.
const RULER_TICKS = 42;

function fields(list: readonly PrintField[]): string {
  const items = list
    .map(
      (f) =>
        `<div class="field${f.value.length > WIDE_FIELD_CHARS ? ' wide' : ''}"><dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd></div>`,
    )
    .join('');
  return `<dl class="fields">${items}</dl>`;
}

function block(b: PrintBlock): string {
  switch (b.kind) {
    case 'heading':
      return `<h2>${esc(b.text)}</h2>`;
    case 'fields':
      return fields(b.fields);
    case 'paragraph':
      return `<p class="para${b.muted === true ? ' muted' : ''}">${esc(b.text)}</p>`;
    case 'list':
      return `<ul class="list">${b.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
    case 'terms':
      return `<ol class="terms">${b.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ol>`;
    case 'amounts': {
      const row = (r: { label: string; amount: string; strong?: boolean }, cls: string): string =>
        `<tr class="${cls}${r.strong === true ? ' strong' : ''}"><td>${esc(r.label)}</td><td class="amt">${esc(r.amount)}</td></tr>`;
      return `<table class="amounts"><tbody>${b.rows.map((r) => row(r, 'line')).join('')}${b.totals
        .map((r, i) => row(r, i === 0 ? 'total first' : 'total'))
        .join('')}</tbody></table>`;
    }
    case 'signatures':
      return `<div class="signatures">${b.slots
        .map(
          (s) =>
            `<div class="sig"><div class="sig-role">${esc(s.role)}</div><div class="sig-space">${img(s.image, 'sig-img')}</div><div class="sig-line">${esc(s.name ?? '')}</div></div>`,
        )
        .join('')}</div>`;
    case 'table': {
      const cls = (column: (typeof b.columns)[number]): string =>
        [column.size, column.align === 'end' ? 'num' : ''].filter((c) => c !== '').join(' ');
      const head = b.columns.map((c) => `<th class="${cls(c)}">${esc(c.label)}</th>`).join('');
      const row = (cells: readonly string[]): string =>
        `<tr>${b.columns
          .map((c, i) =>
            c.size === 'write'
              ? `<td class="${cls(c)}"></td>`
              : `<td class="${cls(c)}">${esc(cells[i] ?? '')}</td>`,
          )
          .join('')}</tr>`;
      // One table, so the columns line up down the page; a section's title is a row across it.
      const rows = b.sections
        .map(
          (section) =>
            (section.title === null
              ? ''
              : `<tr class="section"><th colspan="${String(b.columns.length)}">${esc(section.title)}</th></tr>`) +
            section.rows.map(row).join(''),
        )
        .join('');
      return `<table class="grid${b.writeRoom === true ? ' roomy' : ''}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
    }
    case 'ruler':
      // A tick every centimetre, drawn as borders: printers drop thin background gradients.
      return `<div class="ruler"><div class="ruler-scale">${'<span></span>'.repeat(
        RULER_TICKS,
      )}</div><p>${esc(b.caption)}</p></div>`;
  }
}

const blocks = (list: readonly PrintBlock[]): string => list.map(block).join('');

/** On landscape paper the aside is a column beside the body; on portrait it follows the body. */
function main(doc: PrintDocument, paper: PaperSettings): string {
  if (doc.aside.length === 0) return `<main>${blocks(doc.blocks)}</main>`;
  const layout = isLandscape(paper) ? 'columns' : 'stacked';
  return `<main class="${layout}"><div class="body">${blocks(doc.blocks)}</div><aside>${blocks(
    doc.aside,
  )}</aside></main>`;
}

/** A QR code as an inline SVG: one path, a rectangle per run of dark modules, a 4-module margin. */
function qrSvg(modules: PrintLink['modules']): string {
  const quiet = 4;
  const size = modules.length + 2 * quiet;
  const runs: string[] = [];
  modules.forEach((row, y) => {
    let start = -1;
    row.forEach((dark, x) => {
      if (dark && start < 0) start = x;
      if (start >= 0 && (!dark || x === row.length - 1)) {
        const end = dark ? x + 1 : x;
        runs.push(
          `M${String(start + quiet)} ${String(y + quiet)}h${String(end - start)}v1h-${String(end - start)}z`,
        );
        start = -1;
      }
    });
  });
  return `<svg class="qr" viewBox="0 0 ${String(size)} ${String(size)}" shape-rendering="crispEdges" aria-hidden="true"><path d="${runs.join('')}"/></svg>`;
}

/**
 * The address, breakable only before its last part (the code a customer types), which stays whole:
 * `bolusi.id/c/` and `K7M2Q9XA4BRS` on two lines, never `…/K7M2Q9XA4` and `BRS`.
 */
function address(value: string): string {
  const cut = value.lastIndexOf('/') + 1;
  return cut === 0 || cut === value.length
    ? esc(value)
    : `${esc(value.slice(0, cut))}<wbr><span class="link-code">${esc(value.slice(cut))}</span>`;
}

function link(value: PrintLink): string {
  return `<div class="link">${qrSvg(value.modules)}<div class="link-text"><div class="link-title">${esc(
    value.title,
  )}</div><div class="link-address">${address(value.address)}</div></div></div>`;
}

/** The signatures, and the link beside them. */
function closing(doc: PrintDocument): string {
  const linked = doc.link ?? null;
  if (doc.closing.length === 0 && linked === null) return '';
  return `<div class="closing${linked === null ? '' : ' with-link'}"><div class="closing-blocks">${blocks(
    doc.closing,
  )}</div>${linked === null ? '' : link(linked)}</div>`;
}

/** A page to hang up (`PrintDocument.look`). */
function sign(doc: PrintDocument): string {
  const linked = doc.link ?? null;
  const ask = linked === null ? '' : `<div class="sign-ask">${esc(linked.title)}</div>`;
  const code =
    linked === null
      ? ''
      : `<div class="sign-code">${qrSvg(linked.modules)}<div class="sign-address">${address(linked.address)}</div></div>`;
  return `<section class="copy sign"><div class="sign-words"><div class="sign-title">${esc(
    doc.title,
  )}</div><div class="sign-body">${blocks(doc.blocks)}</div>${ask}<div class="sign-store">${esc(
    doc.header.name,
  )}</div></div>${code}</section>`;
}

function copy(doc: PrintDocument, label: string | null, paper: PaperSettings): string {
  if (doc.look === 'sign') return sign(doc);
  const header = `<header class="store">${img(doc.header.logo, 'logo')}<div><div class="store-name">${esc(
    doc.header.name,
  )}</div>${doc.header.lines.map((l) => `<div class="store-line">${esc(l)}</div>`).join('')}</div></header>`;
  const title = `<div class="doc"><div><div class="title">${esc(doc.title)}</div>${doc.meta
    .map((m) => `<div class="meta">${esc(m)}</div>`)
    .join('')}</div><div class="doc-right">${
    label === null ? '' : `<div class="copy-label">${esc(label)}</div>`
  }<div class="ref">${esc(doc.reference)}</div></div></div>`;
  return `<section class="copy">${header}${title}${main(doc, paper)}<div class="end">${closing(
    doc,
  )}</div></section>`;
}

/** Text as a CSS string: everything but plain letters and digits escaped, so it stays a string. */
const cssText = (text: string): string =>
  `"${[...text].map((c) => (/[A-Za-z0-9 ]/.test(c) ? c : `\\${c.codePointAt(0)!.toString(16)} `)).join('')}"`;

function styles(doc: PrintDocument, paper: PaperSettings): string {
  if (doc.look === 'sign') return signStyles(paper);
  // A small sheet (A5, a half form) keeps the type size but gets tighter margins and vertical
  // spacing, and runs its address and dates on in one line, so an ordinary slip still fits one sheet
  // with its signatures. Plain paper otherwise gets room to breathe.
  const small = Math.min(paper.widthMm, paper.heightMm) < 160;
  // Lying down it is shorter still: tighter lines, and the QR code beside its caption.
  const short = small && isLandscape(paper);
  const pad = small ? 8 : 13;
  const tightness = short ? 0.45 : small ? 0.5 : 1;
  const v = (mm: number): string => `${Math.round(mm * tightness * 10) / 10}mm`;
  // A page of one copy counts its sheets, so a first sheet alone never passes for the whole.
  const sheet =
    paper.carbonless || doc.copies.length <= 1 ? ' " \\b7  " counter(page) "/" counter(pages)' : '';
  return `
@page { size: ${paper.widthMm}mm ${paper.heightMm}mm; margin: ${pad}mm;
  /* In the margin of every sheet, so a loose second sheet still says what it belongs to. */
  @bottom-right { content: ${cssText(`${doc.title.toUpperCase()} · ${doc.reference}`)}${sheet}; font: 7pt "Helvetica Neue", Helvetica, Arial, sans-serif;
    color: #555; vertical-align: top; padding-top: 1.5mm; } }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #fff; }
body { font: 9pt/${short ? 1.3 : 1.45} "Helvetica Neue", Helvetica, Arial, sans-serif; color: #111;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
/* The page margin, not padding, keeps the edges clear on every sheet a copy runs onto. */
.copy { break-after: page; page-break-after: always; }
.copy:last-child { break-after: auto; page-break-after: auto; }
.store { display: flex; align-items: center; gap: 4mm; padding-bottom: ${v(3.5)}; border-bottom: 1.2pt solid #111; }
.store > div { min-width: 0; }
.logo { max-height: 15mm; max-width: 36mm; object-fit: contain; flex: none; }
.store-name { font-size: 14pt; font-weight: 700; line-height: 1.2; overflow-wrap: anywhere; }
.store-line { font-size: 8pt; color: #444; overflow-wrap: anywhere; }
${small ? '.store-line, .meta { display: inline; }\n.store-line + .store-line::before, .meta + .meta::before { content: " \\2022\\00a0"; }\n' : ''}.doc { display: flex; justify-content: space-between; align-items: flex-end; gap: 6mm; margin: ${v(5)} 0 1mm; }
.doc > div:first-child { flex: 1 1 auto; min-width: 45%; }
.title { font-size: 11pt; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; }
.meta { font-size: 8pt; color: #444; }
.doc-right { text-align: right; flex: 0 1 auto; min-width: 0; }
.copy-label { display: inline-block; border: 0.8pt solid #111; border-radius: 99px; padding: 0.3mm 2.5mm;
  font-size: 7.5pt; font-weight: 600; margin-bottom: 1.2mm; }
.ref { font-size: 17pt; font-weight: 700; line-height: 1.1; overflow-wrap: anywhere; }
main.columns { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); gap: 9mm; }
h2 { font-size: 7.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #555;
  margin: ${v(5.5)} 0 ${v(3)}; break-after: avoid; page-break-after: avoid; overflow-wrap: anywhere; }
main.columns h2:first-child { margin-top: ${v(4)}; }
.fields { display: grid; grid-template-columns: repeat(auto-fill, minmax(58mm, 1fr)); gap: ${v(1.6)} 7mm; }
.body > .fields:first-child, main > .fields:first-child { margin-top: ${v(4.5)}; }
.field { display: grid; grid-template-columns: 22mm minmax(0, 1fr); gap: 2.5mm; }
.field.wide { grid-column: 1 / -1; }
.field dt { color: #555; overflow-wrap: anywhere; }
.field dd { font-weight: 500; overflow-wrap: anywhere; }
.para { overflow-wrap: anywhere; white-space: pre-line; }
.para + .para { margin-top: 1.5mm; }
.muted { color: #555; }
.list { list-style: none; column-width: 44mm; column-gap: 7mm; }
.list li { break-inside: avoid; padding-left: 3mm; text-indent: -3mm; margin-bottom: 0.6mm; overflow-wrap: anywhere; }
.list li::before { content: "\\2022"; display: inline-block; width: 3mm; text-indent: 0; }
.terms { padding-left: 4.5mm; font-size: 7.5pt; line-height: ${short ? 1.3 : 1.45}; color: #333; }
.terms li { margin-bottom: ${v(1.1)}; overflow-wrap: anywhere; }
.amounts { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; table-layout: auto; }
.amounts td { padding: ${v(1.2)} 0; vertical-align: top; overflow-wrap: anywhere; }
.amounts .amt { text-align: right; white-space: nowrap; padding-left: 6mm; width: 1%; }
.amounts .line td { border-bottom: 0.4pt solid #ddd; }
/* Priced lines stay with their total while they fit a sheet. */
.amounts, .amounts tr { break-inside: avoid; page-break-inside: avoid; }
.amounts .total { break-before: avoid; page-break-before: avoid; }
.amounts .total td { padding-top: 0.8mm; padding-bottom: 0.8mm; }
.amounts .total td:first-child { text-align: right; color: #444; }
.amounts .total.first td { padding-top: ${v(2.4)}; }
.amounts .strong td { font-weight: 700; color: #111; font-size: 10.5pt; }
.grid { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; margin-top: ${v(4)}; }
.grid th { font-size: 7.5pt; font-weight: 700; color: #555; text-align: left; padding: 0 2mm 1mm 0;
  border-bottom: 0.8pt solid #111; }
.grid td { padding: ${v(1.2)} 2mm ${v(1.2)} 0; border-bottom: 0.4pt solid #ccc; vertical-align: top;
  overflow-wrap: anywhere; }
.grid .section th { font-size: 7.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em;
  color: #555; border-bottom: 0.4pt solid #ccc; padding: ${v(4)} 0 ${v(1.5)}; break-after: avoid; page-break-after: avoid; }
.grid tr { break-inside: avoid; page-break-inside: avoid; }
.grid .fit { width: 1%; white-space: nowrap; }
.grid .fit + .fit { padding-left: 2mm; }
.grid .num { text-align: right; }
.grid .num:last-child { padding-right: 0; }
.grid .write { width: 24mm; padding-right: 0; }
.grid td.write { border-bottom: 0.8pt solid #111; }
/* A sheet to write on: the printed words sit on the line the pen writes along. */
.grid.roomy td { height: 9mm; vertical-align: bottom; }
.end { break-inside: avoid; page-break-inside: avoid; }
.closing { margin-top: ${short ? 2.5 : 4}mm; }
.closing.with-link { display: flex; align-items: flex-end; gap: 8mm; }
.closing-blocks { flex: 1; min-width: 0; }
.link { flex: none; display: flex; align-items: center; ${short ? 'flex-direction: row-reverse; gap: 2.5mm; max-width: 58mm; text-align: right' : 'flex-direction: column; gap: 1mm; max-width: 42mm; text-align: center'}; }
.qr { width: ${small ? 20 : 24}mm; height: ${small ? 20 : 24}mm; display: block; }
.link-title { font-size: 7.5pt; color: #444; }
.link-address { font-size: 8.5pt; font-weight: 700; overflow-wrap: anywhere; }
.link-code { white-space: nowrap; }
.signatures { display: flex; gap: 12mm; padding-top: ${v(4)}; }
.sig { flex: 1; min-width: 0; text-align: center; }
.sig-role { font-size: 8pt; color: #444; overflow-wrap: anywhere; }
.sig-space { height: ${small ? 12 : 20}mm; display: flex; align-items: flex-end; justify-content: center; }
.sig-img { max-height: ${small ? 11 : 19}mm; max-width: 100%; object-fit: contain; }
.sig-line { border-top: 0.8pt solid #111; padding-top: 1.2mm; min-height: 5mm; font-weight: 500; overflow-wrap: anywhere; }
.ruler { border: 0.8pt solid #111; padding: 3mm; margin: 4mm 0 3mm; }
.ruler-scale { display: flex; height: 4mm; overflow: hidden; border-right: 0.3mm solid #111; }
.ruler-scale span { flex: 0 0 10mm; border-left: 0.3mm solid #111; }
.ruler p { margin-top: 2mm; }
@media screen { body { background: #e5e5e5; } .copy { width: ${paper.widthMm}mm; min-height: ${paper.heightMm}mm;
  padding: ${pad}mm; background: #fff; margin: 6mm auto; box-shadow: 0 1px 4px rgba(0,0,0,.2); } }
`;
}

/** An upright sheet puts the code under the words, a wide one beside them, so both fill the sheet. */
function signStyles(paper: PaperSettings): string {
  const pad = 12;
  const width = paper.widthMm - 2 * pad;
  const height = paper.heightMm - 2 * pad;
  const wide = width > height;
  const gap = 10;
  const code = wide ? Math.min(height * 0.8, width * 0.42) : Math.min(width * 0.56, height * 0.4);
  const words = wide ? width - code - gap : width;
  const unit = Math.min(words, height / (wide ? 1.1 : 1.42)) / 100;
  const mm = (share: number): string => `${Math.round(share * unit * 10) / 10}mm`;
  return `
@page { size: ${paper.widthMm}mm ${paper.heightMm}mm; margin: ${pad}mm; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #fff; }
body { font: ${mm(5)}/1.3 "Helvetica Neue", Helvetica, Arial, sans-serif; color: #111;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
/* A hair short of the sheet: rounding must never start a second one. */
.sign { height: ${height - 1}mm; overflow: hidden; display: flex; flex-direction: ${wide ? 'row' : 'column'};
  align-items: center; justify-content: space-between; gap: ${gap}mm; text-align: ${wide ? 'left' : 'center'}; }
.sign-words { ${wide ? 'flex: 1; min-width: 0;' : 'flex: 1; width: 100%; align-items: center; justify-content: space-between;'}
  display: flex; flex-direction: column; gap: ${mm(5)}; }
.sign-title { font-size: ${mm(wide ? 14 : 12.5)}; font-weight: 800; line-height: 1.08; letter-spacing: -0.01em; overflow-wrap: anywhere; }
.sign-body { font-size: ${mm(6.6)}; font-weight: 600; }
.sign-ask { font-size: ${mm(wide ? 6 : 5.2)}; max-width: ${wide ? '100%' : mm(86)}; }
.sign-code { width: ${wide ? `${code}mm` : '100%'}; text-align: center; }
.qr { width: ${code}mm; height: ${code}mm; display: block; margin: 0 auto ${mm(4)}; }
.sign-address { font-size: ${wide ? `${Math.round(code * 0.5) / 10}mm` : mm(4)}; font-weight: 700; }
.link-code { white-space: nowrap; }
.sign-store { font-size: ${mm(4.4)}; font-weight: 700; overflow-wrap: anywhere; }
@media screen { body { background: #e5e5e5; } .copy { width: ${paper.widthMm}mm; height: ${paper.heightMm}mm;
  padding: ${pad}mm; background: #fff; margin: 6mm auto; } }
`;
}

/** A complete HTML document: one page-sized section per copy (one on carbonless paper). */
export function renderHtml(doc: PrintDocument, paper: PaperSettings): string {
  const copies: (string | null)[] =
    paper.carbonless || doc.copies.length === 0 ? [null] : [...doc.copies];
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(
    doc.jobName,
  )}</title><style>${styles(doc, paper)}</style></head><body>${copies
    .map((label) => copy(doc, label, paper))
    .join('')}</body></html>`;
}
