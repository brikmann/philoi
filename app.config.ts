import type { ExpoConfig } from 'expo/config';

/** Philoi+ alternate icons (FIX-J): is the native package installed in this tree? See plugins. */
const HAS_ALTERNATE_ICONS = (() => {
  try {
    // Cast: React Native's ambient `require` type drops Node's `resolve`; config runs in Node.
    (require as unknown as { resolve(id: string): string }).resolve('expo-alternate-app-icons/app.plugin.js');
    return true;
  } catch {
    return false;
  }
})();

/**
 * Focus Nudge on Android — a BUILD-TIME flag, and it has to be one.
 *
 * Everything else in src/constants/feature-flags.ts is a JS constant, because everything else only
 * decides what the app DOES. This one decides what the app's MANIFEST SAYS, and that is a different
 * kind of switch: Play treats a manifest containing an AccessibilityService as a sensitive-
 * permission app, which owes the declaration in PLAY_ACCESSIBILITY_DECLARATION.md and a multi-week
 * extended review, whether or not a single line of JS ever reaches the feature. A runtime flag
 * would hide the UI and change nothing about the review.
 *
 * Off unless the environment says otherwise, so a build can always be cut with no trace of the
 * service. Which builds say otherwise is a product decision, and Noah's is: the AccessibilityService
 * ships IN the Android test build, because it is a key feature testers have to exercise. So eas.json
 * sets FOCUS_NUDGE_ANDROID=1 on `preview` (the Android test build) and `production` (the release),
 * and `development` is the one profile left flag-off. The accepted cost is Google's extended review
 * on any track carrying that manifest — lead time, planned for in
 * PLAY_ACCESSIBILITY_DECLARATION.md, not a blocker.
 *
 * ONE flag drives both halves: the plugin below (the manifest) and extra.focusNudgeAndroid (the JS
 * gate, read by src/constants/feature-flags.ts). They cannot disagree, which matters — a build
 * whose JS offers a setup screen for a service its manifest never registered would send people to
 * an Accessibility list that has no Philoi row in it.
 */
const FOCUS_NUDGE_ANDROID = process.env.FOCUS_NUDGE_ANDROID === '1';

const config: ExpoConfig = {
  name: 'Philoi',
  slug: 'philoi-app',
  owner: 'philoi',
  version: '2.0.2',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'philoi',
  userInterfaceStyle: 'automatic',
  backgroundColor: '#3A2E5C',
  ios: {
    bundleIdentifier: 'com.philoi.app',
    // REQUIRED by @bacons/apple-targets to generate and sign the Live Activity widget target
    // (#87) — without it prebuild warns "iOS builds may fail until this is corrected".
    //
    // Committed rather than read from the environment, deliberately. A Team ID is NOT a secret:
    // it ships inside every provisioning profile and is readable from any IPA. Env-driven, the
    // failure mode is a build that silently misconfigures the widget when the variable is unset —
    // which is exactly what happened before this was set at all. The env var stays as an override
    // for anyone building under a different team.
    appleTeamId: process.env.APPLE_TEAM_ID ?? 'WA73L5743X',
    icon: './assets/images/icon.png',
    // philoi.app is the live invite domain (FEATURE_feedback_and_domain / CAMPFIRE_REDESIGN_SPEC);
    // getphiloi.com stays claimed so invite links shared before the switch still open the app.
    associatedDomains: ['applinks:philoi.app', 'applinks:getphiloi.com'],
    // Sign in with Apple (Guideline 4.8 — required because Google is offered). Adds the
    // com.apple.developer.applesignin entitlement; the App ID must have the capability enabled too
    // or signing fails. See signInWithApple in src/lib/auth/providers.ts.
    usesAppleSignIn: true,
    // NOTE: no `deploymentTarget` here on purpose. NATIVE_BUILD_CONFIG.md called for 16.1
    // (ActivityKit's floor, Dynamic Island 16.1+), but SDK 57's own minimum is iOS 16.4+ —
    // pinning 16.1 would LOWER the target below what the SDK supports, not raise it. The
    // Live Activity requirement is already satisfied by the baseline, so this stays unset.
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSHealthShareUsageDescription:
        'Philoi reads only the activity your challenge needs — like steps or distance — to verify it automatically. Your health data stays on your device.',
      // Live Activities (#87) — without this the Lock Screen card + Dynamic Island never
      // appear, and Activity.request() throws .attributesNotSupported at runtime rather
      // than failing at build time. No push entitlement: the timer self-counts via
      // Text(timerInterval:), so we never push a tick (see modules/philoi-live-activity).
      NSSupportsLiveActivities: true,
      // 'location' ONLY: background auto check-in (src/lib/location/background-checkin.ts). Each
      // background mode is justified separately at review. 'audio' left with the Audio cosmetics
      // (deleted 2026-12-17): nothing plays once the app is backgrounded, and a declared mode with
      // no feature behind it is a 2.5.4 rejection. expo-task-manager's plugin adds 'fetch' itself.
      UIBackgroundModes: ['location'],
      // The story-share sticker (modules/philoi-story-share). canOpenURL answers false for any
      // scheme not declared here, so without it "Share to Instagram Stories" always falls back to
      // the share sheet even with Instagram installed. `snapchat` is the same rule for Snap's
      // Creative Kit Lite hand-off (snapchat://creativekit/preview/1).
      // `comgooglemaps`: walking directions offer Google Maps when it's installed (spec 23 §2).
      LSApplicationQueriesSchemes: ['instagram-stories', 'snapchat', 'comgooglemaps'],
      // The Map (spec 21 §B/§C). "When in use" for the Map and live sharing; "Always" for background
      // auto check-in (Phase 2, on since 2026-12-15: src/lib/location/background-checkin.ts), asked
      // only after the in-app explanation. The fix checks you in to a venue automatically, and is
      // shared as a live position only with friends you choose. Declared here rather than through
      // expo-location's config plugin so this file stays the one place review-visible strings live.
      NSLocationWhenInUseUsageDescription:
        'Philoi checks you in to campus spots you visit and lets you share your live location with friends you choose. Everyone else only sees how busy a spot is.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        'Philoi checks you in to campus spots as you arrive, even when the app is closed, so you never have to open it to show up. Your exact location is never shown to anyone you have not chosen. Turn it off any time with Ghost mode.',
      // The legacy Always key, Face ID and Motion are written by plugins (expo-location,
      // expo-secure-store) with "Allow $(PRODUCT_NAME) to…" defaults whether or not the app uses
      // them. Those plugins keep a value already set here, so the review-visible text is ours.
      NSLocationAlwaysUsageDescription:
        'Philoi checks you in to campus spots as you arrive, even when the app is closed, so you never have to open it to show up. Your exact location is never shown to anyone you have not chosen. Turn it off any time with Ghost mode.',
      NSFaceIDUsageDescription:
        'Philoi does not use Face ID. This text is required by the component that keeps you signed in securely on this device.',
      NSMotionUsageDescription:
        'Philoi does not read your motion data. This text is required by the location component behind automatic check-in.',
    },
    // Google Maps client keys: see the react-native-maps plugin entry in `plugins` below.
  },
  android: {
    package: 'com.philoi.app',
    googleServicesFile: './google-services.json',
    adaptiveIcon: {
      backgroundColor: '#3A2E5C',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [
          // philoi.app first — it's what fetchInviteLink() now mints. getphiloi.com is kept so
          // codes already out in the wild keep resolving into the app.
          {
            scheme: 'https',
            host: 'philoi.app',
            pathPrefix: '/join',
          },
          {
            scheme: 'https',
            host: 'getphiloi.com',
            pathPrefix: '/join',
          },
        ],
        category: ['BROWSABLE', 'DEFAULT'],
      },
      // "Share → Philoi" (mock 324, cross-post with Instagram): Philoi in the system share sheet for
      // one photo or one clip. modules/philoi-share-intake reads the intent; the iOS half is the
      // Share Extension in targets/share-intake. One of each, never SEND_MULTIPLE — a post carries
      // one photo or one clip, and offering a multi-select share would drop all but one silently.
      // text/plain is the LINK share (0294): Instagram shares a Reel as its URL, never its video.
      {
        action: 'SEND',
        data: [{ mimeType: 'image/*' }, { mimeType: 'video/*' }, { mimeType: 'text/plain' }],
        category: ['DEFAULT'],
      },
    ],
    // Health Connect (§17/19b) — minimal, read-only, one entry per record type this app
    // actually reads. Expo's own `android.permissions` field merges these into the manifest
    // directly; the rationale intent-filter half is react-native-health-connect's bundled
    // plugin, below in the plugins array.
    permissions: [
      'android.permission.health.READ_STEPS',
      'android.permission.health.READ_DISTANCE',
      'android.permission.health.READ_ACTIVE_CALORIES_BURNED',
      'android.permission.health.READ_EXERCISE',
      // Ongoing lock-in notification (#87). Android 13+ gates ALL notifications behind this
      // and it must be requested at RUNTIME, not just declared — see requestPermission() in
      // src/lib/live-activity.ts.
      'android.permission.POST_NOTIFICATIONS',
      // Android 16 (API 36) "Live Updates" — promotes the ongoing notification to the
      // status-bar chip. Undocumented in NATIVE_BUILD_CONFIG.md but mandatory: without it
      // setRequestPromotedOngoing(true) is silently ignored and you get a plain notification
      // with no error. Harmless on older versions (unknown permissions are dropped).
      'android.permission.POST_PROMOTED_NOTIFICATIONS',
      // FOREGROUND_SERVICE backs the location service below. FOREGROUND_SERVICE_MEDIA_PLAYBACK
      // left with the Audio cosmetics (2026-12-17): nothing plays in the background any more, and
      // Play asks for a foreground-service declaration for every type the manifest names.
      'android.permission.FOREGROUND_SERVICE',
      // NOTE ON PATH A vs PATH B (NATIVE_BUILD_CONFIG.md). Path A was chosen for the SESSION
      // NOTIFICATION and that reasoning still holds untouched: a chronometer anchored to a start
      // timestamp ticks in the OS, so nothing of ours needs to run for the timer to stay right.
      //
      // Audio is a different requirement that argument never covered — a sound cannot be played
      // by a timestamp. So this is not Path B arriving late: the type here is MEDIA_PLAYBACK, the
      // ordinary one Android designed for exactly this, and not SPECIAL_USE, which is the type
      // that carries the Play Console justification Path A was avoiding. Media playback the user
      // started and can hear is the least contentious foreground service there is.
      //
      // Still deliberately NOT here: FOREGROUND_SERVICE_SPECIAL_USE and WAKE_LOCK.
      //
      // The Map (FIX-E, spec 21 §B): foreground location for auto check-in and live sharing. Fine +
      // coarse so Android 12+ can offer "approximate" and the map still works on it.
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
      // Background auto check-in (Phase 2, on since 2026-12-15): "Allow all the time" + the
      // location-type foreground service expo-location's LocationTaskService runs as. Play Console
      // needs its location-permissions declaration (with a video) before a PRODUCTION release.
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
    ],
  },
  web: {
    output: 'single',
    favicon: './assets/images/favicon.png',
  },
  plugins: [
    'expo-router',
    // The real Map (spec 21 §A): react-native-maps on Google tiles on BOTH platforms
    // (PROVIDER_GOOGLE, src/components/v2/map/map-style.ts). Client keys are restricted per
    // platform in Google Cloud (iOS by bundle ID, Android by package + SHA-1); EAS cloud builds
    // don't read .env, so they come from `eas env`. The iOS key also switches the plugin's Google
    // Maps pods on: without it an iOS build has no Google renderer. Unset → the option is omitted.
    // These replace the old ios.config.googleMapsApiKey / android.config.googleMaps fields so the
    // key (and on iOS the pods) are written once. The server key (geocode) is a Supabase secret.
    [
      'react-native-maps',
      {
        ...(process.env.GOOGLE_MAPS_IOS_KEY ? { iosGoogleMapsApiKey: process.env.GOOGLE_MAPS_IOS_KEY } : {}),
        ...(process.env.GOOGLE_MAPS_ANDROID_KEY ? { androidGoogleMapsApiKey: process.env.GOOGLE_MAPS_ANDROID_KEY } : {}),
      },
    ],
    'expo-secure-store',
    'expo-image',
    'expo-status-bar',
    'expo-web-browser',
    // Background playback OFF, stated rather than inherited: it decides whether the plugin writes
    // UIBackgroundModes 'audio' and the Android media foreground service. It was on for the
    // ambient Audio cosmetics (#147), which are gone; nothing plays once the app is backgrounded.
    //
    // microphonePermission is left alone on purpose: expo-speech-recognition sets the mic string
    // later in this array and therefore wins, which is the arrangement Cindy's copy already
    // depends on. Touching it here is how that regression comes back.
    ['expo-audio', { enableBackgroundPlayback: false }],
    'expo-sharing',
    'expo-updates',
    // Cindy's voice (CINDY_SPEC "STT-only architecture"). ON-DEVICE speech-to-text — the platform
    // recognizer, so transcription is free and no microphone audio ever leaves the phone. Only
    // her spoken REPLY costs anything (ElevenLabs TTS, server-side).
    //
    // Needs a dev-client rebuild: this ships native code, so it will not appear in an existing
    // binary until the next `eas build`. Cindy's text chat has no such dependency and works on
    // the current build — which is why voice is the layer on top rather than the way in.
    [
      'expo-speech-recognition',
      {
        // ONE string for both microphone consumers. iOS has a single
        // NSMicrophoneUsageDescription, so the LAST plugin to set it wins — expo-camera sits
        // further down this array and was overwriting Cindy's copy with the set-clip one, so the
        // prompt shown on the first tap-to-talk described filming a video. Both entries now carry
        // the same combined sentence, which makes the outcome independent of plugin order.
        microphonePermission:
          'Philoi uses your microphone for voice notes to friends, talking to Cindy, and sound when you film a clip.',
        speechRecognitionPermission: 'Allow Philoi to transcribe what you say to Cindy, on your device.',
        // Android routes recognition through a speech service; without naming Google's, the
        // recognizer silently finds nothing on devices where it is not the default.
        androidSpeechServicePackages: ['com.google.android.googlequicksearchbox'],
      },
    ],
    [
      '@sentry/react-native/expo',
      {
        organization: 'philoi',
        project: 'react-native',
      },
    ],
    [
      'expo-font',
      {
        fonts: [
          'node_modules/@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf',
          'node_modules/@expo-google-fonts/inter/500Medium/Inter_500Medium.ttf',
          'node_modules/@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf',
          // 22_FIX: the timelapse encoders draw the XP card natively and need these on disk.
          'node_modules/@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf',
          'node_modules/@expo-google-fonts/inter/800ExtraBold/Inter_800ExtraBold.ttf',
          'node_modules/@expo-google-fonts/inter/900Black/Inter_900Black.ttf',
        ],
      },
    ],
    [
      'expo-splash-screen',
      {
        backgroundColor: '#3A2E5C',
        image: './assets/images/splash-icon.png',
        imageWidth: 180,
      },
    ],
    [
      'expo-image-picker',
      {
        photosPermission: 'Philoi uses your photos so you can post them to your Log, send them to friends, and save your clips.',
        // Must match expo-media-library's photosPermission below: both write NSPhotoLibraryUsageDescription.
        // TL-1 §6: ONE camera string for every plugin that writes NSCameraUsageDescription (this one
        // and expo-camera below — the last plugin applied wins, so they must agree). It covers the
        // timelapse, check-in photos and gym set clips. App Privacy: Photos or Videos = user content,
        // collected only if posted.
        cameraPermission:
          'Philoi uses your camera to film a timelapse of your lock-in, and for photos and set clips you choose to take. Nothing is uploaded unless you post it.',
      },
    ],
    [
      'expo-media-library',
      {
        // TL-1: Save also writes lock-in timelapse clips to the camera roll.
        photosPermission: 'Philoi uses your photos so you can post them to your Log, send them to friends, and save your clips.',
        savePhotosPermission: 'Philoi needs photo access to save your campfire photos and lock-in clips to your library.',
        isAccessMediaLocationEnabled: false,
      },
    ],
    [
      '@kingstinct/react-native-healthkit',
      {
        // §17 — read-only, minimal scope. The app never calls a save*/write API, but the
        // @kingstinct/react-native-healthkit binary still references the write symbols, so Apple's
        // static scanner (ASC error 90683) REQUIRES NSHealthUpdateUsageDescription even though it's
        // unused — a missing/false key rejects the upload. Hence the string below. background: false
        // skips the background-delivery entitlement too — foreground sync only for this pass; wiring
        // true background delivery is left for later, not something to declare-and-not-use.
        NSHealthShareUsageDescription:
          'Philoi reads only the activity your challenge needs — e.g. steps — to verify it automatically. Your health data stays on your device.',
        // Describes nothing real any more ("can save your lock-in workouts"): nothing writes to Health.
        NSHealthUpdateUsageDescription:
          'Philoi does not write to Apple Health. This text is required by the Health component that reads your steps.',
        background: false,
      },
    ],
    [
      'expo-build-properties',
      {
        // Health Connect on Android 14+ is part of the OS; older versions use the installable
        // APK (react-native-health-connect / src/lib/health-connect.ts detects and falls back
        // to manual entry — never a hard crash). These SDK levels are what its own setup docs
        // call for.
        android: {
          // compileSdk 36: newer AndroidX libs (androidx.activity 1.11.0, androidx.core 1.18.0,
          // pulled in transitively) require compiling against Android API 36+ (AAR metadata check).
          //
          // targetSdk 36 as of 2026-09-20 (CODE_PROMPT_target_api36.md). Play rejected the
          // play-internal AAB outright — "targets API level 35 and must target at least 36" — and
          // the API-36 deadline (2026-08-31) applies to EVERY upload, internal testing included.
          // This is not optional and there is no waiver track for it.
          //
          // targetSdk is the runtime-behavior opt-in, so raising it means Android 16 behavior now
          // applies. The 35 → 36 delta is small HERE specifically because edge-to-edge was already
          // enforced at 35 — 36 only removes the opt-out flag, which we never set. Insets are
          // handled through react-native-safe-area-context, audited when this was raised. Verified
          // on device after install, not just in config.
          compileSdkVersion: 36,
          targetSdkVersion: 36,
          minSdkVersion: 26,
        },
      },
    ],
    // Adds the OS "why does this app want my health data" rationale intent-filter — the
    // permission declarations themselves are android.permissions above.
    'react-native-health-connect',
    // Registers HealthConnectPermissionDelegate.setPermissionDelegate(this) in MainActivity.onCreate.
    // react-native-health-connect's bundled plugin does NOT do this, so requestPermission() otherwise
    // crashes with "lateinit property requestPermission has not been initialized" (issue #214).
    './plugins/withHealthConnectPermissionDelegate',
    // Declares com.google.android.apps.healthdata in <queries> so Android 11+ package visibility
    // doesn't hide Health Connect from us. Without it, getSdkStatus() reports SDK_UNAVAILABLE on
    // Android 13 and below even when Health Connect is installed — the connect flow then fails
    // silently. Also not covered by the library's bundled plugin.
    './plugins/withHealthConnectQueries',
    // Adds the Android 14+ VIEW_PERMISSION_USAGE / HEALTH_PERMISSIONS intent-filter to MainActivity.
    // Without it, requestPermission() returns an EMPTY grant on Android 14 (HC is OS-level there),
    // so connecting reports "that source isn't available right now" even though HC is present. The
    // library's bundled plugin only adds the older ACTION_SHOW_PERMISSIONS_RATIONALE filter.
    './plugins/withHealthConnectPermissionUsage',
    // Gives both rationale launches above (VIEW_PERMISSION_USAGE / SHOW_PERMISSIONS_RATIONALE) the
    // deep link <scheme>://health-connect-rationale, so Health Connect's "privacy policy" tap opens
    // the rationale screen instead of Home (Play's Health Connect declaration, CORE-1 §D.18).
    // Test: node plugins/withHealthConnectRationaleRoute.test.js
    './plugins/withHealthConnectRationaleRoute',
    [
      'expo-notifications',
      {
        // MONOCHROME, not the app icon (punchlist 16 §7). Android masks small notification icons
        // down to their alpha channel and tints the result, so a full-colour logo renders as a
        // solid square — which is exactly what the app icon was doing here. This asset is a white
        // flame silhouette on transparent; regenerate with `node scripts/gen-flame-assets.js`.
        //
        // The plugin emits it as the `notification_icon` drawable, which is the name the Live
        // Activity module's smallIcon() looks up before falling back to applicationInfo.icon.
        icon: './assets/images/notification-icon.png',
        color: '#E0612C',
        // The branded ember notification chime. The plugin copies each file into
        // android/app/src/main/res/raw at prebuild and bundles it on iOS. NATIVE — only ships in a
        // real build, never OTA. Referenced by the 'accountability' channel's `sound` in
        // src/lib/notifications.ts.
        //
        // ⚠️ THE FILENAME IS THE ANDROID RESOURCE NAME, and it must already be a legal one. This
        // was `ember-spark.mp3` and it failed the EAS Prebuild phase outright:
        //
        //   [expo-notifications] Resource name "ember-spark" is not valid. Android resource names
        //   must start with a letter and contain only lowercase a-z, 0-9, or underscore characters.
        //
        // The plugin does NOT sanitise the name — writeNotificationSoundFile calls
        // assertValidAndroidAssetName on the basename and throws. So a dash, a capital or a space
        // here is a hard build failure at prebuild, long before any Java is compiled, and the
        // remote error surfaces only as "Unknown error. See logs of the Prebuild build phase".
        sounds: ['./assets/sounds/ember_spark.mp3'],
      },
    ],
    // Generates the iOS Widget Extension target that HOSTS the Live Activity (#87). Expo
    // prebuild has no notion of app extensions, so without this there is nowhere for the Lock
    // Screen card / Dynamic Island UI to live. The target's own config (frameworks, bundle id,
    // Swift sources) is targets/lockin/expo-target.config.js.
    //
    // Not expo-widgets: it's first-party and does Live Activities, but as of SDK 57 it's alpha,
    // @expo/ui can't render images (we need the flame), and it has no self-counting timer
    // component — the entire design rests on Text(timerInterval:) so the OS ticks the clock and
    // we never push. Revisit when it exits alpha and exposes a timer.
    // ...AND, with no change to the line above, the three Focus Nudge Screen Time extensions
    // (APP_BLOCKER_SPEC / FOCUS_NUDGE_SETUP.md): targets/device-activity-monitor,
    // targets/shield-configuration, targets/shield-action. This plugin generates every directory
    // under targets/, so adding those three needed nothing here — which is exactly why
    // react-native-device-activity was NOT adopted: it scaffolds its own targets through
    // @kingstinct/expo-apple-targets, a 0.1.x fork of this same plugin, and the two would each
    // generate all five targets. See targets/device-activity-monitor/expo-target.config.js.
    '@bacons/apple-targets',
    // The MAIN app's Family Controls + App Group entitlements. The three extensions declare their
    // own inside their expo-target.config.js files; nothing does the same for com.philoi.app, and
    // the App Group half fails silently — the shield draws its built-in fallback copy forever
    // because Cindy's line never reaches the shared container.
    './plugins/withFocusNudgeEntitlements',
    // The ANDROID half — the AccessibilityService <service>, its minimal-scope config XML,
    // SYSTEM_ALERT_WINDOW, and the <queries> allow-list for the curated guardable apps. Gated,
    // because this is the entry that turns Philoi into a sensitive-permission app in Play's eyes;
    // see the FOCUS_NUDGE_ANDROID note at the top of this file.
    ...(FOCUS_NUDGE_ANDROID ? ['./plugins/withFocusNudgeAndroid'] : []),
    // Sentry: NPE in ReactActivityDelegate.onUserLeaveHint when the user presses Home during cold
    // start. UNGATED and unconditional — it is a pure crash guard with no Play-review surface and
    // no feature flag, unlike the Focus Nudge entry above. Nothing of ours rides this hook (the
    // lock-in leave detection is JS AppState in focus-nudge-sync.tsx), so the guard cannot suppress
    // the "still locked in" interstitial. The plugin header explains why the fix lives in the
    // delegate rather than in MainActivity.onUserLeaveHint.
    './plugins/withUserLeaveHintCrashGuard',
    'expo-apple-authentication',
    // Native Google Sign-In (punchlist 2, §0) — replaces the Supabase-hosted OAuth redirect
    // page with the native account picker; supabase.auth.signInWithIdToken() still does the
    // actual auth exchange server-side, this just changes how the user gets the idToken.
    [
      '@react-native-google-signin/google-signin',
      {
        // iOS only: Google's SDK returns to the app through a custom URL scheme, and the scheme
        // it expects is the iOS client ID with its dot-separated segments REVERSED — so
        // `<id>.apps.googleusercontent.com` becomes `com.googleusercontent.apps.<id>`. The plugin
        // writes this into CFBundleURLTypes; without it the account picker opens and then has no
        // way back, so sign-in hangs on the Google page. Hardcoded rather than read from
        // process.env because config plugins run at prebuild time on EAS, where the local .env
        // isn't present — and unlike a secret this is public (it ships inside every install and
        // is derivable from the iOS client ID anyone can read out of the binary).
        iosUrlScheme: 'com.googleusercontent.apps.921536564136-s18vdec893u1dlgvhs5aaep59fdetmi3',
      },
    ],
    // Gym tracker phase-2 video clips (PHILOI_UI_SPEC.md §23) — behind GYM_VIDEO_CLIPS_ENABLED
    // until this ships in a real build (native modules, no OTA). expo-camera's own permission
    // strings are separate from expo-image-picker's above (that one's for a still-photo camera
    // launch; this is video-with-audio capture, so it needs its own mic string too).
    [
      'expo-camera',
      {
        // Same string as expo-image-picker above (TL-1 §6) — see the note there.
        cameraPermission:
          'Philoi uses your camera to film a timelapse of your lock-in, and for photos and set clips you choose to take. Nothing is uploaded unless you post it.',
        // Same combined string as the expo-speech-recognition entry above — see the note there.
        microphonePermission:
          'Philoi uses your microphone for voice notes to friends, talking to Cindy, and sound when you film a clip.',
      },
    ],
    'expo-video',
    'react-native-compressor',
    // Philoi+ custom app icons (launch FIX-J). Native: rides a build, never an OTA. Names are the
    // keys src/lib/app-icon.ts passes to setAlternateAppIcon. Art is the brand flame recoloured
    // (assets/images/app-icons/, generated from icon.png + android-icon-foreground.png).
    // Included only when the package resolves, so a tree that hasn't `npm install`ed it yet still
    // starts Metro; EAS installs from package.json, so every real build carries it.
    ...(HAS_ALTERNATE_ICONS
      ? [
          [
            'expo-alternate-app-icons',
            (['cosmic', 'volt', 'toxic', 'moonlight'] as const).map((name) => ({
              name,
              ios: `./assets/images/app-icons/${name}.png`,
              android: {
                foregroundImage: `./assets/images/app-icons/${name}-foreground.png`,
                backgroundColor: '#2B2244', // the stock icon's twilight, mid-gradient
              },
            })),
          ] as [string, unknown],
        ]
      : []),
    // NO ENTRY FOR react-native-purchases, deliberately. It is a plain autolinked React Native
    // module — as of 10.9.1 it ships no app.plugin.js and declares no `expo` plugin entry, so
    // adding 'react-native-purchases' to this array fails prebuild outright with "Failed to resolve
    // plugin for module". It needs nothing here: autolinking picks up the native module, and the
    // Play Billing permission merges in from its com.android.billingclient dependency's own
    // manifest. It DOES still require a native build — it never arrives over OTA (#71).
  ],
  runtimeVersion: {
    // 'sdkVersion' for now — 'fingerprint' hashes differently on Windows (local) vs EAS's
    // Linux build servers, which breaks the dev-client build from Windows. Fingerprint only
    // protects OTA-to-standalone anyway (the earlier crash), and dev-client + Metro doesn't
    // use OTA, so it buys nothing during iteration. WHILE ON sdkVersion: do NOT publish OTA
    // updates to preview/production channels (that's what caused the native-mismatch crash) —
    // dev iteration stays on Metro. Revisit 'fingerprint' when productionizing the OTA
    // pipeline, computed/published from a consistent env (EAS/CI), not local Windows.
    policy: 'sdkVersion',
  },
  // OTA JS updates via EAS Update — matched to the eas.json build profiles' own `channel` field
  // (development/preview/production), so a build only ever pulls updates published to its own
  // channel. Runtime-version-gated by the policy above: an update only applies to a build whose
  // native runtime it's actually compatible with, never silently skipping a required native
  // rebuild (e.g. this session's Health Connect/HealthKit/Strava native additions).
  updates: {
    url: 'https://u.expo.dev/f1031c6d-fd56-4d27-880a-0e87a7953f05',
  },
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  extra: {
    // The JS half of the build-time flag above. Read through Constants rather than hardcoded in
    // feature-flags.ts precisely so it cannot drift from the manifest: one env var, one source.
    focusNudgeAndroid: FOCUS_NUDGE_ANDROID,
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY,
    // RevenueCat (#71) — PUBLIC SDK keys only, one per platform. Same trust level as
    // stravaClientId above: these ship inside every install and are readable out of any binary, so
    // they are safe client-side. The RevenueCat SECRET key and REVENUECAT_WEBHOOK_SECRET live only
    // in Supabase's Edge Function secrets (supabase/functions/revenuecat-webhook), never here.
    //
    // Set per build profile in eas.json (`env.REVENUECAT_IOS_KEY` / `REVENUECAT_ANDROID_KEY`),
    // because this file is evaluated at prebuild time on EAS, where the local .env does not exist.
    //
    // null is a SUPPORTED state, not a broken one: isBillingConfigured() goes false, every paywall
    // shows "not available in this build yet" rather than a live button, and nothing throws. What it
    // is not is a TESTABLE one — a null key means getOfferings() returns nothing and every price
    // renders as "—". See diagnoseOffering() in src/lib/billing.ts, which names that on the console.
    revenueCatIosKey: process.env.REVENUECAT_IOS_KEY ?? null,
    revenueCatAndroidKey: process.env.REVENUECAT_ANDROID_KEY ?? null,
    posthogApiKey: process.env.POSTHOG_API_KEY ?? null,
    posthogHost: process.env.POSTHOG_HOST ?? 'https://us.i.posthog.com',
    sentryDsn: process.env.SENTRY_DSN ?? null,
    // Public half of the Strava OAuth app only (§17) — safe client-side, it's the value in
    // every Strava authorize URL. The client secret lives ONLY in Supabase's Edge Function
    // secrets (supabase/functions/strava-*), never here.
    stravaClientId: process.env.STRAVA_CLIENT_ID ?? null,
    // Same deal for Whoop (§17) — public client id only. WHOOP_CLIENT_SECRET lives ONLY in
    // Supabase's Edge Function secrets (supabase/functions/whoop-*), never here.
    whoopClientId: process.env.WHOOP_CLIENT_ID ?? null,
    // The story-share sticker's `source_application` (modules/philoi-story-share). A PUBLIC Facebook
    // App ID registered for Instagram's Stories sharing — Instagram rejects the hand-off without
    // one. Null = the Stories button falls back to the system share sheet; nothing throws.
    facebookAppId: process.env.FACEBOOK_APP_ID ?? null,
    // Snap Kit PUBLIC OAuth client ID, sent with every Creative Kit Lite share (modules/
    // philoi-story-share). Snapchat refuses a share whose client id and bundle id don't match the
    // Snap Kit portal app. Null = the Snapchat button uses the system share sheet; nothing throws.
    snapClientId: process.env.EXPO_PUBLIC_SNAP_CLIENT_ID ?? null,
    // Native Google Sign-In (punchlist 2, §0) — both are PUBLIC client IDs (safe client-side,
    // same trust level as an OAuth redirect URI). googleWebClientId MUST be the exact Client ID
    // already configured in Supabase's Google provider (Auth > Providers > Google) — that's what
    // makes the idToken this SDK returns acceptable to signInWithIdToken(). googleIosClientId is
    // a separate "iOS" type OAuth client (bundle id com.philoi.app) — Android needs no client id
    // in code, just its OAuth client's SHA-1 registered in Google Cloud Console.
    googleWebClientId: process.env.GOOGLE_WEB_CLIENT_ID ?? null,
    googleIosClientId: process.env.GOOGLE_IOS_CLIENT_ID ?? null,
    // Spotify connect (src/lib/spotify.ts) — a PUBLIC client ID, like the Google ones above; the
    // secret is SPOTIFY_CLIENT_SECRET on the Supabase project only. Null = the row reads "not
    // available yet" instead of opening a broken authorize page.
    spotifyClientId: process.env.SPOTIFY_CLIENT_ID ?? null,
    eas: {
      projectId: 'f1031c6d-fd56-4d27-880a-0e87a7953f05',
    },
  },
};

/**
 * APP_VARIANT=dev rebrands this build as a standalone app that installs ALONGSIDE the App Store
 * prod app (com.philoi.app) on the same iPhone. Set ONLY in eas.json's `development.ios.env` —
 * under `ios`, not the profile-wide env, because `development` is also the Android QA build (and
 * `focus-nudge-dev` extends it), and an Android dev package would need its own google-services.json
 * entry or Gradle fails. Prod, preview, play-internal and every Android build never see it.
 *
 * Everything bundle-derived follows from ios.bundleIdentifier: @bacons/apple-targets builds each
 * extension id as `<bundle id>.<Suffix>`, and the Focus Nudge App Group is `group.<bundle id>` in
 * all three places that name it (withFocusNudgeEntitlements, the three Screen Time
 * expo-target.config.js files, FOCUS_NUDGE_APP_GROUP in FocusNudgeShared.swift).
 *
 * Same prod backend (auth.philoi.app) — the dev app reads and writes real data as your account.
 */
if (process.env.APP_VARIANT === 'dev') {
  config.name = 'Philoi Dev';
  // Dev deep links. Linking.createURL follows this, so Supabase OAuth returns to
  // philoi-dev://auth/callback, which must be in the Supabase allowed-redirects list. Links that
  // hardcode philoi:// (Strava/Whoop redirects, the gcal/Spotify relays, the shield buttons) still
  // open the PROD app from inside the dev one.
  config.scheme = 'philoi-dev';
  config.icon = './assets/images/icon-dev.png';
  config.ios = {
    ...config.ios,
    bundleIdentifier: 'com.philoi.app.dev',
    icon: './assets/images/icon-dev.png',
    // Universal links resolve through philoi.app's apple-app-site-association, which lists only the
    // prod App ID. The dev bundle can't claim them, and asking for the entitlement on a domain it
    // can't verify only complicates signing.
    associatedDomains: undefined,
  };
  // Google returns to the app through the REVERSED iOS client id, so a separate dev OAuth client
  // (bundle com.philoi.app.dev) needs its own URL scheme. Derived from the same env var the JS reads,
  // so the two can't disagree; with the prod client id this yields the prod scheme unchanged.
  const iosClientId = process.env.GOOGLE_IOS_CLIENT_ID;
  if (iosClientId) {
    config.plugins = config.plugins?.map((plugin) =>
      Array.isArray(plugin) && plugin[0] === '@react-native-google-signin/google-signin'
        ? [
            plugin[0],
            {
              ...plugin[1],
              iosUrlScheme: iosClientId.split('.').reverse().join('.'),
            },
          ]
        : plugin,
    );
  }
}

export default config;
