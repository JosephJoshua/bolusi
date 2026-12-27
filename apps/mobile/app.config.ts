// Expo config (08 §6.1: EXPO_PUBLIC_API_URL is the mobile env surface; read here and
// inlined into app code by Expo — EXPO_PUBLIC_* never carries secrets, security-guide §10).
import type { ExpoConfig } from 'expo/config';

const API_URL = process.env['EXPO_PUBLIC_API_URL']?.replace(/\/+$/, '') ?? '';
// Test builds run the code they were built from, so QA never picks up an update mid-run.
const OTA_UPDATES = API_URL !== '' && process.env['EXPO_PUBLIC_BOLUSI_TEST_HARNESS'] !== '1';

/** What Android offers Bolusi for in its share sheet; what arrives is checked again. */
const SHARED_KINDS = [
  'image/*',
  'video/*',
  'text/plain',
  'text/csv',
  'text/comma-separated-values',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
];

const config: ExpoConfig = {
  name: 'Bolusi',
  slug: 'bolusi',
  // Set by the Play release workflow from its tag (`mobile-v1.2.0`) and run number.
  version: process.env['BOLUSI_APP_VERSION'] ?? '0.0.0',
  // Every orientation here, then phones are locked upright at start (src/ports/orientation.ts):
  // tablets turn, and in landscape the servisan board sits beside the open ticket.
  orientation: 'default',
  // Forced light appearance is a deliberate product decision, not a default: design-system §0/§1.1
  // ships v0 LIGHT-ONLY (dark mode explicitly deferred) because the fleet is dim, low-cost LCDs used
  // in bright equatorial shops, tuned for a high-contrast light palette. This option ONLY takes
  // effect on Android when `expo-system-ui` is installed (registered in `plugins` below); without it
  // the field typechecks against ExpoConfig yet is DROPPED at prebuild — the pipeline warns
  // "userInterfaceStyle: Install expo-system-ui …" and the app silently follows the OS dark/light
  // setting. The plugin is what makes this line true instead of a well-typed no-op.
  userInterfaceStyle: 'light',
  // The logo (assets/brand). These PNGs are rendered from its SVGs by `pnpm brand:assets`.
  icon: './assets/icon.png',
  platforms: ['android', 'ios', 'web'],
  android: {
    package: 'com.bolusi.app',
    versionCode: Number(process.env['BOLUSI_VERSION_CODE'] ?? '1'),
    // Auto-backup carries nothing off this device (security-guide §6.2:194; api/02-auth §7.4).
    // Android defaults this to TRUE, so omitting it is a decision to back up — not a neutral
    // silence. Every record is server-synced, so there is nothing here worth restoring — and since
    // D22 (task 148) this exclusion carries MORE weight, not less: `bolusi.db` is now a PLAINTEXT
    // SQLite file (only the sensitive columns are sealed, 10-db §9.7), so a restored copy is readable
    // as a database and leaks the op log's structure even though the protected values stay ciphertext.
    // The SecureStore prefs remain Keystore-wrapped to the old handset and never back up, so the
    // column key does not travel — which is exactly why the restored file must not travel either.
    //
    // This is the CLOUD leg only. It is NOT sufficient on its own: Android's own docs say that for
    // apps targeting 12+, "specifying android:allowBackup="false" disables cloud-based backup and
    // restore … but doesn't disable device-to-device transfers for the app". The device-transfer
    // leg is carried by the `dataExtractionRules` that `expo-secure-store` injects below, and both
    // legs are asserted against the GENERATED manifest in test/android-backup.test.ts.
    allowBackup: false,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundImage: './assets/adaptive-icon-background.png',
      monochromeImage: './assets/adaptive-icon-monochrome.png',
    },
  },
  ios: {
    // The iOS app identity (api/02-auth §7.4 scopes the Keychain to it; api/04-push ties APNs to
    // it; the App Store identity cannot be changed after release). Owner-chosen, mirrors
    // `android.package`. WITHOUT this block, `@expo/prebuild-config`'s `getPrebuildConfig.js`
    // synthesizes `com.placeholder.appid` via `?? 'com.placeholder.appid'` — silently, no warning
    // (task 83; the exact T-19 "?? on a failed read is a lie generator" shape, in upstream Expo).
    // The GENERATED bundle id is asserted (com.bolusi.app, NOT the placeholder) and falsified in
    // test/ios-config.test.ts.
    bundleIdentifier: 'com.bolusi.app',
    // Run as an iPad app on an iPad, not a scaled-up iPhone screen.
    supportsTablet: true,
    infoPlist: {
      // A photo or video from the chat kept in Photos (modules/sent-files): adding, never reading.
      NSPhotoLibraryAddUsageDescription:
        'Izinkan aplikasi menyimpan foto dan video dari chat ke galeri.',
    },
  },
  // Where the web preview is served from, e.g. `/bolusi/pr-preview/pr-12` on GitHub Pages
  // (docs/previews.md). Empty for local runs. Native builds ignore it.
  web: { favicon: './assets/favicon.png' },
  experiments: { baseUrl: process.env['EXPO_BASE_URL'] ?? '' },
  extra: {
    apiUrl: process.env['EXPO_PUBLIC_API_URL'] ?? null,
  },
  // Over-the-air updates (docs/app-updates.md): checked against our server on every start,
  // downloaded in the background, and run from the next start (src/bootstrap/app-updates.ts).
  // Only an update signed with the key behind `updates/certificate.pem` is accepted. The
  // fingerprint ties each update to the native build it was made for, so a JS change that needs a
  // new native library only ever reaches phones through a store release.
  runtimeVersion: { policy: 'fingerprint' },
  updates: {
    enabled: OTA_UPDATES,
    url: `${API_URL}/updates/manifest`,
    checkAutomatically: 'ON_LOAD',
    fallbackToCacheTimeout: 0,
    codeSigningCertificate: './updates/certificate.pem',
    codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' },
  },
  plugins: [
    // `configureAndroidBackup` is expo-secure-store's DEFAULT (true), and is spelled out here
    // because this is a security control (security-guide §6.2:194), not a preference: it makes the
    // plugin write `android:dataExtractionRules` + `android:fullBackupContent`, which is what keeps
    // the SecureStore prefs out of BOTH cloud backup and device transfer, and — because Android
    // backs up "only the files specified" once any <include> is present, and those rules include
    // only `sharedpref` — what keeps the client DB (bolusi.db) out of both as well.
    //
    // Relying on the default would leave the control invisible: a grep for `allowBackup` /
    // `data-extraction-rules` over this repo returns nothing, which is precisely how task 58 came to
    // be filed as "nothing implements it" when the generated manifest already carried it. Written
    // out, flipping it to false is a visible diff on a security line rather than a silent default.
    //
    // NOTE the upstream failure mode this pins against: if any other plugin sets those two manifest
    // attributes first, expo-secure-store does NOT fail — it `console.warn`s and silently skips its
    // own rules (withSecureStore.js), leaving a green build with no exclusion. That is the
    // regression test/android-backup.test.ts exists to catch, since nothing else would.
    ['expo-secure-store', { configureAndroidBackup: true }],
    'expo-image',
    'expo-background-task',
    'expo-status-bar',
    // Chat's tones (scripts/chat-tones.mjs; schemas `chatToneFile`), where the system can play them.
    [
      'expo-notifications',
      {
        sounds: ['ting', 'tetes', 'denting', 'ketuk'].map(
          (tone) => `./assets/sounds/chat_${tone}.wav`,
        ),
      },
    ],
    // Enables `userInterfaceStyle: 'light'` (top of file) on Android — without this package that
    // option is a typed no-op the prebuild pipeline drops with a warning. Registered explicitly
    // (autolinking would also apply it once installed) so the enabling mechanism is visible beside
    // the option it enables, not an autolinking side-effect nobody chose.
    'expo-system-ui',
    // The launch screen: the logo on the icon's green, until the first screen is ready.
    [
      'expo-splash-screen',
      { image: './assets/splash-icon.png', imageWidth: 200, backgroundColor: '#0B4A41' },
    ],
    'expo-dev-client',
    // Every iOS module is compiled here: Expo's ready-made frameworks (ExpoPrint, ExpoVideo, ...) are
    // built against a newer ExpoModulesCore than this app ships and stop the app at launch, and the
    // ready-made ExpoPrint would skip our patch. Before quick-crypto: its plugin writes the same
    // Podfile properties, and the first plugin listed writes them last.
    ['expo-build-properties', { ios: { usePrecompiledModules: false } }],
    // quick-crypto ships its own config plugin (peer: expo-build-properties) — 08 §2.2.
    'react-native-quick-crypto',
    // ── iOS usage descriptions, made DELIBERATE (task 87, D18 §3) ─────────────────────────────
    // The premise task 87 was filed on ("iOS gets NO NSLocationWhenInUseUsageDescription; Apple
    // terminates the app at boot") is REFUTED by the generated artifact. Expo AUTOLINKING already
    // applies these plugins (getPrebuildConfig.js → withLegacyExpoPlugins, gated on the real
    // autolinked module list) even when they are absent from this array — so the compiled Info.plist
    // ALREADY carries NSLocationWhenInUseUsageDescription / NSCameraUsageDescription, with the
    // library ENGLISH DEFAULT strings ("Allow $(PRODUCT_NAME) to access your location"). Task 80 read
    // the STATIC `ios.infoPlist` (null) and the explicit `plugins` list, and missed the autolinked
    // mods — a source-vs-artifact miss (T-16: produce the artifact). The Android leg is the same
    // mechanism (manifest merge), so "the other platform was the guard" understated it: autolinking
    // was covering BOTH platforms, invisibly.
    //
    // Registering explicitly does three real things the autolinked defaults do not:
    //   1. Replaces the English defaults with Indonesian-first, purpose-specific copy — the users are
    //      tech-inadept and Indonesian-first (00-product-overview), and iOS renders this string in a
    //      SYSTEM dialog our i18n runtime and lint rule cannot see (07-i18n; the notifications.ts
    //      channel-name trap). The string is Indonesian because the OS shows the single static value
    //      regardless of device locale (no per-locale InfoPlist.strings in v0).
    //   2. DISABLES the over-declared permissions the autolinked defaults ship: the app requests only
    //      FOREGROUND location (ports/location.ts; nothing asks for it yet) and captures
    //      PHOTOS ONLY (media.permission.camera: "ambil foto"). Shipping NSLocationAlways* / NSMotion*
    //      / NSMicrophone* usage strings for permissions the app never requests is an App Store
    //      rejection risk, so each is set `false` (applyPermissions DELETES a key whose value is
    //      `false`; an UNSET key falls through to the English default — verified in
    //      @expo/config-plugins IOSConfig.Permissions.applyPermissions).
    //   3. Makes the config deliberate rather than an autolinking side-effect nobody chose.
    // The GENERATED Info.plist is asserted (the Indonesian strings present, the unused keys ABSENT)
    // and falsified in test/ios-config.test.ts — unregister → the key reverts to the English default
    // → RED, which is why asserting the DELIBERATE string (not mere presence) is load-bearing.
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'Izinkan aplikasi menggunakan lokasi untuk mencatat tempat absen dan pekerjaan, dan mengirim lokasi Anda di chat.',
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        motionUsagePermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
      },
    ],
    // expo-camera takes the photos and, since the ownership video (a repair type can ask for the
    // customer saying on camera the phone is theirs), records clips with sound: so the microphone
    // string and Android RECORD_AUDIO are on (Tanya AI's questions asked out loud use them too).
    [
      'expo-camera',
      {
        cameraPermission: 'Izinkan aplikasi menggunakan kamera untuk mengambil foto dan video.',
        microphonePermission:
          'Izinkan aplikasi menggunakan mikrofon untuk merekam video pelanggan dan pertanyaan suara.',
        recordAudioAndroid: true,
      },
    ],
    // expo-audio records a question asked out loud in Tanya AI, only while the screen is open: no
    // background recording or playback service.
    [
      'expo-audio',
      {
        microphonePermission:
          'Izinkan aplikasi menggunakan mikrofon untuk merekam video pelanggan dan pertanyaan suara.',
        recordAudioAndroid: true,
        enableBackgroundRecording: false,
        enableBackgroundPlayback: false,
      },
    ],
    // The store logo is picked from the gallery (repair print settings). The camera string repeats
    // expo-camera's on purpose: `false` here would delete the key expo-camera just wrote.
    [
      'expo-image-picker',
      {
        photosPermission:
          'Izinkan aplikasi membuka galeri untuk memilih logo toko, foto, dan video.',
        cameraPermission: 'Izinkan aplikasi menggunakan kamera untuk mengambil foto dan video.',
        microphonePermission:
          'Izinkan aplikasi menggunakan mikrofon untuk merekam video pelanggan dan pertanyaan suara.',
      },
    ],
    // Bolusi in other apps' share sheet, for the chat (src/share-in): a photo, a video, a document
    // the chat sends, or words and links. iOS puts it in an extension of its own, which hands the
    // files over through the app group.
    [
      'expo-sharing',
      {
        ios: {
          enabled: true,
          appGroupId: 'group.com.bolusi.app',
          activationRule: {
            supportsText: true,
            supportsWebUrlWithMaxCount: 1,
            supportsImageWithMaxCount: 10,
            supportsMovieWithMaxCount: 10,
            supportsFileWithMaxCount: 10,
          },
        },
        android: {
          enabled: true,
          singleShareMimeTypes: SHARED_KINDS,
          multipleShareMimeTypes: SHARED_KINDS,
        },
      },
    ],
    // Sale receipts print straight on a Bluetooth printer picked in Settings (ports/bluetooth.ts):
    // only while the app is open, and the scan never reads where the phone is.
    [
      'react-native-ble-plx',
      {
        isBackgroundEnabled: false,
        modes: [],
        neverForLocation: true,
        bluetoothAlwaysPermission:
          'Izinkan aplikasi menggunakan Bluetooth untuk mencetak struk di printer struk.',
      },
    ],
    // ── The on-device harness entry activity (task 27a/175) ───────────────────────────────────────
    // `apps/mobile/android/` is generated by prebuild and git-ignored, so `HarnessActivity` (the
    // component scripts/harness-device.mjs launches) can only reach the manifest through a config
    // plugin. It is a NO-OP unless `EXPO_PUBLIC_BOLUSI_TEST_HARNESS=1` at prebuild, so the exported
    // activity never lands in a production/preview build. The native `Log.i` emitter it relies on is the
    // local Expo module `modules/harness-native`, whose native source (build.gradle + Kotlin `Module`) is
    // COMMITTED under `modules/harness-native/android/` so autolinking compiles it into the APK — a bare
    // `android/` gitignore had silently dropped it (task 175 review). See withHarnessActivity.ts.
    //
    // Referenced by STRING PATH, not a nested import: Expo's plugin resolver transpiles a `.ts` plugin,
    // but its config loader does NOT transpile a `.ts` imported into app.config.ts (require resolves
    // only `.js`). The plugin's exports are still typechecked + unit-tested via test/harness-activity-plugin.
    './plugins/withHarnessActivity',
    // A system font-size or display-size change must not restart the activity (it blanked the app
    // and lost the intake in progress). See withActivityConfigChanges.ts.
    './plugins/withActivityConfigChanges',
    // Android 15+ TextViews must lay text out the way React Native measured it, or a label sized to
    // fit drops its last word. See withTextViewBoundsForWidth.ts.
    // The app is light-only; keep the Android window and system bars light in dark mode too.
    './plugins/withLightTheme',
    // Release builds signed with the Play upload key when the build has it. See withReleaseSigning.ts.
    './plugins/withReleaseSigning',
    './plugins/withTextViewBoundsForWidth',
    // Enough memory for Gradle to finish a release build. See withGradleMemory.ts.
    './plugins/withGradleMemory',
  ],
};

export default config;
