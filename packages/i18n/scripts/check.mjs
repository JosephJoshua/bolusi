// `pnpm i18n:check` — the 07-i18n §7.3 gate runner. All filesystem I/O lives here; the gates
// themselves are pure functions in gates.mjs so each is proven by a failing fixture in test/.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import {
  checkBlankValues,
  checkCollision,
  checkModuleCatalogCoverage,
  checkErrorCodeCoverage,
  checkExtraction,
  checkFilledLabels,
  checkGlossary,
  checkIcuSubset,
  checkKeyGrammar,
  flattenSource,
  checkParity,
  checkUnusedLabels,
} from './gates.mjs';
import { RESOURCES_PATH, renderResources } from './gen.mjs';
import { SCREENS_PATH, renderScreens } from './screens.mjs';
import { REPO_ROOT, loadModuleCatalogs, loadReservedCatalogs } from './catalog.mjs';

/** Directories scanned for `t()` call sites by the extraction gate. */
const SOURCE_ROOTS = ['apps', 'packages/modules', 'packages/ui'];
const SOURCE_EXTENSIONS = ['.ts', '.tsx'];
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.expo',
  'coverage',
  'android',
  'ios',
  // Test roots. See SKIP_TEST_FILE_RE — same reason, directory-shaped.
  'test',
  '__tests__',
]);
/**
 * Test files are NOT extraction call sites (07-i18n §7.3 gates SHIPPING `t()` calls).
 *
 * This is not a loophole: a test file is never bundled, so a key it references is never rendered to
 * a user. It is a REQUIREMENT — §6's missing-key degradation path can only be tested by calling
 * `t()` with a key that is in no catalog (`apps/mobile/src/i18n.test.ts` does exactly that, and it
 * is the only proof the diagnostics sink is live). Without this exclusion the gate demands the
 * absent key be present, which is a contradiction, and the only ways out are deleting the test or
 * seeding a fake key into a shipping catalog — both worse than the rule this encodes.
 *
 * The production denominator is unchanged: every non-test `.ts`/`.tsx` under SOURCE_ROOTS is still
 * read, and a shipping `t()` call with no catalog entry still fails the gate (falsified).
 */
const SKIP_TEST_FILE_RE = /\.test\.tsx?$/;
/**
 * A whole-key `t('a.b.c')` call site.
 *
 * The `(?!\s*\+)` tail excludes the derived-key calls the spec *mandates* —
 * `t('core.errors.' + code)` / `t('core.rejection.' + code)` (07-i18n §3.1, §4.2, §4.3). Without
 * it the literal is captured as the key `core.errors.`, which is a prefix, not a key, and the
 * extraction gate reports it missing from the catalog forever. Those keys are not unchecked:
 * the error-code coverage gate below enumerates them from the code registry, which is the whole
 * point of deriving them.
 */
const T_CALL_RE = /\bt\(\s*'([a-zA-Z][\w.]*)'(?!\s*\+)/g;

/**
 * Module-scoped lookups (07-i18n §3.3): `tn('notes.editor.titleField')`.
 *
 * A SEPARATE pattern because {@link T_CALL_RE} cannot match these — it requires `t(`, and `tn(` has
 * an `n` in the way — so before task 195 no gate here saw a `tn()` call at all. The namespaces these
 * keys carry are the denominator for the module-catalog coverage floor: a module that calls `tn()`
 * has, by that call, declared a namespace it owes a catalog for.
 */
const TN_CALL_RE = /\btn\(\s*'([a-zA-Z][\w.]*)'(?!\s*\+)/g;

/**
 * @param {string} dir
 * @param {string[]} out
 */
function collectSourceFiles(dir, out) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) collectSourceFiles(path, out);
    else if (SOURCE_EXTENSIONS.some((ext) => entry.endsWith(ext)) && !SKIP_TEST_FILE_RE.test(entry))
      out.push(path);
  }
  return out;
}

/**
 * Floors for the extraction gate's own DENOMINATOR (CLAUDE.md §2.11 / testing-guide T-14).
 *
 * A file-collection bug — a bad SKIP rule, a renamed root, a regex that matches everything — makes
 * this gate scan nothing and report PASS, which is worse than no gate: it converts an unknown risk
 * into a false assurance. So the gate asserts how much it actually read. The floors sit well below
 * current reality (see the printed counts) so ordinary churn never trips them; only a collapse does.
 */
const EXTRACTION_FILE_FLOOR = 60;
const EXTRACTION_KEY_FLOOR = 40;

/**
 * The same denominator guard for the `tn()` scan (task 195). If this hits zero the pattern has
 * stopped matching, and "every module that uses tn() has a catalog" would be vacuously true over an
 * empty set — the precise shape of INC-T11 #6, where a gate was green BECAUSE what it should have
 * caught was invisible to it. One module ships tn() keys today; the floor only catches a collapse.
 */
const TN_KEY_FLOOR = 1;

/**
 * @returns {{ keys: string[], tnKeys: string[], fileCount: number }} every key referenced by a
 * `t('...')` call in SHIPPING app/module/ui code, the keys referenced by `tn('...')` calls, and the
 * number of files actually read.
 */
function collectUsedKeys() {
  const keys = new Set();
  const tnKeys = new Set();
  let fileCount = 0;
  for (const root of SOURCE_ROOTS) {
    for (const file of collectSourceFiles(join(REPO_ROOT, root), [])) {
      fileCount += 1;
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(T_CALL_RE)) keys.add(match[1]);
      for (const match of text.matchAll(TN_CALL_RE)) tnKeys.add(match[1]);
    }
  }
  return { keys: [...keys], tnKeys: [...tnKeys], fileCount };
}

/** All shipping code a label can be named in: the packages that read labels, and the server. */
function collectCode() {
  return ['apps', 'packages']
    .flatMap((root) => collectSourceFiles(join(REPO_ROOT, root), []))
    .filter((file) => file !== RESOURCES_PATH && file !== SCREENS_PATH)
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
}

/**
 * Ensure a generated file matches what it is made from.
 * @returns {string[]}
 */
async function checkGenerated(path, render) {
  if (existsSync(path) && readFileSync(path, 'utf8') === (await render())) return [];
  return [
    `${relative(REPO_ROOT, path)} is missing or stale; run \`pnpm --filter @bolusi/i18n i18n:gen\``,
  ];
}

async function main() {
  const sources = [...loadReservedCatalogs(), ...loadModuleCatalogs()];
  const used = collectUsedKeys();
  // The denominator is derived from the CODE, not from the catalog dirs: a module that ships tn()
  // keys with no catalog leaves no directory behind to count, so only the calls reveal it (T-14).
  const tnNamespaces = [...new Set(used.tnKeys.map((key) => key.split('.')[0]))].sort();
  const extraction = checkExtraction(used.keys, sources);
  // The gate's own coverage assertion — see EXTRACTION_FILE_FLOOR. Reported as an extraction error
  // so a collapsed denominator turns this gate RED rather than silently green.
  if (used.fileCount < EXTRACTION_FILE_FLOOR) {
    extraction.push(
      `the extraction gate read only ${used.fileCount} shipping source file(s) (floor ${EXTRACTION_FILE_FLOOR}) — the scan collapsed; check SOURCE_ROOTS / SKIP_DIRS / SKIP_TEST_FILE_RE`,
    );
  }
  if (used.keys.length < EXTRACTION_KEY_FLOOR) {
    extraction.push(
      `the extraction gate found only ${used.keys.length} t() key(s) (floor ${EXTRACTION_KEY_FLOOR}) — T_CALL_RE is matching nothing; the gate would pass vacuously`,
    );
  }
  const code = collectCode();
  /** @type {{ name: string, errors: string[] }[]} */
  const results = [
    { name: 'key grammar (catalogs)', errors: checkKeyGrammar(sources) },
    { name: 'collision', errors: checkCollision(sources) },
    {
      name: 'module catalog coverage',
      errors: checkModuleCatalogCoverage(tnNamespaces, used.tnKeys.length, TN_KEY_FLOOR, sources),
    },
    { name: 'parity (id ↔ en)', errors: checkParity(sources) },
    { name: 'blank value', errors: checkBlankValues(sources) },
    { name: 'glossary (design guide §8)', errors: checkGlossary(sources) },
    { name: 'ICU restricted subset', errors: checkIcuSubset(sources) },
    { name: 'error-code coverage', errors: checkErrorCodeCoverage(sources) },
    { name: 'extraction', errors: extraction },
    { name: 'unused labels', errors: checkUnusedLabels(code, sources) },
    { name: 'filled labels', errors: checkFilledLabels(code, sources) },
    { name: 'bundled resources', errors: await checkGenerated(RESOURCES_PATH, renderResources) },
    { name: 'screen labels', errors: await checkGenerated(SCREENS_PATH, renderScreens) },
  ];

  let failed = 0;
  for (const { name, errors } of results) {
    if (errors.length === 0) {
      console.log(`i18n:check: PASS  ${name}`);
      continue;
    }
    failed += 1;
    console.error(`i18n:check: FAIL  ${name}`);
    for (const error of errors) console.error(`  - ${error}`);
  }

  // State the denominator, don't just assert it (testing-guide T-14): a reader of this log can
  // see how many keys the grammar gate actually read, rather than trusting a bare PASS.
  console.log(
    `i18n:check: grammar-linted ` +
      `${new Set(sources.flatMap((s) => flattenSource(s).map((e) => e.key))).size} catalog key(s) ` +
      `from ${sources.length} catalog file(s)`,
  );
  console.log(
    `i18n:check: extracted ${used.keys.length} t() key(s) from ${used.fileCount} shipping source ` +
      `file(s) under ${SOURCE_ROOTS.join(', ')} — test files excluded ` +
      `(floors: ${EXTRACTION_FILE_FLOOR} file(s), ${EXTRACTION_KEY_FLOOR} key(s))`,
  );
  console.log(
    `i18n:check: module catalog coverage — ${used.tnKeys.length} tn() key(s) across ` +
      `${tnNamespaces.length} namespace(s) (${tnNamespaces.join(', ') || 'none'}); ` +
      `each must have a catalog (floor: ${TN_KEY_FLOOR} tn() key(s))`,
  );

  if (failed > 0) {
    console.error(`i18n:check: ${failed} gate(s) failed (07-i18n §7.3)`);
    process.exit(1);
  }
  console.log(`i18n:check: all ${results.length} gates passed`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  await main();
}
