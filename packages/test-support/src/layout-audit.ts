/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/**
 * The design guide's mechanical rules, checked on a rendered page: run it wherever a browser test
 * takes a screenshot and a broken layout fails the test instead of waiting for someone to look.
 *
 * Rules (docs/design-guide.md §3, §9):
 * - `text-clipped`: a label cut off or ellipsized. Only a long user-entered value in a list row may
 *   ellipsize, and it says so with `dataSet={{ ellipsis: 'value' }}` (`data-ellipsis`).
 * - `text-overlap`: two pieces of visible text drawn over each other.
 * - `value-split`: an amount ("Rp 50.000"), a code ("PO-W4M-0002"), a phone number or a date
 *   ("20/07/2026") broken across lines.
 * - `page-overflow`: the page scrolls sideways, or the window itself scrolls down: the app's own panes
 *   scroll, so something escaped them (an absolutely placed label with no placed ancestor).
 * - `side-scroll`: a box inside it (a dialog, a form) scrolls sideways because its content does not
 *   fit, hiding part of it. A row meant to scroll sideways (a chip row, a photo strip, a wide table)
 *   says so with `data-scroll-x` (`dataSet={{ scrollX: 'row' }}` on the phone).
 * - `type-ladder`: a font size off the type scale.
 * - `contrast`: text under 4.5:1 (3:1 for large text) against what is behind it.
 * - `target-size`: a control smaller than the platform's floor.
 * - `two-primaries`: more than one button filled with the primary colour in view.
 * - `stranded-action`: a short button pushed onto a line of its own under the text it belongs to,
 *   at the left with most of the width empty beside it: it costs a whole row of a phone's height.
 *   Text and its action share one row (`InlineAction`), the text wrapping and the button at the end.
 * - `actions-split`: buttons side by side that a text beside them pushed onto different lines, when
 *   they fit on one together. The text takes a line of its own, or wraps, and they stay a group
 *   (`ActionRow` on the PC, `ButtonRow` on the phone).
 * - `row-misaligned`: cells side by side whose matching lines sit at different heights (a value
 *   beside an action drawn lower than its neighbour's value).
 * - `stacked-tabs`: two tab bars one above the other. A screen has one level of tabs; a second
 *   choice is a filter or a segmented control beside it.
 * - `nested-scroll`: a region that scrolls the same way inside another that does, both showing
 *   scrollbars. One list scrolls; what is around it stays put or scrolls with the page. A boxed
 *   picker (radio group or listbox) is a control and may scroll its own rows.
 * - `cramped-edge`: a button touching the edge of the panel, card or bar it sits in, or the
 *   control right under it: everything gets at least `space.sm` of room.
 * - `uneven-choice`: one choice among options (radio buttons side by side) that wrapped onto more
 *   lines with options of different widths. It stays on one line, or its options stand as equal
 *   cells or as a list of rows.
 * - `column-misaligned`: a table column's title not ending where its right-aligned values end.
 * - `word-alone`: wrapped text whose last line is one short word. Shared text holds
 *   it to the word before (`holdLastWord`), so this is text drawn without a shared component.
 * - `text-squeezed`: a sentence broken into three lines or more by the button beside it, when it
 *   needs fewer on the row's full width. The button goes under it.
 * - `label-broken`: a button, option or tab drawing its short label on two lines on a phone, when
 *   the label fits on one line of the screen. It takes the room it needs, or a line of its own.
 * - `name-squeezed`: a bold name or label on two lines on a phone because of what stands beside it
 *   (a price, a stock, a chip), when the row's full width holds it on one. What is beside it goes
 *   under it (`NameLine`, `AmountRow`).
 * - `edge-missed`: a text button whose unseen box, not its words, stands on the edge its column
 *   shares, so the words sit a few pixels off everything above and below them (PC: `edge`).
 * - `uneven-heights`: a field and the button beside it drawn a few pixels different in height.
 * - `placeholder-cut`: an empty field whose placeholder does not fit in it.
 * - `number-cut`: a typed number of up to eight digits with some of them out of sight, so it reads as
 *   another number.
 * - `amount-dropped`: an amount moved under its label although both fit on one line (`AmountRow`).
 * - `note-adrift`: a small muted line floating between what is above and below it, near neither, so
 *   the eye cannot tell what it explains. A note about a section sits right under its title
 *   (`Section` `note`); one about a row or a figure sits right under that row or figure.
 * - `title-offset`: what a title stands over starting a few pixels off the title's own left edge.
 * - `question-adrift`: a choice's question (PC: `question`) at one side of the form and its choice
 *   at the other, so neither their left nor their right edges meet.
 * - `word-broken`: a word broken over two lines because its column is narrower than the word.
 * - `column-cut`: a table column that leaves its table at the right. It folds (`fold`) or shrinks.
 */

export type LayoutRule =
  | 'text-clipped'
  | 'text-overlap'
  | 'value-split'
  | 'page-overflow'
  | 'side-scroll'
  | 'type-ladder'
  | 'contrast'
  | 'target-size'
  | 'two-primaries'
  | 'stranded-action'
  | 'actions-split'
  | 'row-misaligned'
  | 'stacked-tabs'
  | 'nested-scroll'
  | 'cramped-edge'
  | 'uneven-choice'
  | 'column-misaligned'
  | 'word-alone'
  | 'text-squeezed'
  | 'label-broken'
  | 'name-squeezed'
  | 'edge-missed'
  | 'uneven-heights'
  | 'placeholder-cut'
  | 'number-cut'
  | 'amount-dropped'
  | 'note-adrift'
  | 'title-offset'
  | 'question-adrift'
  | 'word-broken'
  | 'column-cut';

export interface LayoutIssue {
  readonly rule: LayoutRule;
  /** testID, accessible name or the start of the text: enough to find it on the screenshot. */
  readonly where: string;
  readonly detail: string;
}

export interface LayoutAuditOptions {
  /** Font sizes on the type ladder, in px at font scale 1. */
  readonly ladder: readonly number[];
  /** The large-font multiplier the page is drawn at (1 = normal). */
  readonly fontScale: number;
  /** Smallest drawn width and height of a control, in px. */
  readonly minTarget: number;
  /** The fill of a primary button, as `#rrggbb`. */
  readonly primaryFill?: string;
  readonly skip?: readonly LayoutRule[];
}

/**
 * Runs inside the page (Playwright serializes it), so it must stay self-contained: no imports and
 * nothing from the enclosing module. Answers `null`, unless `evenMoving`, while a finite animation
 * runs: colours and boxes are then halfway to their settled values.
 */
export function auditLayout(
  options: LayoutAuditOptions & { readonly evenMoving?: boolean },
): LayoutIssue[] | null {
  const moving = document
    .getAnimations()
    .some(
      (animation) =>
        animation.playState === 'running' &&
        animation.effect?.getComputedTiming().endTime !== Infinity,
    );
  if (moving && options.evenMoving !== true) return null;
  const issues: LayoutIssue[] = [];
  const skip = new Set(options.skip ?? []);
  const report = (rule: LayoutRule, where: string, detail: string): void => {
    if (!skip.has(rule)) issues.push({ rule, where, detail });
  };
  const viewWidth = document.documentElement.clientWidth;
  const viewHeight = document.documentElement.clientHeight;

  const name = (el: Element): string => {
    const id =
      el.getAttribute('data-testid') ?? el.closest('[data-testid]')?.getAttribute('data-testid');
    const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return [id, el.getAttribute('aria-label'), text ? `"${text}"` : null]
      .filter((part) => part !== null && part !== undefined && part !== '')
      .join(' ');
  };
  const shown = (el: Element): boolean => {
    const box = el.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && Number(style.opacity) > 0.05;
  };
  /** Whether the point is drawn by this element: false under a sheet, a dialog or another layer. */
  const onTop = (el: Element, box: DOMRect): boolean => {
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x >= viewWidth || y >= viewHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return hit !== null && (hit === el || el.contains(hit) || hit.contains(el));
  };
  const iconOnly = (text: string): boolean => /^[\s-\u{F0000}-\u{FFFFD}]*$/u.test(text);

  if (document.documentElement.scrollWidth > viewWidth + 1) {
    report(
      'page-overflow',
      'page',
      `${String(document.documentElement.scrollWidth)}px wide in ${String(viewWidth)}px`,
    );
  }
  if (document.documentElement.scrollHeight > viewHeight + 1) {
    report(
      'page-overflow',
      'page',
      `${String(document.documentElement.scrollHeight)}px tall in ${String(viewHeight)}px`,
    );
  }

  // `AmountRow` names its amount `<row>.value`, inside the wrapping row it shares with its label.
  for (const el of document.body.querySelectorAll('[data-testid$=".value"]')) {
    if (el.closest('[data-qa-ignore]') !== null || !shown(el)) continue;
    let row = el.parentElement;
    for (let n = 0; n < 3 && row !== null && getComputedStyle(row).flexWrap !== 'wrap'; n += 1)
      row = row.parentElement;
    const first = row?.firstElementChild;
    // The row carries the id its amount is named after; a form's own `.value` field has no such row.
    const id = (el.getAttribute('data-testid') ?? '').replace(/\.value$/, '');
    if (row?.closest(`[data-testid="${CSS.escape(id)}"]`) == null) continue;
    if (!row || !first || first.contains(el) || getComputedStyle(row).flexWrap !== 'wrap') continue;
    const label = first.firstElementChild;
    // With its mark ("⚠ Kurang Rp 10.000") or the line under it.
    let amount: Element = el;
    while (amount.parentElement !== null && amount.parentElement !== row)
      amount = amount.parentElement;
    if (label === null || el.getBoundingClientRect().top < label.getBoundingClientRect().bottom - 1)
      continue;
    const words = document.createRange();
    words.selectNodeContents(label);
    const lines = [...words.getClientRects()].filter((box) => box.width > 0);
    const needs =
      lines.reduce((sum, box) => sum + box.width, 0) + 12 + amount.getBoundingClientRect().width;
    const room = row.getBoundingClientRect().width;
    // The row judges the fit from its letters' widths, a little over what is drawn (`textWidth`).
    if (needs <= room * 0.97)
      report(
        'amount-dropped',
        name(row),
        `${String(Math.round(needs))}px in ${String(Math.round(room))}px`,
      );
  }

  for (const el of document.body.querySelectorAll('*')) {
    const { overflowX, overflowY } = getComputedStyle(el);
    // A pane that only scrolls down cuts what is too wide; a text button's padding or a
    // row's pressed background may hang there.
    const pane = overflowX === 'hidden' && (overflowY === 'auto' || overflowY === 'scroll');
    if (overflowX !== 'auto' && overflowX !== 'scroll' && !pane) continue;
    if (el.scrollWidth <= el.clientWidth + (pane ? 16 : 1) || el.clientWidth === 0) continue;
    if (el.closest('[data-scroll-x], [data-qa-ignore]') !== null || !shown(el)) continue;
    report(
      'side-scroll',
      name(el),
      `${String(el.scrollWidth)}px of content in ${String(el.clientWidth)}px`,
    );
  }

  const texts: Element[] = [];
  for (const el of document.body.querySelectorAll('*')) {
    const ownText = [...el.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent ?? '')
      .join('');
    if (ownText.trim() === '' || iconOnly(ownText)) continue;
    // `.sr-only` text is read aloud and never drawn, so it has no layout to check.
    if (el.closest('script, style, noscript, .sr-only, [data-qa-ignore]') !== null || !shown(el)) {
      continue;
    }
    texts.push(el);
  }

  // An amount, a code like PO-W4M-0002, K7Q-0012 or K-01290, a phone number like 0812-3456-7890, a date
  // like 20/07/2026.
  const WHOLE_VALUES =
    /[−-]?Rp[\s\u00A0]?[\d.,]+|\b[A-Z0-9]{1,4}[-\u2011]\u2060?[A-Z0-9]{3,5}(?:[-\u2011]\u2060?\d{2,})?\b|\b0\d{3}[-\u2011]\u2060?\d{3,4}[-\u2011]\u2060?\d{3,5}\b|\b\d{2}\/\u2060?\d{2}\/\u2060?\d{4}\b/g;
  const ladder = new Set<number>();
  for (const size of options.ladder) {
    ladder.add(Math.round(size * 10));
    ladder.add(Math.round(size * options.fontScale * 10));
  }

  for (const el of texts) {
    const style = getComputedStyle(el);
    const size = parseFloat(style.fontSize);
    if (![-1, 0, 1].some((nudge) => ladder.has(Math.round(size * 10) + nudge))) {
      report('type-ladder', name(el), `${String(size)}px`);
    }

    const wide = el.scrollWidth > el.clientWidth + 1;
    const tall = el.scrollHeight > el.clientHeight + 1;
    const clipsX = wide && (style.overflowX !== 'visible' || style.textOverflow === 'ellipsis');
    const clipsY = tall && style.overflowY !== 'visible' && style.webkitLineClamp !== 'none';
    if ((clipsX || clipsY) && el.closest('[data-ellipsis]') === null) {
      report('text-clipped', name(el), clipsX ? 'cut at the side' : 'lines cut off');
    }

    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      for (const match of (node.textContent ?? '').matchAll(WHOLE_VALUES)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const lines = new Set(
          [...range.getClientRects()]
            .filter((box) => box.width > 0)
            .map((box) => Math.round(box.top)),
        );
        if (lines.size > 1) report('value-split', name(el), match[0]);
      }
      // A web address is one long run of letters, so it may break anywhere.
      const words = (node.textContent ?? '').replace(/\S*(?::\/\/|www\.)\S*/g, (address) =>
        ' '.repeat(address.length),
      );
      for (const match of words.matchAll(/\p{L}{4,20}/gu)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const boxes = [...range.getClientRects()].filter((box) => box.width > 0);
        // A line lower by a whole line, not a letter drawn a hair off.
        if (boxes.some((box) => box.top > boxes[0]!.top + size / 2)) {
          report('word-broken', name(el), match[0]);
          break;
        }
      }
    }
  }

  for (const cell of document.body.querySelectorAll('[role="columnheader"], [role="gridcell"]')) {
    const table = cell.closest('[role="grid"]');
    if (table === null || cell.closest('[data-scroll-x]') !== null || !shown(cell)) continue;
    // An editable sheet scrolls sideways on its own.
    if (table.querySelector('[data-scroll-x]') !== null) continue;
    const past = cell.getBoundingClientRect().right - table.getBoundingClientRect().right;
    if (past > 1) report('column-cut', name(cell), `${String(Math.round(past))}px past the table`);
  }

  // The part of a text box a person can see: cut by the element and every ancestor that clips
  // (a scrolling chip row, a list pane), so text scrolled out of a pane never counts as overlap.
  const seen = (el: Element, box: DOMRect): DOMRect => {
    let { left, top, right, bottom } = box;
    for (let node: Element | null = el; node !== null; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const edge = node.getBoundingClientRect();
      if (style.overflowX !== 'visible') {
        left = Math.max(left, edge.left);
        right = Math.min(right, edge.right);
      }
      if (style.overflowY !== 'visible') {
        top = Math.max(top, edge.top);
        bottom = Math.min(bottom, edge.bottom);
      }
    }
    return new DOMRect(left, top, right - left, bottom - top);
  };
  // Where two texts cross, both are seen only when nothing filled sits between them: a pane drawn
  // over a chip row hides the chip, so that is not text over text.
  const bothShow = (a: Element, b: Element, x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= viewWidth || y >= viewHeight) return false;
    const stack = document.elementsFromPoint(x, y);
    const at = (el: Element): number => stack.findIndex((node) => node === el || el.contains(node));
    const ia = at(a);
    const ib = at(b);
    if (ia < 0 || ib < 0) return false;
    const [upper, lower] = ia < ib ? [a, b] : [b, a];
    const filled = (node: Element): boolean => {
      const fill = /rgba?\(([^)]+)\)/
        .exec(getComputedStyle(node).backgroundColor)?.[1]
        ?.split(/[\s,/]+/);
      return fill !== undefined && fill.length >= 3 && Number(fill[3] ?? 1) > 0.6;
    };
    for (const node of stack.slice(Math.min(ia, ib), Math.max(ia, ib))) {
      if (upper.contains(node) || node.contains(lower)) continue;
      if (filled(node)) return false;
    }
    // A sticky header (a table's headings) slides over the rows under it: its own fill, or a row's
    // that hit-testing leaves out of the stack, hides them where it covers them.
    const raised: Element[] = [];
    for (let up: Element | null = upper; up !== null && !up.contains(lower); up = up.parentElement)
      raised.push(up);
    if (raised.some((node) => ['sticky', 'fixed'].includes(getComputedStyle(node).position)))
      for (const node of raised) {
        const box = node.getBoundingClientRect();
        const inside = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
        if (inside && filled(node)) return false;
      }
    return true;
  };
  const boxes = texts.map((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const lines = [...range.getClientRects()].map((box) => seen(el, box));
    return { el, lines: lines.filter((box) => box.width > 1 && box.height > 1) };
  });
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const hit = a.lines.find((p) =>
        b.lines.some((q) => {
          const left = Math.max(p.left, q.left);
          const top = Math.max(p.top, q.top);
          const across = Math.min(p.right, q.right) - left;
          const down = Math.min(p.bottom, q.bottom) - top;
          return across > 2 && down > 2 && bothShow(a.el, b.el, left + across / 2, top + down / 2);
        }),
      );
      if (hit !== undefined)
        report('text-overlap', `${name(a.el)} / ${name(b.el)}`, 'drawn over each other');
    }
  }

  const rgba = (value: string): [number, number, number, number] | null => {
    const parts = /rgba?\(([^)]+)\)/
      .exec(value)?.[1]
      ?.split(/[\s,/]+/)
      .filter(Boolean)
      .map(Number);
    if (parts === undefined || parts.length < 3) return null;
    return [parts[0]!, parts[1]!, parts[2]!, parts[3] ?? 1];
  };
  const luminance = ([r, g, b]: readonly number[]): number => {
    const channel = (v: number): number => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r!) + 0.7152 * channel(g!) + 0.0722 * channel(b!);
  };
  const behind = (el: Element): [number, number, number, number] | null => {
    for (let node: Element | null = el; node !== null; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage !== 'none') return null;
      const fill = rgba(style.backgroundColor);
      // A fill in another notation (`oklch(…)`) is not measured, rather than read as white.
      if (fill === null) return null;
      if (fill[3] > 0.6) return fill;
    }
    return [255, 255, 255, 1];
  };
  for (const el of texts) {
    if (el.closest('[aria-disabled="true"], :disabled') !== null) continue;
    const style = getComputedStyle(el);
    const fore = rgba(style.color);
    const back = behind(el);
    if (fore === null || back === null || fore[3] < 0.6) continue;
    const [hi, lo] = [luminance(fore), luminance(back)].sort((x, y) => y - x) as [number, number];
    const ratio = (hi + 0.05) / (lo + 0.05);
    const size = parseFloat(style.fontSize) / options.fontScale;
    const large = size >= 24 || (size >= 18 && Number(style.fontWeight) >= 600);
    if (ratio < (large ? 3 : 4.5) - 0.05) report('contrast', name(el), ratio.toFixed(2));
  }

  const controls = document.body.querySelectorAll(
    'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=checkbox], [role=switch], [role=tab], [role=radio], [role=menuitem]',
  );
  for (const el of controls) {
    if (!shown(el) || el.closest('[data-qa-ignore]') !== null) continue;
    if (el.parentElement?.closest('button, [role=button], a[href]') !== null) continue;
    // React Native Web draws a switch smaller than the phone does; its row is the target there.
    if (el.matches('[role=switch]')) continue;
    // A link among a message's words is as high as its line (WCAG 2.5.8, inline targets).
    if (el.matches('[data-testid="chat-link"]')) continue;
    const box = el.getBoundingClientRect();
    if (!onTop(el, box)) continue;
    if (box.width < options.minTarget - 0.5 || box.height < options.minTarget - 0.5) {
      report(
        'target-size',
        name(el),
        `${String(Math.round(box.width))}x${String(Math.round(box.height))}`,
      );
    }
  }

  const fill = options.primaryFill;
  const primaryRgb =
    fill === undefined
      ? null
      : `rgb(${[1, 3, 5].map((at) => String(parseInt(fill.slice(at, at + 2), 16))).join(', ')})`;
  const primaries = [...controls].filter(
    (el) =>
      primaryRgb !== null &&
      el.matches('button, [role=button]') &&
      !['aria-checked', 'aria-selected', 'aria-pressed'].some(
        (attr) => el.getAttribute(attr) === 'true',
      ) &&
      getComputedStyle(el).backgroundColor === primaryRgb &&
      shown(el) &&
      onTop(el, el.getBoundingClientRect()),
  );
  if (primaries.length > 1) {
    report(
      'two-primaries',
      primaries.map(name).join(' / '),
      `${String(primaries.length)} filled buttons`,
    );
  }

  // A short button alone at the start of its own line, under the text before it.
  const textOf = (el: Element): string => (el.textContent ?? '').trim();
  for (const el of controls) {
    if (!el.matches('button, [role=button]') || !shown(el)) continue;
    // A banner's action goes under its words when it does not fit beside them.
    if (el.closest('[data-qa-ignore], [role=status], [role=alert]') !== null) continue;
    // The button with the wrappers that hold only it: the item that sits in the row.
    let item: Element = el;
    while (
      item.parentElement !== null &&
      [...item.parentElement.children].filter(shown).length === 1
    ) {
      item = item.parentElement;
    }
    // The steps of an open record keep one row of their own under its name, one step or three.
    if (el.closest('[data-pane-actions]') !== null) continue;
    const parent = item.parentElement;
    if (parent === null) continue;
    const style = getComputedStyle(parent);
    const box = el.getBoundingClientRect();
    const edge = parent.getBoundingClientRect();
    const siblings = [...parent.children].filter((node) => node !== item && shown(node));
    const before = siblings.filter(
      (node) => node.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
    const prev = before.at(-1);
    if (prev === undefined || textOf(prev) === '' || prev.matches('button, [role=button]'))
      continue;
    if (prev.querySelector('button, [role=button], [role=radio], input, textarea') !== null)
      continue;
    // A list row's description column (a payment line with its amount beside it) carries its own
    // row action under the description; the row is as tall as its two lines either way.
    const outer = parent.parentElement;
    if (
      outer !== null &&
      getComputedStyle(outer).flexDirection === 'row' &&
      [...outer.children].some((node) => node !== parent && shown(node) && textOf(node) !== '')
    ) {
      continue;
    }
    // Its text: a message, not a row of its own (a total beside its amount).
    if (
      getComputedStyle(prev).flexDirection === 'row' &&
      texts.filter((t) => prev.contains(t)).length > 1
    ) {
      continue;
    }
    const line = item.getBoundingClientRect();
    const sameLine = siblings.filter((node) => {
      const b = node.getBoundingClientRect();
      return b.top < line.bottom - 1 && b.bottom > line.top + 1;
    });
    if (sameLine.length > 0) continue;
    if (item.getBoundingClientRect().top < prev.getBoundingClientRect().bottom - 1) continue;
    const padLeft = parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
    const atStart = box.left - (edge.left + padLeft) < 2;
    const inner = edge.width - padLeft - parseFloat(style.paddingRight);
    if (atStart && box.width < inner * 0.5) {
      report(
        'stranded-action',
        name(el),
        `${String(Math.round(box.width))}px button on its own line of ${String(Math.round(inner))}px`,
      );
    }
  }

  // Cells laid side by side: their n-th lines of the same size should start at the same height.
  // A button's label is not one of the cell's lines: an action at the end of a label is not a value.
  // Texts on one line of a cell ("Stok" and its number) are one line of it.
  const leafTexts = (cell: Element): Element[] =>
    texts
      .filter((t) => cell.contains(t) && t.closest('button, [role=button], a[href]') === null)
      .filter((t, k, all) => {
        const before = all[k - 1]?.getBoundingClientRect();
        const box = t.getBoundingClientRect();
        return before === undefined || box.top >= before.bottom - 1 || box.left < before.right - 1;
      });
  const rows = new Set<Element>();
  for (const el of texts) {
    for (let node = el.parentElement; node !== null; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'flex' && style.flexDirection === 'row') rows.add(node);
    }
  }
  for (const row of rows) {
    const cells = [...row.children].filter(
      (node) => shown(node) && node.closest('[data-qa-ignore]') === null,
    );
    const lines = new Map<number, Element[]>();
    for (const cell of cells) {
      const top = Math.round(cell.getBoundingClientRect().top);
      const key = [...lines.keys()].find((k) => Math.abs(k - top) <= 1) ?? top;
      lines.set(key, [...(lines.get(key) ?? []), cell]);
    }
    for (const line of lines.values()) {
      const stacks = line.map(leafTexts).filter((stack) => stack.length >= 2);
      if (stacks.length < 2) continue;
      const first = stacks[0]!;
      for (const other of stacks.slice(1)) {
        for (let k = 0; k < Math.min(first.length, other.length); k += 1) {
          const a = first[k]!;
          const b = other[k]!;
          if (getComputedStyle(a).fontSize !== getComputedStyle(b).fontSize) break;
          const ba = a.getBoundingClientRect();
          const bb = b.getBoundingClientRect();
          const mid = (r: DOMRect): number => r.top + r.height / 2;
          if (Math.abs(ba.top - bb.top) > 2 && Math.abs(mid(ba) - mid(bb)) > 2) {
            report(
              'row-misaligned',
              `${name(a)} / ${name(b)}`,
              `${String(Math.round(Math.abs(ba.top - bb.top)))}px apart`,
            );
            break;
          }
        }
      }
    }
  }

  // A single choice never wraps into ragged lines: side-by-side options that spill onto another
  // line must at least be equal cells (the phone's option grid) or rows of one (a radio list).
  const choiceGroups = new Set<Element>();
  for (const radio of document.body.querySelectorAll('[role=radio]')) {
    if (radio.parentElement !== null && shown(radio)) choiceGroups.add(radio.parentElement);
  }
  for (const group of choiceGroups) {
    if (group.closest('[data-qa-ignore], [aria-hidden=true]') !== null) continue;
    const boxes = [...group.children]
      .filter((el) => el.matches('[role=radio]') && shown(el))
      .map((el) => el.getBoundingClientRect());
    const lines: DOMRect[][] = [];
    for (const box of boxes) {
      const line = lines.find((l) => Math.abs((l[0]?.top ?? 0) - box.top) <= 2);
      if (line === undefined) lines.push([box]);
      else line.push(box);
    }
    if (lines.length < 2) continue;
    const ragged = lines.some(
      (line) =>
        line.length > 1 &&
        Math.max(...line.map((b) => b.width)) - Math.min(...line.map((b) => b.width)) > 2,
    );
    if (ragged) {
      report('uneven-choice', name(group), `${String(lines.length)} lines of unequal options`);
    }
  }

  // One level of tabs: a tab bar straight under another (sharing their width) is a second level.
  const tabBars = [...document.body.querySelectorAll('[role=tablist]')].filter(
    (el) => shown(el) && el.closest('[data-qa-ignore]') === null,
  );
  // A dialog is its own layer: its tabs never stack with the page's tabs behind it.
  const layer = (el: Element): Element | null => el.closest('[role=dialog], [role=alertdialog]');
  for (const a of tabBars) {
    for (const b of tabBars) {
      if (a === b || a.contains(b) || b.contains(a) || layer(a) !== layer(b)) continue;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const overlapX = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const gap = rb.top - ra.bottom;
      if (gap >= -1 && gap < 64 && overlapX > Math.min(ra.width, rb.width) * 0.5) {
        report('stacked-tabs', `${name(a)} / ${name(b)}`, `${String(Math.round(gap))}px apart`);
      }
    }
  }

  // A scroller inside a scroller on the same axis, both with something to scroll.
  const scrolls = (el: Element, axis: 'x' | 'y'): boolean => {
    const style = getComputedStyle(el);
    const overflow = axis === 'y' ? style.overflowY : style.overflowX;
    if (overflow !== 'auto' && overflow !== 'scroll') return false;
    return axis === 'y'
      ? el.scrollHeight > el.clientHeight + 1
      : el.scrollWidth > el.clientWidth + 1;
  };
  const barShown = (el: Element, axis: 'x' | 'y'): boolean =>
    axis === 'y'
      ? (el as HTMLElement).offsetWidth - el.clientWidth > 0
      : (el as HTMLElement).offsetHeight - el.clientHeight > 0;
  for (const el of document.body.querySelectorAll('*')) {
    if (!(el instanceof HTMLElement) || !shown(el)) continue;
    // A boxed picker (a long list of suppliers to choose one from) is a control, not a region of
    // the page: it scrolls its own rows under its search field.
    if (el.matches('[role=radiogroup], [role=listbox]')) continue;
    for (const axis of ['y'] as const) {
      if (!scrolls(el, axis) || !barShown(el, axis)) continue;
      for (let up = el.parentElement; up !== null && up !== document.body; up = up.parentElement) {
        if (scrolls(up, axis) && barShown(up, axis)) {
          report('nested-scroll', `${name(el).slice(0, 60)}`, 'scrolls inside a scrolling region');
          break;
        }
      }
    }
  }

  // A drawn button (a rounded shape with a border or its own fill) flush against the edge of the
  // panel it sits in, or against the drawn button under it. Rows of a list are not drawn buttons.
  const fillOf = (el: Element): string => {
    for (let node: Element | null = el; node !== null; node = node.parentElement) {
      const fill = rgba(getComputedStyle(node).backgroundColor);
      if (fill !== null && fill[3] > 0.6) return fill.slice(0, 3).join(',');
    }
    return '255,255,255';
  };
  const ownFill = (el: Element): boolean =>
    el.parentElement !== null && fillOf(el) !== fillOf(el.parentElement);
  const bordered = (el: Element): boolean => {
    const style = getComputedStyle(el);
    return parseFloat(style.borderTopWidth) > 0 && parseFloat(style.borderBottomWidth) > 0;
  };
  const drawnButton = (el: Element): boolean =>
    parseFloat(getComputedStyle(el).borderTopLeftRadius) > 0 && (bordered(el) || ownFill(el));

  // Buttons next to each other in a wrapping row that also holds something else: together they fit
  // on a line, yet they are drawn on two. Links named in running text flow with its words.
  const isAction = (el: Element): boolean => {
    const buttons = el.matches('button, a[href], [role=button]')
      ? [el]
      : [...el.querySelectorAll('button, a[href], [role=button]')].filter(shown);
    const only = buttons.length === 1 ? buttons[0]! : null;
    return (
      only !== null &&
      (!only.hasAttribute('role') || only.matches('[role=button], [role=link]')) &&
      textOf(only) !== '' &&
      textOf(only) === textOf(el)
    );
  };
  const hasDrawn = (item: Element): boolean =>
    [item, ...item.querySelectorAll('button, a[href], [role=button]')].some(drawnButton);
  for (const row of new Set(
    [...controls].flatMap((el) => [el.parentElement, el.parentElement?.parentElement]),
  )) {
    if (row === null || row === undefined || row.closest('[data-qa-ignore]') !== null) continue;
    const style = getComputedStyle(row);
    if (style.display !== 'flex' || !style.flexDirection.startsWith('row')) continue;
    if (style.flexWrap === 'nowrap') continue;
    const items = [...row.children].filter(shown);
    if (items.every(isAction)) continue;
    const inner =
      row.getBoundingClientRect().width -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight);
    const gap = parseFloat(style.columnGap) || 0;
    const runs: Element[][] = [[]];
    for (const item of items) {
      if (isAction(item)) runs.at(-1)!.push(item);
      else runs.push([]);
    }
    for (const run of runs) {
      if (run.length < 2 || !run.some((item) => hasDrawn(item))) continue;
      const boxes = run.map((item) => item.getBoundingClientRect());
      const together = boxes.reduce((sum, box) => sum + box.width, gap * (run.length - 1));
      if (together > inner + 1) continue;
      const at = boxes.findIndex((box, i) => i > 0 && box.top >= boxes[i - 1]!.bottom - 1);
      if (at > 0) {
        report('actions-split', `${name(run[at - 1]!)} / ${name(run[at]!)}`, 'on two lines');
      }
    }
  }

  const isPanel = (el: Element): boolean => bordered(el) || ownFill(el);
  const drawn = [...controls].filter(
    (el) =>
      el.matches('button, [role=button]') &&
      shown(el) &&
      el.closest(
        '[data-qa-ignore], [role=tablist], [role=menu], [role=listbox], [role=radiogroup]',
      ) === null &&
      drawnButton(el) &&
      // A button scrolled under a sticky header or out of view is not on screen to crowd anything.
      onTop(el, el.getBoundingClientRect()),
  );
  const scrollerOf = (el: Element): Element | null => {
    for (let up = el.parentElement; up !== null; up = up.parentElement) {
      const { overflowY, position } = getComputedStyle(up);
      // A bar pinned inside a scrolling region stays put while the rest slides under it.
      if (position === 'sticky' || position === 'fixed') return up;
      if (overflowY === 'auto' || overflowY === 'scroll') return up;
    }
    return null;
  };
  for (const el of drawn) {
    const box = el.getBoundingClientRect();
    let panel: Element | null = el.parentElement;
    while (panel !== null && panel !== document.body && !isPanel(panel))
      panel = panel.parentElement;
    if (panel !== null && panel !== document.body) {
      const edge = panel.getBoundingClientRect();
      const room: number[] = [];
      // Where a list happens to be cut by its scrolling region is no edge the button was given.
      const scroller = scrollerOf(el);
      const cut = scroller !== null && panel.contains(scroller) ? scroller : null;
      if (cut === null || cut.scrollTop < 1) room.push(box.top - edge.top);
      if (cut === null || cut.scrollTop + cut.clientHeight >= cut.scrollHeight - 1) {
        room.push(edge.bottom - box.bottom);
      }
      if (box.width < edge.width - 1) room.push(box.left - edge.left, edge.right - box.right);
      if (room.some((d) => d >= -0.5 && d < 4)) {
        report('cramped-edge', name(el), 'touches the edge of its panel');
        continue;
      }
    }
    const below = drawn.find((other) => {
      // A button scrolled down to a fixed bar's edge is not crowding the bar: the two do not move
      // together, so only buttons in the same scrolling region are each other's neighbours.
      if (other === el || scrollerOf(other) !== scrollerOf(el)) return false;
      const b = other.getBoundingClientRect();
      const overlapX = Math.min(b.right, box.right) - Math.max(b.left, box.left);
      const gap = b.top - box.bottom;
      return overlapX > 8 && gap >= -0.5 && gap < 4;
    });
    if (below !== undefined)
      report('cramped-edge', `${name(el)} / ${name(below)}`, 'no room under it');
  }

  for (const grid of document.querySelectorAll('[role=grid]')) {
    const rows = [...grid.querySelectorAll('[role=row]')];
    const head = rows.find((row) => row.querySelector(':scope > [role=columnheader]') !== null);
    const body = rows.find(
      (row) => shown(row) && row.querySelector(':scope > [role=gridcell]') !== null,
    );
    if (head === undefined || body === undefined) continue;
    const titles = [...head.children];
    const cells = [...body.children];
    if (titles.length !== cells.length) continue;
    titles.forEach((title, i) => {
      if (getComputedStyle(title).justifyContent !== 'flex-end') return;
      const label = title.firstElementChild ?? title;
      const cell = cells[i]!;
      if (!shown(label) || !shown(cell)) return;
      // Its words, not the box: a sort button's padding and its unseen arrow are not the title.
      const words = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      let end = Number.NEGATIVE_INFINITY;
      for (let node = words.nextNode(); node !== null; node = words.nextNode()) {
        if ((node.textContent ?? '').trim() === '') continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        end = Math.max(end, range.getBoundingClientRect().right);
      }
      if (end === Number.NEGATIVE_INFINITY) return;
      const gap = Math.abs(end - cell.getBoundingClientRect().right);
      if (gap > 2) {
        report('column-misaligned', name(title), `${String(Math.round(gap))}px off its values`);
      }
    });
  }

  // How text broke: each line it drew, from its words' own boxes.
  const drawnLines = (el: Element): { width: number; words: number }[] => {
    // Lines past a value's cut are not drawn.
    const end = el.closest('[data-ellipsis]')?.getBoundingClientRect().bottom ?? Infinity;
    const lines: { mid: number; left: number; right: number; words: number }[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      for (const word of (node.textContent ?? '').matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const box = range.getBoundingClientRect();
        if (box.width < 1) continue;
        const mid = box.top + box.height / 2;
        if (mid > end) continue;
        const line = lines.find((one) => Math.abs(one.mid - mid) < box.height / 2);
        if (line === undefined) lines.push({ mid, left: box.left, right: box.right, words: 1 });
        else {
          line.left = Math.min(line.left, box.left);
          line.right = Math.max(line.right, box.right);
          line.words += 1;
        }
      }
    }
    return lines.map(({ left, right, words }) => ({ width: right - left, words }));
  };
  for (const el of texts) {
    if (el.matches('input, textarea, select, option')) continue;
    // Most text is one line high.
    if (el.getBoundingClientRect().height < 2 * Number.parseFloat(getComputedStyle(el).fontSize))
      continue;
    const lines = drawnLines(el);
    if (lines.length < 2) continue;
    // Text inside a text is one of its runs (a bold name): the whole is judged once.
    if (texts.some((other) => other !== el && other.contains(el))) continue;
    const last = lines.at(-1)!;
    const widest = Math.max(...lines.map((line) => line.width));
    // Two words longer together than a narrow column can hold may part, and so may
    // two facts (`holdLastWord`).
    const said = textOf(el).trim().split(/\s+/);
    const ending = said.slice(-2);
    if (
      last.words === 1 &&
      last.width < widest * 0.3 &&
      ending[0] !== '·' &&
      ending.join('').length <= 12 &&
      (said.length > 3 || ending[1]!.length <= 4)
    ) {
      report('word-alone', name(el), `${String(lines.length)} lines, the last one word`);
    }
    // On a phone at the normal font size, what fits on one line stands on one.
    if (options.fontScale === 1 && viewWidth < 600) {
      const whole = lines.reduce((sum, line) => sum + line.width, 4 * (lines.length - 1));
      const typed = el.closest('[data-ellipsis]') !== null || (el.textContent ?? '').includes('\n');
      const control = el.closest('button, [role=button], [role=radio], [role=tab]');
      const alone = control !== null && texts.filter((t) => control.contains(t)).length === 1;
      if (alone && !typed && said.length <= 4 && whole <= viewWidth - 80) {
        report('label-broken', name(el), `${String(lines.length)} lines`);
      } else if (
        !typed &&
        // A name or a label; a sentence may take two lines beside its button.
        !/[.?!]$/.test(textOf(el).trim()) &&
        Number(getComputedStyle(el).fontWeight) >= 600 &&
        el.closest('[role=heading], h1') === null
      ) {
        let cell: Element = el;
        while (
          cell.parentElement !== null &&
          getComputedStyle(cell.parentElement).flexDirection !== 'row'
        )
          cell = cell.parentElement;
        const line = cell.parentElement;
        const at = cell.getBoundingClientRect();
        // Only words give way: a picture, a tick box, a switch or the row's own number keeps its
        // place beside the name.
        const beside = [...(line?.children ?? [])].filter((node) => {
          const box = node.getBoundingClientRect();
          return (
            node !== cell &&
            box.top < at.bottom &&
            box.bottom > at.top &&
            !(box.left < at.left && /^\d{1,3}$/.test(textOf(node).trim())) &&
            texts.some((t) => node.contains(t) && !iconOnly(textOf(t)))
          );
        });
        const freed = beside.reduce((sum, node) => sum + node.getBoundingClientRect().width, 0);
        if (freed > 0 && whole <= at.width + freed) {
          report('name-squeezed', name(el), `${String(lines.length)} lines beside other text`);
        }
      }
    }
    // Large text needs one line more before the button is in its way.
    const tooMany = options.fontScale > 1 ? 4 : 3;
    // A page's title keeps its line with the buttons of the top bar.
    if (
      lines.length < tooMany ||
      el.closest('button, [role=button], a[href], [role=heading], h1') !== null
    )
      continue;
    let item: Element = el;
    while (
      item.parentElement !== null &&
      getComputedStyle(item.parentElement).flexDirection !== 'row'
    )
      item = item.parentElement;
    const row = item.parentElement;
    if (row === null || getComputedStyle(row).display !== 'flex') continue;
    const top = item.getBoundingClientRect();
    // Facts written one under another ("\n" kept) are lines of their own, not a sentence broken up.
    const written = getComputedStyle(el).whiteSpace.startsWith('pre')
      ? (el.textContent ?? '').split('\n').length
      : 1;
    if (lines.length <= written) continue;
    // A line of twenty letters' width or more reads well, whatever stands beside it.
    if (top.width >= 20 * Number.parseFloat(getComputedStyle(el).fontSize)) continue;
    const buttons = [...row.children].filter((node) => {
      const box = node.getBoundingClientRect();
      return (
        node !== item &&
        box.top < top.bottom &&
        box.bottom > top.top &&
        (node.matches('button, [role=button]') ||
          node.querySelector('button, [role=button]') !== null) &&
        // An icon, or a tile taller than the text, does not take the text's room.
        !iconOnly(textOf(node)) &&
        box.height < top.height
      );
    });
    const all = lines.reduce((sum, line) => sum + line.width, 0);
    const room = buttons.reduce((sum, node) => sum + node.getBoundingClientRect().width, top.width);
    if (buttons.length > 0 && Math.ceil((all * 1.05) / room) < lines.length) {
      report('text-squeezed', name(el), `${String(lines.length)} lines beside a button`);
    }
  }

  // A text button has no drawn edge, so its padding only shows as words that miss the column's edge.
  const quiet = (el: Element): boolean =>
    el.matches('button, [role=button], a[href]') &&
    !bordered(el) &&
    !ownFill(el) &&
    !iconOnly(textOf(el)) &&
    textOf(el) !== '' &&
    el.closest(
      '[data-qa-ignore], [role=tablist], [role=menu], [role=listbox], [role=radiogroup], [role=grid], nav, li',
    ) === null;
  /** In a centred column (an error's title, words and buttons) an edge two share is a chance. */
  const centred = (el: Element): boolean => {
    for (let up = el.parentElement, n = 0; up !== null && n < 3; up = up.parentElement, n += 1) {
      const style = getComputedStyle(up);
      if (style.flexDirection === 'column' && style.alignItems === 'center') return true;
    }
    return false;
  };
  /** Where what is drawn in `el` starts and ends: a box with an edge or a fill, else its words. */
  const inkOf = (el: Element): { left: number; right: number } | null => {
    if (texts.includes(el)) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = [...range.getClientRects()].filter((box) => box.width > 1);
      if (lines.length === 0) return null;
      return {
        left: Math.min(...lines.map((box) => box.left)),
        right: Math.max(...lines.map((box) => box.right)),
      };
    }
    return isPanel(el) || el.matches('svg, img, input') ? el.getBoundingClientRect() : null;
  };
  // Words that begin where a wider box around them does stand on its left: where they end is chance.
  const standsLeft = (el: Element, ink: { left: number; right: number }) => {
    for (let up: Element | null = el, n = 0; up !== null && n < 5; up = up.parentElement, n += 1) {
      const around = up.getBoundingClientRect();
      const style = getComputedStyle(up);
      const from = around.left + parseFloat(style.paddingLeft);
      const to = around.right - parseFloat(style.paddingRight);
      if (ink.left - from > 2) return false;
      if (to - ink.right > 2) return true;
    }
    return false;
  };
  for (const el of controls) {
    if (!shown(el) || !quiet(el) || centred(el)) continue;
    const box = el.getBoundingClientRect();
    // A wide one is a row of a list and a letter or two is a round button, not one of a few words.
    if (box.width > 280 || (el.textContent ?? '').trim().length < 3 || !onTop(el, box)) continue;
    const parts = [el, ...el.querySelectorAll('*')].filter(
      (part) => part !== el || texts.includes(el),
    );
    const words = parts.map(inkOf).filter((ink) => ink !== null);
    if (words.length === 0) continue;
    const padStart = Math.min(...words.map((ink) => ink.left)) - box.left;
    const padEnd = box.right - Math.max(...words.map((ink) => ink.right));
    // With room or words beside it on its line, it only happens to stand at that edge.
    const row = el.parentElement!;
    const rowEnd =
      row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight);
    const rowStart =
      row.getBoundingClientRect().left + parseFloat(getComputedStyle(row).paddingLeft);
    // Buttons gathered at the end of a wider line (`ActionRow`) share the edge they end on: where the
    // first of them starts is chance.
    const line = row.parentElement;
    const lineBox = line?.getBoundingClientRect();
    const gatheredAtEnd =
      line !== null &&
      lineBox !== undefined &&
      rowStart - lineBox.left - parseFloat(getComputedStyle(line).paddingLeft) > 16 &&
      Math.abs(lineBox.right - parseFloat(getComputedStyle(line).paddingRight) - rowEnd) < 1;
    // The column: the nearest box around it with something else drawn above or under the button.
    let start = false;
    let end = false;
    // Words already on one edge may end wherever they do on the other.
    let onStart = false;
    let onEnd = false;
    for (let up = el.parentElement, n = 0; up !== null && n < 5; up = up.parentElement, n += 1) {
      for (const other of up.querySelectorAll('*')) {
        if (el.contains(other) || other.contains(el) || !shown(other) || quiet(other)) continue;
        if (
          other.closest('button, [role=button], a[href]') !== other &&
          quiet(other.closest('button, [role=button], a[href]') ?? up)
        )
          continue;
        const at = other.getBoundingClientRect();
        if (at.bottom > box.top + 4 && at.top < box.bottom - 4) continue;
        const ink = inkOf(other);
        if (ink === null) continue;
        if (Math.abs(ink.left - box.left) < 1) start = true;
        if (Math.abs(ink.right - box.right) < 1 && !standsLeft(other, ink)) end = true;
        if (Math.abs(ink.left - box.left - padStart) < 1) onStart = true;
        if (Math.abs(ink.right - box.right + padEnd) < 1) onEnd = true;
      }
      if (((start || end) && (onStart || onEnd)) || isPanel(up)) break;
    }
    // One hanging outside its row already has its words on the edge: on one side is enough, as its
    // other side then only happens to meet something above.
    const hangsEnd = Math.abs(box.right - rowEnd - padEnd) < 2;
    const hangsStart = Math.abs(rowStart - box.left - padStart) < 2;
    if (
      start &&
      !gatheredAtEnd &&
      !hangsEnd &&
      !onStart &&
      !onEnd &&
      Math.abs(box.left - rowStart) < 1 &&
      padStart > 3 &&
      padStart <= 16
    )
      report('edge-missed', name(el), `${String(Math.round(padStart))}px in from the left edge`);
    else if (
      end &&
      !hangsStart &&
      !onStart &&
      !onEnd &&
      Math.abs(rowEnd - box.right) < 1 &&
      padEnd > 3 &&
      padEnd <= 16
    )
      report('edge-missed', name(el), `${String(Math.round(padEnd))}px short of the right edge`);
  }

  for (const field of document.body.querySelectorAll('input')) {
    if (!shown(field) || field.closest('[data-qa-ignore]') !== null) continue;
    const style = getComputedStyle(field);
    const typedNumber =
      /^[\d.,\s]+$/.test(field.value) && field.value.replace(/\D/g, '').length <= 8;
    const inField = typedNumber
      ? field.value
      : field.value === '' && field.placeholder.length > 3
        ? field.placeholder
        : null;
    if (inField !== null) {
      const pen = document.createElement('canvas').getContext('2d');
      if (pen !== null) {
        pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        // A search field's own `clientWidth` already leaves its padding out, so its box is measured.
        const room =
          field.offsetWidth -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight) -
          parseFloat(style.borderLeftWidth) -
          parseFloat(style.borderRightWidth);
        const needs = pen.measureText(inField).width;
        if (needs > room + 1)
          report(
            typedNumber ? 'number-cut' : 'placeholder-cut',
            `${name(field)} "${inField}"`,
            `${String(Math.round(needs))}px in ${String(Math.round(room))}px`,
          );
      }
    }
    // The field as drawn: the bordered box around it, its unit and its clear button.
    let shell: Element = field;
    while (!bordered(shell) && shell.parentElement !== null) shell = shell.parentElement;
    const box = shell.getBoundingClientRect();
    if (box.height < 28 || box.height > 60 * options.fontScale) continue;
    for (const el of drawn) {
      // A chip is its own kind of control, and a bar under a scrolling list is not beside its fields.
      if (shell.contains(el) || el.matches('[aria-pressed], [role=checkbox], [role=switch]'))
        continue;
      if (scrollerOf(el) !== scrollerOf(shell)) continue;
      // A pane open over the page hides the field; what holds the button as well does not.
      const over = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (over !== null && !onTop(shell, box) && !over.contains(el)) continue;
      const other = el.getBoundingClientRect();
      const gap = Math.max(other.left - box.right, box.left - other.right);
      const off = Math.abs(other.height - box.height);
      const beside = other.top < box.bottom - 8 && other.bottom > box.top + 8;
      const level = Math.abs(other.top - box.top) < 1 && Math.abs(other.bottom - box.bottom) < 1;
      if (gap >= 0 && gap <= 16 && beside && !level && off < 12)
        report(
          'uneven-heights',
          `${name(shell)} / ${name(el)}`,
          `${String(Math.round(box.height))}px beside ${String(Math.round(other.height))}px`,
        );
    }
  }

  // Alignment: what a title stands over starts on the title's own left edge.
  const TITLE_SIZE = 17;
  for (const el of texts) {
    const style = getComputedStyle(el);
    if (parseFloat(style.fontSize) / options.fontScale < TITLE_SIZE) continue;
    if (
      Number(style.fontWeight) < 600 ||
      el.closest('button, [role=button], a[href], nav') !== null
    )
      continue;
    const box = el.getBoundingClientRect();
    if (!onTop(el, box) || centred(el) || !['left', 'start'].includes(style.textAlign)) continue;
    // A figure over its unit ("5", "Stok") is no title, and lines up on its right.
    if (!/\p{L}{2}/u.test(textOf(el).replace(/^[−+-]?Rp/, ''))) continue;
    const column = [
      ...texts,
      ...document.body.querySelectorAll('svg, img, input, textarea'),
    ].filter(
      (other) =>
        other !== el &&
        !other.contains(el) &&
        !el.contains(other) &&
        shown(other) &&
        // The fade at the end of a row that scrolls is drawn over it, and takes no touch.
        getComputedStyle(other).pointerEvents !== 'none' &&
        scrollerOf(other) === scrollerOf(el) &&
        layer(other) === layer(el),
    );
    // A word in bold inside a sentence is no title.
    if (texts.some((other) => other !== el && other.contains(el))) continue;
    // The line under the title, whatever it holds: a tick or an icon may be what starts it.
    const under = column
      .map((other) => ({ other, at: other.getBoundingClientRect() }))
      .filter(
        ({ at }) => at.top >= box.bottom - 2 && at.left < box.right && at.right > box.left - 24,
      );
    const top = Math.min(...under.map(({ at }) => at.top));
    const line = under
      .filter(({ at }) => at.top < top + 16)
      .sort((one, two) => one.at.left - two.at.left)[0];
    if (line === undefined || top - box.bottom > 40) continue;
    let up: Element | null = line.other;
    while (up !== null && !up.contains(el) && !isPanel(up)) up = up.parentElement;
    if (up === null || !up.contains(el) || centred(line.other)) continue;
    // Nor a name in a box of its own over what stands outside it.
    let own: Element | null = el;
    while (own !== null && !own.contains(line.other) && !isPanel(own)) own = own.parentElement;
    if (own === null || !own.contains(line.other)) continue;
    // An icon font's glyph is hidden from readers and so is no text here, but it starts the line.
    const led = (words: Element): boolean => {
      const { left } = words.getBoundingClientRect();
      for (let at: Element | null = words; at !== null && at !== up; at = at.parentElement) {
        const icon = at.previousElementSibling?.getBoundingClientRect();
        if (icon !== undefined && icon.width > 4 && icon.right <= left + 1) return true;
      }
      return false;
    };
    if (led(el) || led(line.other)) continue;
    // From where the words are drawn: a row may hold its padding on the text itself.
    const off = (inkOf(line.other) ?? line.at).left - (inkOf(el) ?? box).left;
    if (Math.abs(off) > 3 && Math.abs(off) <= 24)
      report(
        'title-offset',
        `${name(el)} / ${name(line.other)}`,
        `the first line under it starts ${String(Math.round(off))}px off the title's edge`,
      );
  }

  // Alignment: a question and the choice under it share an edge.
  for (const el of document.body.querySelectorAll('.question')) {
    const choice = el.nextElementSibling;
    const words = inkOf(el);
    if (choice === null || words === null || !shown(el) || !shown(choice)) continue;
    const parts = [
      ...choice.querySelectorAll('button, [role=button], input, textarea, select'),
    ].filter(shown);
    if (isPanel(choice) || choice.matches('button, input, textarea')) parts.push(choice);
    if (parts.length === 0) continue;
    const boxes = parts.map((part) => part.getBoundingClientRect());
    const from = Math.min(...boxes.map((box) => box.left));
    const to = Math.max(...boxes.map((box) => box.right));
    // Beside its choice, a question stands apart from it on purpose.
    if (Math.min(...boxes.map((box) => box.top)) < el.getBoundingClientRect().bottom - 4) continue;
    if (Math.abs(words.left - from) > 8 && Math.abs(words.right - to) > 8)
      report(
        'question-adrift',
        name(el),
        `its choice starts ${String(Math.round(from - words.left))}px from where the question does`,
      );
  }

  // Proximity: a small muted line belongs to one neighbour, so it stands clearly nearer to it.
  const NOTE_REACH = 12;
  const saturation = ([r, g, b]: readonly number[]): number =>
    Math.max(r!, g!, b!) - Math.min(r!, g!, b!);
  const blocks = [...document.body.querySelectorAll('svg, img, video, canvas, input, textarea')]
    .concat([...controls].filter(drawnButton))
    .filter((el) => shown(el) && el.closest('[data-qa-ignore]') === null);
  for (const el of texts) {
    if (el.closest('button, [role=button], a[href], [role=grid], label') !== null) continue;
    if (texts.some((other) => other !== el && other.contains(el)) || centred(el)) continue;
    const style = getComputedStyle(el);
    const size = parseFloat(style.fontSize) / options.fontScale;
    const ink = rgba(style.color);
    if (size > 14.5 || Number(style.fontWeight) >= 600 || ink === null) continue;
    // Muted grey: neither the body's black nor a warning's colour.
    if (saturation(ink) > 24 || luminance(ink) < 0.05) continue;
    const box = el.getBoundingClientRect();
    if (!onTop(el, box)) continue;
    const scroller = scrollerOf(el);
    let above = Infinity;
    let below = Infinity;
    let under: Element | null = null;
    let beside = false;
    for (const other of [...texts, ...blocks]) {
      if (other === el || other.contains(el) || el.contains(other)) continue;
      if (scrollerOf(other) !== scroller || layer(other) !== layer(el)) continue;
      const at = other.getBoundingClientRect();
      if (at.right <= box.left + 1 || at.left >= box.right - 1) {
        // Part of a row: its line belongs to the row's own layout.
        if (at.top < box.bottom - 4 && at.bottom > box.top + 4) beside = true;
        continue;
      }
      if (at.bottom <= box.top + 2) above = Math.min(above, box.top - at.bottom);
      else if (at.top >= box.bottom - 2) {
        if (at.top - box.bottom < below) under = other;
        below = Math.min(below, at.top - box.bottom);
      } else beside = true;
    }
    if (beside || above === Infinity || below === Infinity) continue;
    // A bar at the foot of a page ("1–9 dari 9") says something of the whole page, and a time in a
    // chat's bubble stands in its corner.
    if (above > 96 * options.fontScale || !/\p{L}{2}/u.test(textOf(el))) continue;
    if (Math.min(above, below) <= NOTE_REACH * options.fontScale) continue;
    // A field or a tile ends at its drawn edge, and the words inside a small one are no loose note.
    let chip = false;
    for (const other of document.body.querySelectorAll('*')) {
      if (!isPanel(other) || !shown(other)) continue;
      const at = other.getBoundingClientRect();
      if (other.contains(el)) {
        if (at.height < box.height + 24) chip = true;
        continue;
      }
      if (scrollerOf(other) !== scroller || layer(other) !== layer(el)) continue;
      if (at.right <= box.left + 1 || at.left >= box.right - 1) continue;
      if (at.bottom <= box.top + 2) above = Math.min(above, box.top - at.bottom);
      else if (at.top >= box.bottom - 2) below = Math.min(below, at.top - box.bottom);
    }
    if (chip) continue;
    // Who recorded the page, over its final move ("Batalkan"), is a group of its own at the end.
    if (under?.closest('button, [role=button]') != null && centred(under)) continue;
    const nearest = Math.min(above, below);
    if (nearest > NOTE_REACH * options.fontScale)
      report(
        'note-adrift',
        name(el),
        `${String(Math.round(above))}px under what is above, ${String(Math.round(below))}px over what is below`,
      );
  }

  return issues;
}

/**
 * An init script that draws the page as a phone set to a larger system font: every font size and
 * line height the page styles is multiplied by `scale`. React Native Web always reports a font
 * scale of 1, so this is the browser's stand-in for Android's and iOS's text size setting.
 */
export function fontScaleScript(scale: number): string {
  if (scale === 1) return '';
  return `(() => {
    const scale = ${String(scale)};
    // The system font size, as the app reads it on a device (viewport.tsx); a browser always says 1.
    globalThis.bolusiFontScale = scale;
    const grow = (text) => String(text).replace(/(font-size|line-height)(\\s*:\\s*)([\\d.]+)px/g,
      (_, prop, sep, px) => prop + sep + (parseFloat(px) * scale).toFixed(2) + 'px');
    const insertRule = CSSStyleSheet.prototype.insertRule;
    CSSStyleSheet.prototype.insertRule = function (rule, index) { return insertRule.call(this, grow(rule), index); };
    for (const prop of ['fontSize', 'lineHeight']) {
      const own = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, prop);
      if (own === undefined || own.set === undefined) continue;
      Object.defineProperty(CSSStyleDeclaration.prototype, prop, { ...own, set(value) {
        const px = typeof value === 'number' ? value : /^[\\d.]+px$/.test(value) ? parseFloat(value) : null;
        own.set.call(this, px === null ? value : px * scale + 'px');
      } });
    }
    const setProperty = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (prop, value, priority) {
      const sized = (prop === 'font-size' || prop === 'line-height') && /^[\\d.]+px$/.test(String(value));
      return setProperty.call(this, prop, sized ? parseFloat(value) * scale + 'px' : value, priority);
    };
  })();`;
}

/** The slice of Playwright's `Page` the audit needs, so this package does not depend on it. */
interface AuditPage {
  evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R>;
}

/**
 * Waits until no finite CSS transition or animation is running, so colours and boxes are read at
 * their settled values: a button turning from its disabled grey to the primary fill reads as low
 * contrast halfway. Endless ones (a spinner, a skeleton pulse) never settle and are not waited for.
 * Runs inside the page, so it stays self-contained.
 */
export async function settleAnimations(timeoutMs: number): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  const frame = (): Promise<void> =>
    new Promise((resolve) => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
  for (;;) {
    // A frame first, so a transition started by the last change is already listed.
    await frame();
    const running = document
      .getAnimations()
      .filter(
        (animation) =>
          animation.playState === 'running' &&
          animation.effect?.getComputedTiming().endTime !== Infinity,
      );
    const left = deadline - performance.now();
    if (running.length === 0 || left <= 0) return;
    await Promise.race([
      Promise.allSettled(running.map((animation) => animation.finished)),
      new Promise((resolve) => setTimeout(resolve, left)),
    ]);
  }
}

/** How long a page may take to stop moving. Past it, the page is checked as it is. */
const SETTLE_LIMIT_MS = 2000;

/** Throws one readable error listing every issue on the page, for a failing test to show. */
export async function expectCleanLayout(
  page: AuditPage,
  options: LayoutAuditOptions,
  label = '',
): Promise<void> {
  const deadline = Date.now() + SETTLE_LIMIT_MS;
  let issues: LayoutIssue[] | null = null;
  // The settling and the audit are two calls into the page, and a transition can start between
  // them (a button that becomes active again on a timer). The audit then answers `null`.
  while (issues === null) {
    const left = Math.max(0, deadline - Date.now());
    await page.evaluate(settleAnimations, left);
    issues = await page.evaluate(auditLayout, { ...options, evenMoving: left === 0 });
  }
  if (issues.length === 0) return;
  const lines = issues.map((issue) => `  ${issue.rule}: ${issue.where} (${issue.detail})`);
  throw new Error(`Layout check failed${label ? ` on ${label}` : ''}:\n${lines.join('\n')}`);
}
