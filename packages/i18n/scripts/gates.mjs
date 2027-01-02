// The 07-i18n §7.3 CI gates, as pure functions over catalog sources so each one can be driven
// by a failing fixture in a unit test. All I/O lives in check.mjs.
import { TYPE, parse } from '@formatjs/icu-messageformat-parser';

import { ALL_ERROR_CODES, REJECTION_CODES } from './error-code-registry.mjs';
import { RESERVED_NAMESPACES } from './catalog.mjs';

/**
 * A catalog source = one JSON file's worth of labels.
 * @typedef {object} CatalogSource
 * @property {string} id           provenance for error messages (e.g. 'catalogs/core/id.json')
 * @property {string} namespace    first key segment this file owns
 * @property {string} locale       'id' | 'en' | 'zh'
 * @property {boolean} [isModule]  true for module-owned catalogs (packages/modules/src/<id>/i18n)
 * @property {Record<string, unknown>} tree  nested object, namespace segment stripped
 */

/** The locale that is complete by definition and backs the fallback chain (07-i18n §6, §7.1). */
export const SOURCE_LOCALE = 'id';
/** Exempt from the parity gate in v0 — scaffold only (07-i18n §1, §7.1.3). */
export const PARITY_EXEMPT_LOCALES = ['zh'];

const CAMEL_SEGMENT = /^[a-z][a-zA-Z0-9]*$/;
const SCREAMING_SNAKE_SEGMENT = /^[A-Z][A-Z0-9_]*$/;
const SNAKE_SEGMENT = /^[a-z][a-z0-9_]*$/;
/** 01-domain-model §4.2 — the three seeded roles. */
const ROLE_KEYS = [
  'main_owner',
  'store_owner',
  'staff',
  'cashier',
  'technician',
  'manager',
  'accountant',
  'sales',
];
const DERIVED_CORE_AREAS = ['errors', 'rejection'];
const PERMISSION_LEAVES = ['name', 'description'];

/**
 * Flatten a nested catalog tree into fully-qualified `namespace.a.b` entries.
 * @param {CatalogSource} source
 * @returns {{ key: string, value: string }[]}
 */
export function flattenSource(source) {
  /** @type {{ key: string, value: string }[]} */
  const out = [];
  /**
   * @param {Record<string, unknown>} node
   * @param {string[]} path
   */
  const walk = (node, path) => {
    for (const [segment, value] of Object.entries(node)) {
      const next = [...path, segment];
      if (value !== null && typeof value === 'object') {
        walk(/** @type {Record<string, unknown>} */ (value), next);
      } else {
        out.push({ key: next.join('.'), value: String(value) });
      }
    }
  };
  walk(source.tree, [source.namespace]);
  return out;
}

/**
 * Key grammar (07-i18n §3.1), including the two derived-key exception families.
 * @param {string} key
 * @returns {string | null} an explanation, or null when the key is legal
 */
export function keyGrammarError(key) {
  const segments = key.split('.');
  if (segments.length < 3) {
    return `has ${segments.length} segment(s); the grammar is <namespace>.<screen-or-area>.<label> (>= 3)`;
  }
  const [namespace, area] = segments;
  if (!CAMEL_SEGMENT.test(namespace)) {
    return `namespace segment '${namespace}' is not lowercase camelCase`;
  }

  // Exception — derived error keys: the final segment is the code verbatim (§3.1, §4.3).
  if (namespace === 'core' && DERIVED_CORE_AREAS.includes(area)) {
    if (segments.length !== 3) return `derived key 'core.${area}.<CODE>' takes exactly 3 segments`;
    return SCREAMING_SNAKE_SEGMENT.test(segments[2])
      ? null
      : `derived key segment '${segments[2]}' must be the SCREAMING_SNAKE code verbatim`;
  }

  // Exception — derived permission keys: permission.<module>.<action>.name|description (§3.1).
  if (namespace === 'permission') {
    if (segments.length !== 4) {
      return `derived permission key takes exactly 4 segments (permission.<module>.<action>.name|description)`;
    }
    for (const segment of segments.slice(1, 3)) {
      if (!SNAKE_SEGMENT.test(segment)) {
        return `permission id segment '${segment}' must match the registry id (snake_case)`;
      }
    }
    return PERMISSION_LEAVES.includes(segments[3])
      ? null
      : `permission key must end in ${PERMISSION_LEAVES.join(' or ')}, not '${segments[3]}'`;
  }

  // Exception — derived role keys: role.<roleKey>.name (§3.1).
  if (namespace === 'role') {
    if (segments.length !== 3)
      return `derived role key takes exactly 3 segments (role.<roleKey>.name)`;
    if (!ROLE_KEYS.includes(segments[1])) {
      return `'${segments[1]}' is not a seeded roleKey (${ROLE_KEYS.join(' | ')})`;
    }
    return segments[2] === 'name' ? null : `role key must end in 'name', not '${segments[2]}'`;
  }

  for (const segment of segments) {
    if (!CAMEL_SEGMENT.test(segment)) return `segment '${segment}' is not lowercase camelCase`;
  }
  return null;
}

/**
 * Gate: key grammar (07-i18n §7.3 "Collision check" row's grammar half, §3.1).
 * @param {CatalogSource[]} sources
 * @returns {string[]}
 */
export function checkKeyGrammar(sources) {
  const errors = [];
  for (const source of sources) {
    for (const { key } of flattenSource(source)) {
      const problem = keyGrammarError(key);
      if (problem) errors.push(`${source.id}: key '${key}' ${problem}`);
    }
  }
  return errors;
}

/**
 * Gate: collisions — the same key defined by two catalogs, or a module claiming a reserved
 * namespace (07-i18n §3.1, §7.3).
 * @param {CatalogSource[]} sources
 * @returns {string[]}
 */
export function checkCollision(sources) {
  const errors = [];

  for (const source of sources) {
    if (source.isModule && RESERVED_NAMESPACES.includes(source.namespace)) {
      errors.push(
        `${source.id}: module id '${source.namespace}' collides with a reserved namespace (${RESERVED_NAMESPACES.join(', ')})`,
      );
    }
  }

  /** @type {Map<string, string>} */
  const owner = new Map();
  for (const source of sources) {
    for (const { key } of flattenSource(source)) {
      const slot = `${source.locale}:${key}`;
      const existing = owner.get(slot);
      if (existing !== undefined && existing !== source.id) {
        errors.push(
          `key '${key}' (${source.locale}) is defined by two catalogs: ${existing} and ${source.id}`,
        );
      } else {
        owner.set(slot, source.id);
      }
    }
  }
  return errors;
}

/**
 * Every namespace a module actually USES must have a catalog behind it (task 195).
 *
 * The other catalog gates all read `sources` — the catalogs that exist — so they are structurally
 * incapable of noticing one that does not. A module shipping screen keys via `tn()` with no `i18n/`
 * dir, or with the dir somewhere `loadModuleCatalogs()` does not scan, is simply absent from
 * `sources`, and every gate stays green over the smaller set. Same shape as INC-T11 #6, where the
 * key-grammar gate was green BECAUSE the keys it should have caught were invisible to it (the real
 * denominator was 113 of 127).
 *
 * The denominator therefore comes from the CODE, not the filesystem: a `tn('notes.x')` call is the
 * module DECLARING it owns the `notes` namespace, and a module that forgot its catalog leaves no
 * directory behind to count but still makes that call.
 *
 * @param {string[]} namespaces first segment of every tn() key found in shipping source
 * @param {number} tnKeyCount how many tn() keys the scan found (the raw denominator)
 * @param {number} tnKeyFloor the collapse floor for that count
 * @param {CatalogSource[]} sources
 * @returns {string[]}
 */
export function checkModuleCatalogCoverage(namespaces, tnKeyCount, tnKeyFloor, sources) {
  const errors = [];

  // T-14: assert the denominator BEFORE trusting anything derived from it. If the tn() scan found
  // nothing, "every namespace has a catalog" is vacuously true over an empty set — which reads
  // identically to real coverage, and is the exact false assurance this gate exists to prevent.
  if (tnKeyCount < tnKeyFloor) {
    errors.push(
      `found only ${tnKeyCount} tn() key(s) (floor ${tnKeyFloor}) — TN_CALL_RE is matching nothing, so this gate would pass over an empty set`,
    );
    return errors;
  }

  // The SECOND half of the same denominator check, and the one the floor alone cannot make. The
  // namespaces are derived FROM the very keys `tnKeyCount` counts, so "keys exist but no namespace
  // came out of them" is a contradiction: the derivation step broke. Without this the loop below
  // iterates zero times and the function returns [] — a silent PASS while not one of those keys was
  // checked against a catalog. That is INC-T11 #6 exactly: green BECAUSE what it should catch became
  // invisible to it. Today `check.mjs` derives both from one list so the two cannot diverge; this
  // asserts that invariant instead of depending on it staying true through a future refactor.
  if (namespaces.length === 0) {
    errors.push(
      `${tnKeyCount} tn() key(s) were found but ZERO namespaces were derived from them — the namespace derivation is broken, so no catalog would be checked and this gate would pass over an empty set`,
    );
    return errors;
  }

  /** @type {Set<string>} */
  const covered = new Set();
  for (const source of sources) {
    if (!source.isModule) continue;
    if (flattenSource(source).length > 0) covered.add(source.namespace);
  }

  for (const namespace of namespaces) {
    if (!covered.has(namespace)) {
      errors.push(
        `namespace '${namespace}' is used by a tn() call but no module catalog contributes keys for it — expected packages/modules/${namespace}/i18n/{id,en}.json; its keys are unlinted by every catalog gate`,
      );
    }
  }
  return errors;
}

/**
 * Gate: id/en parity — nobody merges id-only keys (07-i18n §7.1.2, §7.3). `zh` is exempt.
 * @param {CatalogSource[]} sources
 * @returns {string[]}
 */
export function checkParity(sources) {
  const errors = [];
  /** @type {Map<string, Map<string, Set<string>>>} */
  const byNamespace = new Map();
  for (const source of sources) {
    if (PARITY_EXEMPT_LOCALES.includes(source.locale)) continue;
    if (!byNamespace.has(source.namespace)) byNamespace.set(source.namespace, new Map());
    const byLocale = byNamespace.get(source.namespace);
    const keys = byLocale.get(source.locale) ?? new Set();
    for (const { key } of flattenSource(source)) keys.add(key);
    byLocale.set(source.locale, keys);
  }

  for (const [namespace, byLocale] of byNamespace) {
    const sourceKeys = byLocale.get(SOURCE_LOCALE);
    if (sourceKeys === undefined) {
      errors.push(
        `namespace '${namespace}' has no '${SOURCE_LOCALE}' catalog (id is the source language)`,
      );
      continue;
    }
    for (const [locale, keys] of byLocale) {
      if (locale === SOURCE_LOCALE) continue;
      for (const key of sourceKeys) {
        if (!keys.has(key))
          errors.push(`key '${key}' is in '${SOURCE_LOCALE}' but missing from '${locale}'`);
      }
      for (const key of keys) {
        if (!sourceKeys.has(key))
          errors.push(`key '${key}' is in '${locale}' but missing from '${SOURCE_LOCALE}'`);
      }
    }
  }
  return errors;
}

/**
 * Gate: no catalog leaf is blank (task 122, 165). A whitespace-only or empty value renders as
 * blank chrome exactly like a missing key, yet is a valid string that clears codegen, typecheck
 * and every structural gate — so the canonical JSON is checked directly. Names the file, key and
 * locale an author edits. (Non-string leaves — a stray `null`/number — are caught upstream: the
 * generated resources are typed against a `string`-leafed shape, so tsc reddens on them.)
 * @param {CatalogSource[]} sources
 * @returns {string[]}
 */
export function checkBlankValues(sources) {
  const errors = [];
  for (const source of sources) {
    for (const { key, value } of flattenSource(source)) {
      if (value.trim() === '') {
        errors.push(`${source.id}: key '${key}' (${source.locale}) has a blank value`);
      }
    }
  }
  return errors;
}

/**
 * Gate: ICU restricted subset (07-i18n §3.2, §7.3). Only interpolation, plural and select are
 * legal; ICU argument formatting is never allowed because it depends on the engine's ICU data,
 * and `id` has one CLDR plural category so a plural block there is always a mistake.
 * @param {CatalogSource[]} sources
 * @returns {string[]}
 */
export function checkIcuSubset(sources) {
  const errors = [];
  for (const source of sources) {
    for (const { key, value } of flattenSource(source)) {
      const where = `${source.id}: '${key}'`;

      // ICU treats ASCII ' as an escape character — it silently swallows following text.
      if (value.includes("'")) {
        errors.push(
          `${where} uses the ASCII apostrophe "'" (an ICU escape char); use the typographic '’' (§3.2)`,
        );
        continue;
      }

      let ast;
      try {
        ast = parse(value);
      } catch (error) {
        errors.push(`${where} is not parseable ICU MessageFormat: ${error.message}`);
        continue;
      }

      /** @param {any[]} nodes */
      const walk = (nodes) => {
        for (const node of nodes) {
          switch (node.type) {
            case TYPE.number:
            case TYPE.date:
            case TYPE.time:
              errors.push(
                `${where} uses ICU argument formatting ({${node.value}, ...}); dates/numbers/money are pre-formatted by the @bolusi/i18n formatters and passed in as strings (§3.2, §5)`,
              );
              break;
            case TYPE.tag:
              errors.push(
                `${where} contains markup (<${node.value}>); catalog values carry no markup (§3.2)`,
              );
              break;
            case TYPE.plural:
              if (source.locale === SOURCE_LOCALE) {
                errors.push(
                  `${where} uses a plural block in '${SOURCE_LOCALE}', which has one CLDR plural category — use plain {${node.value}} (§3.2)`,
                );
              }
              for (const option of Object.values(node.options ?? {})) walk(option.value);
              break;
            case TYPE.select:
              for (const option of Object.values(node.options ?? {})) walk(option.value);
              break;
            default:
              break;
          }
        }
      };
      walk(ast);
    }
  }
  return errors;
}

/**
 * Gate: error-code coverage — every DomainError code (04-module-contract §5.3) and every
 * rejection code (05-operation-log §8) has its derived catalog row (07-i18n §4.2, §4.3, §7.3).
 * @param {CatalogSource[]} sources
 * @param {{ errorCodes?: string[], rejectionCodes?: string[] }} [registry]
 * @returns {string[]}
 */
export function checkErrorCodeCoverage(sources, registry = {}) {
  const errorCodes = registry.errorCodes ?? ALL_ERROR_CODES;
  const rejectionCodes = registry.rejectionCodes ?? REJECTION_CODES;

  const present = new Set();
  for (const source of sources) {
    if (source.locale !== SOURCE_LOCALE) continue;
    for (const { key } of flattenSource(source)) present.add(key);
  }

  const errors = [];
  for (const code of errorCodes) {
    const key = `core.errors.${code}`;
    if (!present.has(key)) {
      errors.push(
        `DomainError code '${code}' has no '${key}' row (04-module-contract §5.3 + 07-i18n §4.2)`,
      );
    }
  }
  for (const code of rejectionCodes) {
    const key = `core.rejection.${code}`;
    if (!present.has(key)) {
      errors.push(
        `rejection code '${code}' has no '${key}' row (05-operation-log §8 + 07-i18n §4.3)`,
      );
    }
  }
  return errors;
}

/**
 * Gate: extraction — every `t()` key in code exists in the `id` catalog.
 * @param {string[]} usedKeys
 * @param {CatalogSource[]} sources
 * @returns {string[]}
 */
export function checkExtraction(usedKeys, sources) {
  const present = new Set(labelsOf(sources));
  return usedKeys
    .filter((key) => !present.has(key))
    .map((key) => `t('${key}') is used in code but absent from the '${SOURCE_LOCALE}' catalog`);
}

/** Labels named by a code, not by a screen: each has a test of its own that no code lacks one. */
const LABEL_BY_CODE = /\.(opType|refusal)\.|^core\.(errors|rejection)\.|^(permission|role)\./;

/**
 * Gate: unused labels. A label no source names, whole (`'pay.board.empty'`) by the fixed start
 * of a template (`` `pay.month.${m}` ``) or by its place in a catalog object, is one no screen
 * can show.
 * @param {string} code every shipping source file, joined
 * @param {CatalogSource[]} sources
 * @returns {string[]}
 */
export function checkUnusedLabels(code, sources) {
  const named = new Set(Array.from(code.matchAll(/['"`]([a-zA-Z][\w.]*)['"`]/g), (m) => m[1]));
  const starts = new Set(
    Array.from(code.matchAll(/`([a-zA-Z]\w*\.\w+(?:\.\w*)*)\$\{/g), (m) => m[1]),
  );
  for (const [, start] of code.matchAll(/'([a-zA-Z]\w*\.\w+\.)'\s*\+/g)) starts.add(start);
  // The server reads a catalog as an object: `MONEY_ID_CATALOG.profitLine[line]`.
  for (const [, namespace, path] of code.matchAll(/\b([A-Z]+)_ID_CATALOG\.(\w+(?:\.\w+)*)/g)) {
    const label = `${namespace.toLowerCase()}.${path}`;
    named.add(label);
    starts.add(`${label}.`);
  }
  return labelsOf(sources)
    .filter(
      (key) =>
        !LABEL_BY_CODE.test(key) &&
        !named.has(key) &&
        ![...starts].some((start) => key.startsWith(start)),
    )
    .map((key) => `no source names '${key}'; delete it from every locale`);
}

/** A call that names a whole label and fills it from an object written in place. */
const FILLED_CALL_RE = /\bt[a-z]*\(\s*'([a-zA-Z]\w*(?:\.\w+)+)',\s*\{/g;

/** The names an object literal starting at `from` gives a value, or null when it spreads another. */
function namesGiven(code, from) {
  const names = new Set();
  let depth = 0;
  let quote = '';
  let word = '';
  // Reading a name, until its value starts.
  let naming = true;
  for (let i = from; i < code.length; i += 1) {
    const at = code[i];
    if (quote !== '') {
      if (at === '\\') i += 1;
      else if (at === quote) quote = '';
      continue;
    }
    if (at === '/' && code[i + 1] === '/') {
      i = code.indexOf('\n', i);
      continue;
    }
    if (at === "'" || at === '"' || at === '`') quote = at;
    else if (at === '{' || at === '(' || at === '[') depth += 1;
    else if (at === '}' || at === ')' || at === ']') {
      depth -= 1;
      if (depth === 0) {
        if (naming && word !== '') names.add(word);
        return names;
      }
    } else if (depth !== 1) continue;
    else if (at === ',') {
      if (naming && word !== '') names.add(word);
      naming = true;
      word = '';
    } else if (naming && at === ':') {
      names.add(word);
      naming = false;
    } else if (naming && at === '.') return null;
    else if (naming && /\w/.test(at)) word += at;
  }
  return null;
}

/**
 * Gate: filled labels. A call gives a label exactly the values its text has places for: one more is
 * a fact the person was meant to read and does not, one fewer shows its `{name}` on the screen.
 * @param {string} code every shipping source file, joined
 * @param {CatalogSource[]} sources
 * @returns {string[]}
 */
export function checkFilledLabels(code, sources) {
  const texts = new Map(
    sources
      .filter((source) => source.locale === SOURCE_LOCALE)
      .flatMap((source) => flattenSource(source).map((entry) => [entry.key, entry.value])),
  );
  const errors = new Set();
  for (const match of code.matchAll(FILLED_CALL_RE)) {
    const text = texts.get(match[1]);
    if (typeof text !== 'string') continue;
    const given = namesGiven(code, match.index + match[0].length - 1);
    if (given === null) continue;
    const places = new Set(Array.from(text.matchAll(/\{(\w+)/g), (place) => place[1]));
    for (const name of given)
      if (!places.has(name)) errors.add(`'${match[1]}' is given '${name}', which it never says`);
    for (const name of places)
      if (!given.has(name)) errors.add(`'${match[1]}' says {${name}}, which a call leaves out`);
  }
  return [...errors];
}

/** Every key the source locale ships. */
function labelsOf(sources) {
  return sources
    .filter((source) => source.locale === SOURCE_LOCALE)
    .flatMap((source) => flattenSource(source).map((entry) => entry.key));
}

/**
 * Words the design guide's glossary and copy rules (docs/design-guide.md §8) say never to show,
 * with the word to use instead. Matched as whole words in the `id` catalogs only. Each entry is
 * something a reviewer had to catch by eye on a screenshot; this makes it a build failure instead.
 */
export const GLOSSARY_BANS = [
  { word: /\b(online|offline)\b/i, use: 'tanpa internet / terhubung internet' },
  { word: /\b(kalau|bila)\b/i, use: 'jika' },
  { word: /\bstock\b/i, use: 'stok (stok opname)' },
  { word: /\bpengguna\b/i, use: 'karyawan (or pelanggan / pemilik)' },
  { word: /\bstaf\b/i, use: 'karyawan' },
  { word: /\b(user|login|device)\b/i, use: 'karyawan / masuk / perangkat' },
  { word: /\bPO\b/, use: 'pesanan' },
  { word: /\btersinkron\b/i, use: 'disinkronkan' },
  { word: /\b(upload|unggah)\b/i, use: 'dikirim / mengirim' },
  { word: /\bponsel\b/i, use: 'HP' },
  { word: /\bpemasok\b/i, use: 'supplier' },
  { word: /\bsuku cadang\b/i, use: 'sparepart' },
  { word: /\buang muka\b/i, use: 'DP' },
  { word: /\b(refund|tiket|isian)\b/i, use: 'pengembalian dana / servisan / kolom' },
  { word: /\b(pakai|mau|biar|aja|nggak|gak)\b/i, use: 'gunakan / ingin / agar / saja / tidak' },
  { word: /\b(dipakai|memakai)\b/i, use: 'digunakan / menggunakan' },
  { word: /\bdapat\b/i, use: 'bisa' },
  { word: /\bmemiliki\b/i, use: 'punya' },
  { word: /\b(terlebih dahulu|dahulu)\b/i, use: 'dulu (lebih dulu on printed slips)' },
  { word: /\bmelalui\b/i, use: 'lewat' },
  { word: /\bbuang\b/i, use: '"Keluar tanpa menyimpan?" / Keluar, or Hapus' },
  { word: /lagi sebentar lagi/i, use: 'coba lagi nanti' },
  // "Batal" beside "Batalkan …" (which takes a record back) reads alike. Leaving a task or a
  // question says "Kembali" (core.action.back), closing a view "Tutup" (design guide §2).
  { word: /^Batal$/, use: 'Kembali (leave a task or question) or Tutup (close a view)' },
];

/**
 * Gate: glossary. An `id` value that uses a banned word fails, naming the key and the word to use.
 * ICU placeholders (`{device}`) are stripped first, so a variable name is never read as copy.
 * @param {CatalogSource[]} sources
 * @returns {string[]}
 */
export function checkGlossary(sources) {
  const errors = [];
  for (const source of sources) {
    if (source.locale !== 'id') continue;
    for (const { key, value } of flattenSource(source)) {
      const text = value.replace(/\{[^{}]*\}/g, ' ');
      for (const ban of GLOSSARY_BANS) {
        const hit = text.match(ban.word);
        if (hit) errors.push(`${source.id}: key '${key}' says "${hit[0]}"; use ${ban.use}`);
      }
    }
  }
  return errors;
}
