import Constants from 'expo-constants';

// Circle chat is built (schema, RLS, moderation audit log, report/block/remove) and the
// chat-safety build (philoi_chat_safety_build.md) acceptance checklist — server-enforced
// blocking, rate limiting, disabled-account enforcement, circle/profile reportability, and
// real RLS proof tests (supabase/rls_isolation_test.sql) — has been walked through and passes.
export const CHAT_ENABLED = true;

// Device-verified fitness sync — Apple HealthKit (iOS) and Google Health Connect (Android),
// PHILOI_UI_SPEC.md §17. Neither native module (@kingstinct/react-native-healthkit,
// react-native-health-connect) is compiled into any build yet: both need a fresh EAS dev-client
// rebuild (Expo Go can't run either), plus the HealthKit capability enabled for com.philoi.app in
// the Apple Developer portal for iOS. One shared flag for both platforms, per the build spec's
// "behind the fitness feature flag" — flip it true only once that rebuild has actually shipped;
// until then it stays false so nobody hits a "native module not found" crash on an old binary.
// src/lib/healthkit.ts and src/lib/health-connect.ts each also independently guard on their own
// Platform.OS check, so this is a belt-and-suspenders gate, not the only one.
//
// This is also the "behind the fitness flag" gate for the two OAuth sources, Strava (§17/19c) and
// Whoop (§17/19d). Neither needs a native module — both ride expo-auth-session, already in the
// binary — so each ALSO guards on its own client id being configured (isStravaSupported /
// isWhoopSupported), which is what actually stays false until the vendor dashboard app exists and
// its secrets are set on the Supabase project:
//   supabase secrets set WHOOP_CLIENT_ID=... WHOOP_CLIENT_SECRET=...
// Whoop additionally needs Whoop's own app review before it works beyond the dev account.
export const FITNESS_SYNC_ENABLED = true;

// Whoop, OFF in every surface a member can reach (Integrations, the goal metric picker, the sync
// sheet), for App Review: a submitted binary must not offer a connection that can't complete
// (Guideline 2.1). Whoop still has no production app approval (see above), so its connect ends in
// an error for everyone but the dev account. The integration itself — lib/whoop, the hooks, the
// edge functions — stays in the repo; flipping this true brings every surface back at once. The
// metrics that exist only because of Whoop (strain, workout minutes) leave the picker with it.
export const WHOOP_ENABLED = false;

// Gym tracker phase-2 — per-set video clips (PHILOI_UI_SPEC.md §23). expo-camera, expo-video,
// expo-video-thumbnails, and react-native-compressor are all native modules, so this only holds
// on a build that compiled them in — same reasoning as FITNESS_SYNC_ENABLED above. Both gates
// are now satisfied:
//   • the R2 credentials are set on the Supabase project (R2_ACCOUNT_ID / R2_ACCESS_KEY_ID /
//     R2_SECRET_ACCESS_KEY / R2_BUCKET_NAME=philoi-gym-clips) and gym-clip-upload-url +
//     gym-clip-playback-url are redeployed against them;
//   • the four native modules ship in the build cut alongside this commit — which is exactly
//     why this flip must NOT be sent as an OTA update to any older binary.
// Every native import stays behind a lazy require() at the call site (gym-clip-recorder.tsx,
// gym-clip-player.tsx) rather than a module-scope import, so an older binary that somehow sees
// this flag true still degrades to a failed capture rather than a bundle-load crash.
export const GYM_VIDEO_CLIPS_ENABLED = true;

// Agora video posts (migration 0279). The composer's Video button and the feed's video tile both
// sit behind this. On since 2026-10-27, once ALL of these held:
//   • 0279 is applied (the upload ledger, the 'video' attach kind, the purge trigger + sweep cron);
//   • agora-video-upload-url, agora-video-playback-url and the agora/-aware gym-clip-purge are
//     deployed (from a `git archive HEAD` export — `functions deploy` ships the working tree);
//   • decided: a video follows the post's audience like a photo; no minors rule beyond the 18+
//     signup attestation (no age data, as in 0275). An Everyone video confirms once on Post.
// Same native modules as gym clips, already in shipped builds; still not an OTA flip (policy) — it
// reaches people with the next build.
export const AGORA_VIDEO_ENABLED = true;

// Video in DMs and forest rooms (0284's 'video' kind). The chat composer's Video button and the
// bubble's video tile sit behind THIS AND AGORA_VIDEO_ENABLED AND chatSupported() — all three,
// because a chat clip rides the Agora's upload path unchanged and has a playback path of its own.
// Flip it true only once ALL of these hold:
//   • 0284 is applied WITH its 'video' arm (chat_freeze_attachments freezing from the 0279 upload
//     ledger) — the first cut of 0284 refused video outright;
//   • agora-video-upload-url is deployed (the same edge function an Agora clip uploads through);
//   • chat-video-playback-url is deployed (signs a clip only for a member of its room).
// Off, a video someone sent from a newer build draws nothing, the same as any kind this build
// doesn't know. Same native modules as Agora video; still not an OTA flip (policy).
// On since 2026-12-15: all three hold on prod (chat_freeze_attachments has the 'video' arm,
// agora-video-upload-url and chat-video-playback-url are both deployed). Off, the DM tray's Video
// tile was drawn as "soon" on a server that could already take it.
export const CHAT_VIDEO_ENABLED = true;

// Read-only Google Calendar (GCAL_INTEGRATION_SPEC.md) — the AI coach's deadline/free-busy
// source. No native module is involved (the Google Sign-In SDK is already in the binary and is
// what runs the consent sheet), so this is NOT a "needs an EAS rebuild" gate like the fitness
// flags above. It's a GOOGLE-SIDE gate, and it stays false until all three of these are true:
//
//   1. https://www.googleapis.com/auth/calendar.readonly is added to the OAuth consent screen
//      for Google Cloud project 921536564136 (GOOGLE_SIGNIN_SETUP.md). Until it is, the consent
//      sheet errors out instead of asking — a worse experience than the row simply not being live.
//   2. That scope is VERIFIED by Google. calendar.readonly is a "sensitive" scope: unverified,
//      only test users on the consent screen can grant it, and everyone else hits the unverified-
//      app screen. Verification takes days, not minutes — start it early.
//   3. The Supabase project has the secrets the server half needs:
//        supabase secrets set GOOGLE_WEB_CLIENT_ID=... GOOGLE_WEB_CLIENT_SECRET=... \
//                             GCAL_TOKEN_ENC_KEY="$(openssl rand -base64 32)"
//
// src/lib/google-calendar.ts ALSO independently guards on googleWebClientId being configured, so
// this is a belt-and-suspenders gate, not the only one. Flipping it true is a one-line change and
// needs no rebuild. See CODE_HANDOFF_gcal.md for the full setup runbook.
// ON as of 2026-08-23, with precondition 2 knowingly outstanding: calendar.readonly is submitted
// for verification but not yet granted, so ONLY accounts listed under OAuth consent screen ->
// Audience -> Test users can complete the grant. Everyone else meets the unverified-app screen.
// That is the intended state for this build — the connect flow has to work on a real device to
// record the demo video that verification itself requires.
export const GOOGLE_CALENDAR_ENABLED = true;

// Focus Nudge on ANDROID (CODE_PROMPT_focus_nudge_android.md, PLAY_ACCESSIBILITY_DECLARATION.md).
//
// The odd one out in this file: it is not a constant, it is read from the build.
//
// Every other flag here decides what the app does, so a JS constant is the right shape and
// flipping one is a one-line change. This one decides what the app's MANIFEST contains — an
// AccessibilityService <service> element, which is what makes Play treat Philoi as a
// sensitive-permission app owing a declaration and a multi-week extended review. A constant in
// this file could not express that: it would hide the setup screen and change nothing about the
// review, and worse, a `true` here in a binary built without FOCUS_NUDGE_ANDROID=1 would walk
// people to an Accessibility settings list with no Philoi row in it.
//
// So the single source of truth is the FOCUS_NUDGE_ANDROID env var at build time, which
// app.config.ts uses for BOTH the config plugin and this value. eas.json sets it on `preview` and
// `production` — the Android test build carries the service, because testers have to exercise it —
// and leaves `development` off. See the note at the top of app.config.ts.
//
// iOS is unaffected — Family Controls is gated by the entitlement and the picker, not by this.
export const FOCUS_NUDGE_ANDROID_ENABLED: boolean =
  Constants.expoConfig?.extra?.focusNudgeAndroid === true;

// v2 campus-hub UI (philoi-v2-redesign/PHILOI_v2_DIRECTION.md): the Log · Map · (+) · Board · Chat
// bar, the daily Log feed, Afterglow. Ships DARK — read from the bundle-time env so a dev build can
// turn it on (`EXPO_PUBLIC_UI_V2=1` in .env.local) while every store build stays on the v1 bar.
// Nothing v1 is removed under it: every old route still resolves, so flipping it back is free.
export const UI_V2: boolean = process.env.EXPO_PUBLIC_UI_V2 === '1';

// Economy v2 — the gacha / rank economy is retired (launch FIX-H; migrations 0310 + 0313).
// On: no loot boxes, no Forge, no salvage, no ember packs or balances, no Flame Pass, no seasons,
// no rank ladder. The Shop route becomes Unlocks; the paywall becomes Philoi+. Owned cosmetics stay
// owned and equipped. Progression is lifetime XP only.
//
// Rides the v2 launch: on wherever UI_V2 is on, or alone with EXPO_PUBLIC_ECONOMY_V2=1. Never
// `__DEV__` — that flips every dev QA build. Turning it on for real is TWO switches, in order:
//   1. ship a build with the env set (not an OTA — policy);
//   2. select economy_v2_set_retired(true);  — run as postgres (0313). It flips economy_config
//      'gacha_retired', parks the season crons and converts ember balances (see 0313's header).
// And pull the ember packs + Flame Pass from the RevenueCat offering, or an old binary still sells them.
export const ECONOMY_V2_ENABLED: boolean = UI_V2 || process.env.EXPO_PUBLIC_ECONOMY_V2 === '1';

// S2 Clubs / Events (EVENTS_AND_CLUBS.md). Off = the welcome's Club pill shows the "opening soon"
// card and nothing else of club mode is reachable. Build-time, like UI_V2.
export const CLUBS_ENABLED: boolean = UI_V2 && process.env.EXPO_PUBLIC_CLUBS === '1';

// Venue Insights (CORE-1 §C, VENUE_INSIGHTS.md; CORE_MOCKS 12–13): the "Help places know when it's
// busy" switch in Settings → Privacy and the once-only ask after location is allowed. Both are built
// and ship DARK: with this false neither is rendered anywhere, and profiles.venue_insights_opt_in
// stays false for everyone (0317's default). Flip it only once Noah confirms the new privacy policy
// is live. Nothing in the app sells or exports venue data either way (blocked on VENUE_INSIGHTS §1).
export const VENUE_INSIGHTS_ENABLED = false;

// Session audio (the ambient loops: lock-in picker, in-session sheet, Settings rows, playback).
// Spec 24 §6a replaces it with the lock-in Spotify mini player. Off, not deleted: some audio
// cosmetics were bought with embers (spec 24 report), so Noah decides convert vs refund first.
// Flipping it true brings every surface back at once. Start/stop SFX stings are not under it.
export const SESSION_AUDIO_ENABLED: boolean = process.env.EXPO_PUBLIC_SESSION_AUDIO === '1';
