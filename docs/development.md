# Development

## Install

Use Node 22 (`.nvmrc`) and the pnpm version pinned in `package.json`. Real PostgreSQL
integration tests require Docker. Mobile requires an Expo development build because
its SQLite and crypto adapters are native modules; Expo Go cannot run this app.

```sh
nvm use
corepack enable
pnpm install --frozen-lockfile
```

On the existing Linux host, select Node 22 if the default is 24. If pnpm points at
an inaccessible store, pass `--store-dir /home/joseph/.local/share/pnpm/store` on
this host only. Keep machine-specific paths out of shared config.

On restricted networks, installation with `--ignore-scripts` can help, but native
dependencies still need valid build artifacts before SQLite tests can run.
The pre-commit hook formats staged files and scans the staged diff with gitleaks;
install gitleaks before committing. CI also scans committed history.

### Claude Code cloud containers

A new container has the code, Node 22 and Docker's binaries, and nothing installed:

```sh
pnpm install --frozen-lockfile          # also turns on the git hooks
pnpm exec tsc -b                        # about 3 minutes from clean
sudo setsid nohup dockerd >/tmp/dockerd.log 2>&1 </dev/null &   # real PostgreSQL tests
export TESTCONTAINERS_HUB_IMAGE_NAME_PREFIX=mirror.gcr.io       # Docker Hub refuses anonymous pulls
export PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium       # browser lanes
```

The first commit installs a pinned, checksum-verified gitleaks by itself
(`scripts/install-gitleaks.sh`). Exports do not carry over between an agent's commands,
so set them in the command that needs them. If dockerd died, remove
`/var/run/docker.pid` before starting it again. There is no KVM, so no emulator.

## Run

Build the shared packages before starting either app; package exports resolve to
`dist/` in a fresh clone. Run `pnpm dev:tsc` in a separate terminal while editing
shared packages to keep those outputs current.

```sh
pnpm exec tsc -b
pnpm db:up
pnpm db:migrate
pnpm db:url
pnpm dev:mobile
```

The DB uses a per-worktree Docker port. Use `pnpm db:url`, not an assumed port 5432.
That URL is the owner (a superuser) for migrations and CLIs. The server refuses to start
as a superuser or BYPASSRLS role, because those skip row-level security; `pnpm db:app-url`
sets a local password on `bolusi_app` (after `db:migrate`) and prints its URL.
In another terminal, start the server with it and your configuration:

```sh
DATABASE_URL="$(pnpm -s db:app-url)" pnpm dev:server
```

Set `EXPO_ACCESS_TOKEN`, `MEDIA_STORAGE_DIR` (a private directory for photos) and
`SYSTEM_KEY_DIR` (a private directory holding the `system-device-<tenantId>.key` that
`provision-tenant` writes for each business; the server refuses to start while one is
missing) in your local environment first. See
`apps/server/.env.example`, `src/config.ts` and `src/main.ts` for boot requirements.
Use `pnpm --filter @bolusi/server provision-tenant --help` for enrollment setup.
Do not paste provisioning secrets into chats or commit them.

The phone catalog (model names and photos for intake) is crawled from GSMArena by
a slow, resumable CLI that writes as the table owner, so give it the owner role's
URL, not the app role's. It honours robots.txt (including Crawl-delay), waits 1 s
(with jitter) between requests, and on 429/503 waits, doubles the gap for the rest
of the run and stops if refused repeatedly. A first full crawl is about 28k
requests (listings, photos, spec pages), so most of a day; try a short run first:

```sh
DATABASE_URL=<owner url> pnpm --filter @bolusi/server crawl-phone-catalog --max-requests 20
```

`--brands "Samsung,Apple"`, `--phases list,photos,details` and `--delay-seconds`
narrow a run. Devices download the catalog after sync and photos when shown.
GSMArena refuses cloud and datacenter addresses (429s, a Cloudflare check), so
run it from a home or office connection; the crawler never tries to get past a check.

The full catalog (about 15k models, assembled off-repo in October 2026) is committed
without photos as `apps/server/seed/phone-catalog.ndjson.gz`; its sources and licences
are in that folder's README. `pnpm db:seed-catalog` loads it into the dev database.
The photos are copyrighted, so they are kept privately as a catalog file of their own.
Load that, or any catalog file, with the owner role's URL:

```sh
DATABASE_URL=<owner url> pnpm --filter @bolusi/server load-phone-catalog <file.ndjson.gz>
```

A load merges through the crawler's writer, so it is safe on a catalog devices
already synced: new or changed rows get new revisions, and loading the same file
again changes nothing.

To click through the screens in a browser without a server or device, run
`pnpm dev:web`; hosted previews of main and each PR are in [Previews](previews.md).
How to check screens (browser lanes, the layout check, Android) is in [QA](qa.md).

Mobile's `EXPO_PUBLIC_API_URL` must reach the server (typically
`http://10.0.2.2:3000` on Android emulator; a phone needs a reachable LAN address).

### Web app

`apps/web` is the web app the server serves. Set `WEB_DIR` to its build
(`apps/web/dist`) and the server serves it next to the API.

- The customer's repair status page is at `/c/<code>`, with a page to type the code
  at `/` (React DOM on `packages/ui-web`).
- The back office is at `/app/`, for owners, Manajer and a bookkeeper away from the
  store. It is the counter PC app's own window code (`apps/desktop/src/renderer`) with
  the PC's core host (`apps/desktop/src/core/host.ts`) running in a worker of the tab
  on a browser `CorePlatform` (`apps/web/src/core`): official SQLite WASM in the
  browser's private storage (OPFS), files in a second SQLite database there, noble
  crypto, secrets sealed in IndexedDB, live updates over server-sent events. One tab
  holds the data at a time. Nothing is copied: a screen or rule changed for the PC
  changes here too.
- On a phone (`apps/web/src/app/on-phone.ts`) the same address opens the phone app's
  screens instead: `apps/mobile/App.tsx` through react-native-web, over the same core
  worker (`apps/web/src/phone`). A phone screen changes there with the phone app. Where
  a browser must say or do something else, the screen reads `useBrowserHost()`
  (`apps/mobile/src/browser/host.ts`), which is null in the phone app. A native package a
  phone screen imports needs a stand-in in `apps/web/src/phone/shims` and
  `apps/web/phone-screens.ts`, or the web build fails. To see it on a PC, make the
  window narrower than 720 px and reload.

```sh
pnpm --filter @bolusi/web dev     # status page at localhost:5184, API calls proxied to BOLUSI_API_URL (default :3000)
pnpm --filter @bolusi/web app     # back office: build, then serve at localhost:4173/app/ (no dev server: the core's worker needs a build)
pnpm --filter @bolusi/web build   # both into dist
pnpm --filter @bolusi/web e2e     # back office in Chromium against the lane server (build first)
```

### Counter PC app

The Windows counter app (`apps/desktop`) is Electron with its own React DOM screens
(`packages/ui-web` and `packages/modules/src/repair/desktop`). The phone's offline core
(`packages/device`: SQLite store, op log, sync, media, PIN sessions) runs in an Electron
utility process (`src/core`, bundled to `dist/main/core.js`); the window reaches it over a
MessagePort (`src/renderer/core-client.ts`) and never sees a secret. Secrets are sealed
with Windows DPAPI (`safeStorage`) by the main process. The PC enrols like a phone.

```sh
pnpm exec tsc -b
pnpm harness:serve-lane                # a local server with an owner (prints the login and PIN)
BOLUSI_API_URL=http://127.0.0.1:3000 pnpm --filter @bolusi/desktop start
BOLUSI_DESKTOP_DEMO=1 pnpm --filter @bolusi/desktop start   # seeded demo, no core
pnpm --filter @bolusi/desktop dev     # renderer only (demo), in a browser at localhost:5183
pnpm --filter @bolusi/desktop e2e     # Electron end-to-end tests; needs Xvfb on Linux
```

`BOLUSI_API_URL` is read when the app is built (written to `dist/main/build-config.json`)
and, in a development run, also at start. `BOLUSI_DESKTOP_DATA_DIR` keeps a development
run's data away from a real install. On Linux without a keyring, development runs seal
secrets with Electron's fixed key; an installed app never does. The e2e suite starts its
own server (`e2e/live.spec.ts`) and runs the screen tests over the demo.

`apps/desktop/test/repair-journey.test.ts` (part of `pnpm test`) takes one servisan from intake to
handover across a counter PC, a technician's device and a newly registered one, each running the
real offline core against a real server, with the network cut and requests lost before and after
the server saved them, and a power cut with unsent work. It checks that every device and the
server end with the same servisan, each change once, and balanced books. Run it after changing
sync, repair or money.

Printing: the printer and paper are picked once in the app's Settings and kept in
`device-settings.json` in the app's data folder. Dot-matrix paper (continuous) goes to
the printer as a RAW ESC/P job through the Windows spooler (`src/main/raw-print.ts`,
PowerShell calling winspool); A4/A5 pages print without a dialog. A v4 (XPS) Windows
driver drops RAW jobs without a word, so the script asks the driver and sends those
as `XPS_PASS`. CI's `desktop-windows` job spools a real job to a file-port printer,
prints pages through Windows' PDF driver to check their paper, builds the installer, installs it and runs the e2e suite on it.
The installer turns off Electron's run-as-Node, inspect and `NODE_OPTIONS` switches and only
loads its own checked `app.asar` (`electronFuses` in `electron-builder.yml`); the CI build
keeps inspect on, which Playwright needs.

Photos and signatures: the webcam and the on-screen pad when the PC has them, otherwise
a store phone, through the server (`apps/server/src/handoff`). The PC asks the server for
a pairing and shows the phone page's address (`<BOLUSI_API_URL>/h/<key>`) as a QR; the
phone opens it once in its own browser and stays paired, so every later photo and the
signature appear on it by themselves (signatures on a landscape pad). The first browser to
open the address gets a cookie for that pairing; any other browser with the same address gets
410, so a photo of the QR is useless once the store phone has scanned it. Both need the
internet at that moment. The pairing lives in the server’s memory and ends on "Ganti HP",
a server restart, or 30 minutes without a step.

Intake photos are one step with several shots: the phone is ready for the next angle at once, and
sends what it took one at a time behind it, trying again until the server has each one. What is not
sent yet is kept in that browser's IndexedDB, so a dropped connection or a reloaded page loses
nothing; every send carries its own id, so one tried twice arrives once. The intake form is filled
in meanwhile, and saves once every photo is in.

How every app updates itself, and the phone release paths, are in `app-updates.md`.

Releasing: set the `BOLUSI_API_URL` repository variable to the production server's
`https://` address once (the workflow refuses to build without one, and an installed app
ignores a plain-HTTP address), bump `version` in `apps/desktop/package.json`,
merge, then push a tag `desktop-v<version>`. The `desktop-release` workflow builds the unsigned per-user
installer on Windows and publishes it with `latest.yml` to that GitHub Release.
Installed apps check the latest release a minute after start and every 4 hours (30
minutes after a failed check or download), download in the background and install on
the next close, after 15 minutes with no keyboard or mouse input while no dialog is
open and no print is running, or on "Pasang sekarang" in the title bar. The core closes
its database before the installer starts, and an installer that never takes over
reopens the app. A Windows shutdown skips the install until the next close. Updates only look at the repository's latest release, so keep other
release kinds out of this repository or mark them pre-release. `pnpm --filter
@bolusi/desktop dist` builds the installer locally (on Windows; Linux needs wine).

### Logo

The logo's SVGs live in `assets/brand` (mark, wordmark, full-bleed app icon; light and dark
tones). To show the logo in the PC app, use `BrandMark` from `@bolusi/ui-web`. After changing an SVG, run
`pnpm brand:assets` to redraw the phone icons, splash image and the Windows `icon.ico`
(`CHROMIUM_PATH=/opt/pw-browsers/chromium` in cloud containers), and commit the results.

## Verify

```sh
pnpm typecheck
pnpm lint
pnpm i18n:check
pnpm test
```

Translations live in `packages/i18n/catalogs/`. After editing those JSON files,
run `pnpm --filter @bolusi/i18n i18n:gen` to rebuild the bundled resources.
TypeScript derives valid label keys from that data. `pnpm i18n:check` checks
catalog consistency, message syntax, and whether the bundle is up to date.

`pnpm test` builds shared packages and runs the ordinary Vitest projects, including
behavioral security and default-volume chaos tests. PostgreSQL uses Docker and
testcontainers. Tests named `SEC-*` are ordinary regression tests, not entries in
an administrative security inventory.

While developing, select affected projects/files after building:

```sh
pnpm exec tsc -b
pnpm exec vitest run --project core test/sync/staleness.test.ts
```

For schema changes, migrate a disposable DB and run `pnpm db:codegen:check`.
Client type generation is `pnpm --filter @bolusi/db-client db:codegen`; inspect its diff.
The phone screens also run in a browser over the demo runtime:
`pnpm --filter @bolusi/mobile test:visual` exports the web bundle and taps through each flow
(`apps/mobile/e2e-web/`). Run it after changing phone screens or the flows they show.

Automatic CI runs checks once, the phone screens in a browser, plus a secret scan. Native Android/iOS builds are
manually dispatched in GitHub Actions; use them for native changes and mobile
verification. They do not establish physical-device performance.
The native harness includes the canonicalization vectors on the app's Hermes
runtime; the separate obsolete host-VM runner has been removed. Security
regressions run with the ordinary harness project, without a separate suite config.

Extended chaos is opt-in: `pnpm chaos:extended`. Reproduce a recorded failure with:

```sh
CHAOS_SEEDS=2693262066 CHAOS_SCALE=4 pnpm chaos
```

The money and stock ledgers also have generated tests (fast-check) in
`packages/modules/test`: `ledger-properties` for the pure arithmetic, and
`*-model.test.ts`, which run random counter work through the real commands
against a small reference model, replay the ops in any order, and merge two
offline devices through a simulated server. They run 10 to 15 cases in CI; run
more when changing a ledger rule or applier, and reproduce a failure from the
seed fast-check prints:

```sh
MODEL_RUNS=500 pnpm exec vitest run --project modules test/money-ledger-model.test.ts
```

`*-races.test.ts` try every pair of steps two offline devices can take on one record, from
every situation it can reach, in both orders of arrival and with either clock ahead
(`support/races.ts`). No model is written by hand: the real rules judge and the real appliers
fold. When a servisan or a sale gets a new step, add it to that file's `STEPS`; a record that
several people change offline is worth a file of its own.

`forged-ops.test.ts` alters one thing in a real op, as a changed app could, and expects the rule
to refuse it. A refusal the screens never trigger belongs there: the commands stop the honest case
first, so no other test notices when its rule goes missing.

Test behavior and meaningful negative cases, particularly permissions, integrity,
and data loss. Copy edits and documentation changes do not need new tests. Do not
add tests that parse guides, require task records, or count checklist coverage.
When a runtime is unavailable, report what could not be verified; a mock or skipped
test does not substitute for Docker, native builds, or physical hardware.

## Benchmarks

Two scripts measure sync with a realistic store history: servisan through the real repair
commands, and for `bench:first-sync` also counter sales, Kas days and weekly supplier deliveries
(`scripts/store-history.ts`; `DAYS`, `TICKETS_PER_DAY`, `SALES_PER_DAY`, `CATALOG_ITEMS`). It also
times the counter's commands on the first and the last day, so a read that grows with history
shows. Build first (`pnpm exec tsc -b`).

```sh
pnpm --filter @bolusi/modules bench:first-sync
DATABASE_URL="$(pnpm -s db:url)" pnpm --filter @bolusi/modules bench:sync-load
SCALE=x100 SCENARIOS=burst,outage DATABASE_URL=... pnpm --filter @bolusi/modules bench:sync-load
```

`bench:sync-load` starts the real server on a disposable `bolusi_load` database
and drives simulated stores through a busy hour, a burst, a reconnect storm after
an outage, and new phones doing their first sync. Its header lists the settings.
To see which statements cost the most, run Postgres with pg_stat_statements:

```sh
docker run -d --name bolusi-load-pg --cpuset-cpus 1,2 -p 127.0.0.1:55432:5432 \
  -e POSTGRES_USER=bolusi -e POSTGRES_PASSWORD=bolusi postgres:16 \
  -c shared_preload_libraries=pg_stat_statements -c max_connections=200
DATABASE_URL=postgres://bolusi:bolusi@127.0.0.1:55432/postgres PG_CONTAINER=bolusi-load-pg \
  SERVER_CPUS=0 pnpm --filter @bolusi/modules bench:sync-load
```
