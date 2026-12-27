/**
 * What can be pressed in a message's words: a web address and an Indonesian mobile number, as staff
 * write them. A number that may be something else (a price, an IMEI, a bank account, a record's
 * number) is left as plain words, and so is an address that reads as another one than it opens.
 */

export type ChatLink =
  | {
      readonly kind: 'web';
      /** What the browser is given: the address as it is written, always http or https. */
      readonly url: string;
    }
  | {
      readonly kind: 'phone';
      /** With its country code, digits only ("6281234567890"), as WhatsApp and a call want it. */
      readonly number: string;
    };

export interface ChatLinkPart {
  readonly text: string;
  /** What a press on this part opens; null for plain words. */
  readonly link: ChatLink | null;
}

interface Found {
  readonly from: number;
  readonly to: number;
  readonly link: ChatLink;
}

/** Characters that turn the direction of what follows, so an address could read as another one. */
const TURNS_TEXT = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/;

/**
 * An address may start here: not inside a word, a longer name, a path, an e-mail or another scheme.
 * The host is plain Latin letters, so none can imitate another with a look-alike one.
 */
const WEB =
  /(?<![\p{L}\p{N}@/\\._-])(?:(https?):\/\/)?((?:[a-z0-9-]+\.)+(?:[a-z]{2,}|\d{1,3}))(:\d{2,5})?((?:[/?#][!#-;=?-[\]_a-z~]*)?)/giu;

/** The endings taken for an address with no "https://" or "www." before it, among sentences. */
const KNOWN_ENDING =
  /\.(?:com|net|org|id|io|co|me|app|dev|shop|store|site|link|page|biz|xyz|asia|cloud|ai|tv|gl|ly|ee|be|gg|watch|google|cn|sg|my)$/i;

/**
 * Signs that can pass for the "/", "." or accent of an address: beside one, what is pressed would
 * read as a longer address than it opens. "…" and "•" are how staff write, as is an emoji.
 */
const LOOKS_LIKE_ADDRESS = /^(?![\uFE0F\u2026\u2022\p{ASCII}])[\p{M}\p{Sm}\p{Po}]$/u;
const ASCII = /^\p{ASCII}*$/u;

/** What closes a sentence or a bracket after an address is no part of it. */
function withoutClosing(path: string): string {
  // How many more of each bracket close than open.
  const extra = { ')': 0, ']': 0 };
  for (const sign of path) {
    if (sign === ')' || sign === ']') extra[sign] += 1;
    else if (sign === '(') extra[')'] -= 1;
    else if (sign === '[') extra[']'] -= 1;
  }
  let end = path.length;
  for (; end > 0; end -= 1) {
    const last = path.charAt(end - 1);
    if (last === ')' || last === ']') {
      if (extra[last] <= 0) break;
      extra[last] -= 1;
    } else if (!".,;:!?'*".includes(last)) break;
  }
  return path.slice(0, end);
}

function webIn(text: string): Found[] {
  if (TURNS_TEXT.test(text)) return [];
  const found: Found[] = [];
  for (const match of text.matchAll(WEB)) {
    const [whole, scheme, host = '', port = '', path = ''] = match;
    // Letters of other alphabets that count as "s" and "k" where case is ignored.
    if (!ASCII.test(whole)) continue;
    const after = text.slice(match.index + whole.length);
    if (LOOKS_LIKE_ADDRESS.test(text.charAt(match.index - 1))) continue;
    if (LOOKS_LIKE_ADDRESS.test(after.charAt(0))) continue;
    // Cut short by something the address may not hold, what is left would open another page.
    if (/^(?:[\p{L}\p{N}\p{Cf}@\\_%-]|[.:][\p{L}\p{N}])/u.test(after)) continue;
    const numeric = /^\d+$/.test(host.slice(host.lastIndexOf('.') + 1));
    if (numeric && (scheme === undefined || !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host))) continue;
    if (host.split('.').some((label) => /^-|-$/.test(label))) continue;
    // "11.gl", "Rp50.000.id": a figure with a word after it.
    if (scheme === undefined && host.split('.').some((label) => /^(?:rp)?\d+$/i.test(label)))
      continue;
    // "v1.2.app" is a version.
    if (scheme === undefined && /^v\d+\./i.test(host)) continue;
    if (scheme === undefined && !/^www\.(?:[^.]+\.)+/i.test(host) && !KNOWN_ENDING.test(host)) {
      continue;
    }
    const start = whole.length - path.length;
    const kept = whole.slice(0, start) + withoutClosing(path);
    // A phone's keyboard writes "Https://" at the start of a sentence.
    const url =
      scheme === undefined
        ? `https://${kept}`
        : `${scheme.toLowerCase()}://${host}${port}${withoutClosing(path)}`;
    found.push({ from: match.index, to: match.index + kept.length, link: { kind: 'web', url } });
  }
  return found;
}

/** Where a mobile number may start: "08…", "62 8…" or "+62 8…". None starts with 080, 084 or 086. */
const PHONE_START = /(\+62|62|0)([ \u00A0.-]?)(?=0?8[1-35789])/g;
/** One gap inside a number: a dash with or without spaces, a dot or a space. */
const PHONE_GAP = /^( ?[-\u2010-\u2013] ?|[.]|[ \u00A0])(\d+)/;
const PHONE_MIN = 10;
const PHONE_MAX = 13;

/** Words just before a number that say it is something else. */
const NAMES_OTHER =
  /(?:^|[^\p{L}])(?:rek|rekening|norek|bca|bri|brimo|bni|bsi|btn|bpd|bank|bank papua|mandiri|cimb|niaga|danamon|permata|jago|seabank|jenius|va|virtual account|briva|imei|meid|sn|s\/n|serial|nota|resi|jne|jnt|j&t|sicepat|anteraja|tiki|pos|faktur|po|kode bayar|invoice|inv|struk|kode|token|pin|otp|nik|ktp|npwp|nisn|rp|idr)(?:\s*(?:no|nomor|nmr|a\.?n|ke|toko|saya|kami|pusat|\d))*[\s.:=#(/-]*$/iu;
/** Words just after one that say it is a bank account. */
const NAMED_ACCOUNT =
  /^[\s,(/-]*(?:a\.\s?n\b|a\/n\b|atas nama\b|bca\b|bri\b|bni\b|bsi\b|btn\b|mandiri\b|cimb\b|rek\b|rekening\b)/i;

/** The number that starts at `from`, or null when what stands there is not one for certain. */
function phoneAt(
  text: string,
  from: number,
  prefix: string,
  /** Straight after another number. */
  follows: boolean,
): Found | null {
  let end = from + prefix.length;
  // Digits counted as from the trunk 0: "+62 812" and "0812" are both four.
  const first = /^\d+/.exec(text.slice(end))?.[0] ?? '';
  let digits = first.replace(/^0/, '');
  end += first.length;
  let groups = 1;
  let gap: string | null = null;
  for (;;) {
    const next = PHONE_GAP.exec(text.slice(end));
    if (next === null) break;
    const [whole, joined = '', group = ''] = next;
    const count = digits.length + 1;
    if (count >= PHONE_MIN) {
      // Written in one piece, or with another gap after it: what follows is another figure.
      if (gap === null || joined !== gap || /^(?:0|62)8/.test(group)) break;
      if (group.length < 3) {
        if (count === 12 || count + group.length > PHONE_MAX) break;
        // "0812 3456 789 10": its last digits, or ten of something.
        if (count !== PHONE_MIN || group.length !== 2) return null;
      }
    }
    gap = joined;
    digits += group;
    groups += 1;
    end += whole.length;
  }
  const count = digits.length + 1;
  if (count < PHONE_MIN || count > PHONE_MAX) return null;
  const written = text.slice(from, end);
  // "62.812.345.678" is an amount.
  if (/^[1-9]\d{0,2}(?:\.\d{3})+$/.test(written)) return null;
  // "62 811 000 000" too.
  if (/^[1-9]\d{0,2}(?: \d{3})+$/.test(written) && written.endsWith(' 000')) return null;
  const after = text.slice(end);
  if (/^(?:[\p{L}\p{N}_@]|[-/.][\p{L}]|,\d{1,2}(?!\d))/u.test(after)) return null;
  // With its "+62" it is a phone's, whatever stands around it.
  if (!prefix.startsWith('+')) {
    if (NAMES_OTHER.test(text.slice(Math.max(0, from - 40), from))) return null;
    if (NAMED_ACCOUNT.test(after)) return null;
    // The end of a longer row of digits ("35 0812 3456 7890").
    if (
      !follows &&
      groups > 1 &&
      /(?:^|[^\p{L}\p{N}.,-])\d+[ \u00A0]$/u.test(text.slice(0, from))
    ) {
      return null;
    }
  }
  return { from, to: end, link: { kind: 'phone', number: `62${digits}` } };
}

function phonesIn(text: string): Found[] {
  const found: Found[] = [];
  let done = 0;
  for (const match of text.matchAll(PHONE_START)) {
    const from = match.index;
    if (from < done) continue;
    const before = text.slice(Math.max(0, from - 2), from);
    // Glued to a word or a figure it is part of a code or a longer number. Two numbers may share a
    // slash or a comma, and "HP.0812…" and "WA-0812…" are how staff write one.
    const glued =
      /[\p{L}\p{N}_#@+]$/u.test(before) ||
      (/\p{N}[-./,:]$/u.test(before) && from - 1 !== done) ||
      (/\p{L}[-_]$/u.test(before) &&
        !/(?:^|[^\p{L}])(?:wa|hp|telp|tlp|tel|no)-$/iu.test(
          text.slice(Math.max(0, from - 6), from),
        ));
    if (glued) continue;
    const phone = phoneAt(text, from, `${match[1] ?? ''}${match[2] ?? ''}`, from - 1 === done);
    if (phone === null) continue;
    found.push(phone);
    done = phone.to;
  }
  return found;
}

/** The words cut where they hold an address or a phone number; the parts joined are the words. */
export function linkParts(text: string): readonly ChatLinkPart[] {
  const web = webIn(text);
  const found = [
    ...web,
    ...phonesIn(text).filter(
      (phone) => !web.some((link) => phone.from < link.to && phone.to > link.from),
    ),
  ].sort((a, b) => a.from - b.from);
  const parts: ChatLinkPart[] = [];
  let done = 0;
  for (const { from, to, link } of found) {
    if (from > done) parts.push({ text: text.slice(done, from), link: null });
    parts.push({ text: text.slice(from, to), link });
    done = to;
  }
  if (done < text.length || parts.length === 0) {
    parts.push({ text: text.slice(done), link: null });
  }
  return parts;
}
