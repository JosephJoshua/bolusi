# Android QA helpers (QA VPS emulator)

QA-only scripts used to drive the Bolusi Android app on the shared QA machine. They live in
`scripts/qa/` and are never part of the app or CI. Copy this folder to `~/qa-helpers` on the QA machine; the scripts expect the QA checkout at
`~/bolusi-qa` (override with `QA_REPO`), Node 22 via nvm, and the Android SDK at `~/Android/Sdk`.
One emulator at a time: `qa-mobile.mjs` takes `~/.bolusi-qa.lock` on `up`; `down.sh` releases it.

Lane defaults (in-memory lane server, http://127.0.0.1:3000): owner login `gudang-selatan`,
one-time password `harness-otp-password-201b`, owner PIN `314159`.

## Typical run

```bash
bash ~/qa-helpers/fetch-branch.sh claude/project-thread-xxxx qa999
nohup bash ~/qa-helpers/build-and-start.sh pr999 qa999 >/dev/null 2>&1 &   # poll ~/build-pr999.done for "UP done"
bash ~/qa-helpers/display.sh phone360
bash ~/qa-helpers/enrol-owner.sh
bash ~/qa-helpers/seed-serve.sh                      # one seeding device for the run: seed.sh steps go to it
bash ~/qa-helpers/approval-pin.sh                    # once per fresh lane, before any owner decision
bash ~/qa-helpers/add-staff.sh "Yosep Rumbiak" technician 246813
bash ~/qa-helpers/add-staff.sh "Maria Kambu" cashier 135790
bash ~/qa-helpers/make-ready-servisan.sh "Oktovianus Wanimbo Tabuni Kogoya Suebu" 1250000
bash ~/qa-helpers/make-received-po.sh "LCD Samsung A15" "Toko Sinar" 3
bash ~/qa-helpers/seed.sh bill QA_SUPPLIER="Toko Sinar" QA_REF="INV/2026/11/0042" QA_DUE=11
bash ~/qa-helpers/capture.sh batch9-pr999 01-board "repair.board"
bash ~/qa-helpers/seed-q.sh main stop
bash ~/qa-helpers/down.sh
```

## Build and lane

| Script                                      | What it does                                                                                                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `env.sh`                                    | Source it: Node 22 + platform-tools on PATH, `cd` into the QA checkout, sets `$H`, `$APP`.                                                                               |
| `fetch-branch.sh <branch> <local>`          | Fetch a GitHub branch straight into the checkout (the machine reaches GitHub over https).                                                                                |
| `build-and-start.sh <tag> <ref>`            | Detached checkout, `pnpm install`, clean prebuild, uninstall the app, `qa-mobile.mjs up android` (lane + proxy + release APK). Writes `~/build-<tag>.done`. ~4 min warm. |
| `down.sh`                                   | Reset display/font/rotation, `qa-mobile.mjs down`, report whether the lock is released.                                                                                  |
| `killgradle.sh`                             | Kill leaked Gradle/Kotlin daemons by /proc scan (a stuck daemon can hang a build for an hour).                                                                           |
| `build-and-start.sh` with `QA_TWO_STORES=1` | The lane provisions a second store, "Toko Abepura", for transfer checks (source and built `dist` are edited for the start and restored right after).                     |
| `qa-mobile.mjs`, `qa-proxy.mjs`             | The QA lane/emulator driver and the request-logging proxy (`.qa/requests.log` shows every API status). Copied into `scripts/` by `build-and-start.sh`.                   |

## Seeding (second device)

All seeding goes through `qa-seed.test.ts`: a real offline core in a worker thread, enrolled as the
owner on the running lane, driven over the app's own RPC (`<module>.run`). `seed.sh` copies it into
`apps/desktop/test/`, runs it with vitest and deletes it again. Each one-off run registers one more
device ("QA Seeder"), which also gives the Perangkat page something to block. While `seed-serve.sh`
is serving (queue `main`, or the one `QA_SEED_QUEUE` names), `seed.sh` and every `make-*.sh` helper run
their step on that device instead: no new enrolment per step, and it already holds the parts and
suppliers, so names are reused rather than added twice. The seeder enrols at "Toko
Utama" unless `QA_STORE` names another store.

The lane allows 20 enrolments a day per account and 30 logins an hour, so for more than a few steps
keep one seeding device per store running and queue steps on it:

```bash
bash ~/qa-helpers/seed-serve.sh                                    # queue "main": one enrolment for the whole run
bash ~/qa-helpers/make-received-po.sh "LCD Samsung A15" "Toko Sinar" 3   # runs on "main"
bash ~/qa-helpers/seed-serve.sh utama                              # or name a queue
bash ~/qa-helpers/seed-serve.sh abepura QA_STORE="Toko Abepura"
bash ~/qa-helpers/seed-q.sh utama po QA_PART="LCD Samsung A54" QA_QTY=3 QA_UNIT_COST=350000
bash ~/qa-helpers/seed-q.sh abepura xfer-send QA_TO="Toko Utama" QA_PART="LCD Oppo A16" QA_QTY=2
bash ~/qa-helpers/seed-q.sh utama stop
```

| Script                                              | Business step                                                                                                                                                                                                                                                                     |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enrol-owner.sh ["HP%sKasir%s1"] [PIN]`             | On the phone UI: register a fresh install as a store device, sign in as Pemilik, skip permissions/paper setup, land on the board. `QA_OWNER_CHIP=Saya` registers the owner's personal phone instead.                                                                              |
| `add-staff.sh "<Name>" <technician\|cashier> <PIN>` | Owner adds a person with that role and sets their first PIN.                                                                                                                                                                                                                      |
| `make-ready-servisan.sh "<A>[,<B>…]" [amount]`      | Open a servisan per name (6 photos, one Jasa line), claim, start, mark repaired: "Siap diambil".                                                                                                                                                                                  |
| `make-open-servisan.sh "<A>[,…]" [amount]`          | Open servisans with no technician ("Baru masuk").                                                                                                                                                                                                                                 |
| `cancel-servisan.sh "<customer or number>"`         | Owner cancels it. Edit that servisan on the phone while offline first to force a "Ditolak server" refusal in Status data.                                                                                                                                                         |
| `make-received-po.sh "<part>" "<supplier>" [qty]`   | Add the part and supplier, place an order and receive it in full.                                                                                                                                                                                                                 |
| `seed.sh <step> [KEY=VAL …]`                        | One step: on the serving device when one is up (see above), else on a one-off device.                                                                                                                                                                                             |
| `seed-serve.sh [queue] [KEY=VAL …]`                 | Start a long-lived seeding device (queue `main` by default, serve mode, log `~/qa-seed-<queue>.log`) and wait until it is signed in.                                                                                                                                              |
| `seed-q.sh <queue> <step> [KEY=VAL …]`              | Run one step on it and wait: `staff`, `open`, `started` ("Dikerjakan"), `ready`, `cancel`, `po` (`QA_UNIT_COST`, `QA_RECEIVE=0` for placed only), `xfer-send` (`QA_TO`, `QA_PART`, `QA_QTY`), `xfer-recv` (`QA_XFER`, `QA_QTY`), `block`, `bill` (below), `noop`. `stop` ends it. |
| `seed.sh bill QA_SUPPLIER= QA_PART= QA_REF= …`      | A supplier bill (nota) without an order, unpaid: `QA_REF` the supplier's nota number, `QA_QTY`, `QA_PRICE`, `QA_BILLED`/`QA_DUE` days from today (no `QA_DUE` = no tempo; a past `QA_DUE` = overdue). Shows under Barang > Belanja > Tagihan.                                     |
| `register-second-device.sh ["<name>"] [PIN]`        | Enrol another device and sign the owner in; fails on a wrong PIN (proves a changed PIN on a fresh enrolment).                                                                                                                                                                     |
| `block-device.sh "<device name>" [owner PIN]`       | Owner blocks a device by name (e.g. the emulator "HP Kasir 1"): it erases itself and shows the blocked register screen.                                                                                                                                                           |

## Phone UI steps

| Script                                                | What it does                                                                                                                                                              |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `display.sh phone360\|phone360-big\|tablet\|reset`    | 360 dp at font 1.0 / 1.3 (density 480 on the 1080x2400 emulator), landscape tablet 2560x1600 @320, or reset.                                                              |
| `sign-in.sh "<name>" <PIN>`                           | Cold start, pick the person, enter the PIN.                                                                                                                               |
| `open-servisan.sh <number\|customer>`                 | Back to the board, search, open the servisan.                                                                                                                             |
| `handover-cash.sh <number>`                           | Full cash handover of a "Selesai" servisan: checks, photo, signature, Serahkan HP.                                                                                        |
| `take-photo.sh "<slot regex>"`                        | Tap a photo slot and shoot with the in-app camera (grant CAMERA first).                                                                                                   |
| `airplane.sh on\|off`                                 | Take the emulator offline / back online.                                                                                                                                  |
| `capture.sh <run> <name> ["<regex>"]`                 | The one capture to use: `<run>/<name>.png`, a half-size `<run>/preview/<name>.jpg` and `<run>/dumps/<name>.txt` (dump with px bounds and testIDs, filtered by the regex). |
| `approval-pin.sh [PIN]`                               | Set the owner's approval PIN once on a fresh lane (Pengaturan > PIN persetujuan, account password, PIN twice; default 482915).                                            |
| `t.sh <testID> [n] [wait]`                            | Tap an element by its testID (uiautomator resource-id); a part of the ID is enough.                                                                                       |
| `keys.sh <pad testID> <digits>`                       | Tap a PIN pad by key testIDs, e.g. `keys.sh approval-ask-pad 482915` for the approval prompt.                                                                             |
| `ui2.py dump\|tapid\|bounds`                          | uiautomator dump with px bounds and testIDs (`dump "<regex>"`), tap or print bounds by testID.                                                                            |
| `shot.sh <run> <name>`                                | Screenshot into `qa-artifacts/vps-android/<run>/<name>.png` and print a compact UI dump.                                                                                  |
| `tapd.sh "<regex>" [wait]`                            | Fresh dump, tap the first element matching the regex (3 tries).                                                                                                           |
| `seek.sh "<regex>" [tap]`                             | Scroll until the element sits clear of the header and the fixed footer (`SEEK_MAX`, default y 1960), print it, and tap it when asked.                                     |
| `fill.sh "<field regex>" "<text with %s for spaces>"` | Focus a field, replace its text, hide the keyboard (keyevent 111, never Back: Back closes forms).                                                                         |
| `pin.sh <digits>`                                     | Wait for the PIN pad and tap the digits.                                                                                                                                  |
| `qa-ui.py dump\|tap <text> [n]`                       | uiautomator dump as `x,y Class cl= en= \| 'text' 'desc'` lines.                                                                                                           |

## QRIS against a fake Xendit

The lane server has no QRIS config. These patch the lane (built `dist` files and the serve script) to
use a local fake of the four Xendit QR calls on port 3999. Use a made-up `xnd_development_qafake…` key
when connecting QRIS in the app. Always turn it off afterwards: `git checkout` only restores the
`.mjs`; `fake-xendit-off.sh` reverts the `dist` edits too.

| Script               | What it does                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------- |
| `qa-fake-xendit.mjs` | The fake Xendit (accepts only `xnd_development_*` keys).                                                |
| `fake-xendit-on.sh`  | Patch the lane for QRIS, then restart lane + fake.                                                      |
| `fake-xendit-off.sh` | Revert the patches and stop the restarted lane and fake (then `down.sh`/`build-and-start.sh` as usual). |

## Gotchas

- uiautomator dumps often return the previous screen; take a screenshot first, or dump twice.
- Rows near the bottom sit under the fixed footer: a tap there hits the primary button. Swipe 1500→700 to bring them up.
- Back on the Servisan board exits the app; Back on a form with edits asks "Keluar tanpa menyimpan?".
- After 15 idle minutes the app locks to "Siapa yang pakai?".
- Full-screen sheets such as the approval-PIN prompt are often missing from uiautomator dumps: work from screenshots there.
- A lane server restarted by `fake-xendit-on.sh` is not stopped by `qa-mobile.mjs down`; `fake-xendit-off.sh` stops it.
