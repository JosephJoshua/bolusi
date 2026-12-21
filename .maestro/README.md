# `.maestro/`: native E2E flows

Maestro flows that drive the **real** React Native app on an Android emulator and an iOS Simulator via
Maestro — native views, not a WebView. This is the true-native counterpart to task 116's
Playwright browser approximation: Playwright can never see RN's native views, so this suite covers
what it structurally cannot.

## What runs where

Maestro runs only the top-level files in `.maestro/`; `subflows/` holds `runFlow` helpers.
`config.yaml` pins the order, because the journeys share one device and build on each other.

| Flow                             | Journey                                                                   |
| -------------------------------- | ------------------------------------------------------------------------- |
| `01-launch-enrollment.yaml`      | fresh install, enrollment wizard against the lane server, switcher        |
| `02-pin-setup.yaml`              | PIN pad, the new-phone setup ("Siapkan HP ini"), the owner's home         |
| `03-shell-navigation.yaml`       | every home tab, Sync Status and back, Settings from the account menu      |
| `04-servisan-intake-pickup.yaml` | intake with photos, start, repaired, handover paid in cash with signature |
| `05-pos-sale.yaml`               | Jual: add a new item from the search, price it, sell it for cash          |
| `06-kas-count.yaml`              | Kas shows both payments (Rp 195.000), the owner counts it, Riwayat        |
| `07-i18n-toggle.yaml`            | Settings: Indonesian to English and back, strings follow                  |
| `subflows/unlock.yaml`           | cold launch, switcher, PIN, home (used by 03-07)                          |
| `subflows/take-photo.yaml`       | the in-app camera: shutter, keep the shot                                 |
| `subflows/ticket-action.yaml`    | a servisan action (env `ACTION`), from the bottom bar or "Lainnya"        |

Only `01` clears state (and, on iOS, the Keychain). `02` onwards relaunch the enrolled device, and the
money from `04` and `05` is what `06` expects in the drawer, so a change to one journey's amounts
changes `06`.

Photos use the real in-app camera: on the Android emulator and the iOS Simulator expo-camera returns
a generated still, so no camera is needed.

The lane driver (`scripts/harness-lane-e2e.mjs`) boots `@bolusi/server` on PGlite on the host
loopback, provisions the owner the flows type (login `gudang-selatan`, one-time password
`harness-otp-password-201b`, store `Toko Utama`, PIN `314159`; `packages/harness/src/harness-provision.ts`),
runs Maestro and fails if the server never signals ready. The Android APK reaches it at the
emulator's `10.0.2.2` alias; the iOS Simulator shares the host's `localhost`.

## Run it locally (you need a booted AVD)

There is no emulator on the CI dev host; this is how someone WITH an Android emulator runs it.

```bash
# 1. Install the Maestro CLI (JDK required; it lands in ~/.maestro/bin).
curl -Ls "https://get.maestro.mobile.dev" | bash
export PATH="$HOME/.maestro/bin:$PATH"

# 2. Boot an AVD, then build + install the test-profile APK pointed at the lane's NAT alias:
#      BOLUSI_TEST_HARNESS=1 EXPO_PUBLIC_API_URL=http://10.0.2.2:3000 \
#        pnpm --filter @bolusi/mobile exec expo prebuild --platform android --no-install
#      ./gradlew -p apps/mobile/android assembleRelease
#      adb install -r apps/mobile/android/app/build/outputs/apk/release/app-release.apk
#    (BOLUSI_TEST_HARNESS only unlocks a hidden runner door; it does NOT change the rendered UI.)

# 3. Build the harness barrel (the driver imports packages/harness/dist), then run the whole suite
#    against a freshly-booted lane server. The driver boots the server, provisions the owner, runs
#    every top-level flow, and tears the server down:
npx tsc -b
pnpm e2e:native            # == node scripts/harness-lane-e2e.mjs

# Run a single flow by hand (needs the lane server up separately, `pnpm harness:serve-lane`):
maestro test .maestro/03-shell-navigation.yaml
maestro test --include-tags pin .maestro/
```

`appId` for every flow is `com.bolusi.app` (the Android `applicationId`).

## CI

`.github/workflows/native.yml` (manual dispatch) runs the suite on both platforms:

- `android-emulator`: builds the release APK, boots an API 36 emulator, and `scripts/emulator-gates.sh`
  runs the harness gates and then the lane driver. Artifacts: `maestro-native-e2e`.
- `ios-simulator`: builds the Release app for the Simulator, installs it, and runs the lane driver.
  Artifacts: `maestro-ios-e2e`.

A red flow or a lane server that never comes up fails the job.
