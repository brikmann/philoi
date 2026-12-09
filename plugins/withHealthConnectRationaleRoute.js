// Routes Health Connect's "privacy policy" tap to Philoi's own rationale screen (CORE-1 §D.18, mock 26).
//
// When a user taps the privacy-policy link in Health Connect's permission sheet, the OS launches
// MainActivity with one of two ACTIONS and no URL:
//   android.intent.action.VIEW_PERMISSION_USAGE           (Android 14+, withHealthConnectPermissionUsage)
//   androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE     (Android 13 / standalone HC, the library's plugin)
// Expo Router only knows URLs, so without this the app just opens on its home screen and Play's
// Health Connect review never sees the rationale. This gives that launch intent the deep link
// <scheme>://health-connect-rationale BEFORE React reads it (Linking.getInitialURL reads intent.data),
// so the router opens src/app/health-connect-rationale.tsx.
//
// Not a native module: a few lines in MainActivity.onCreate / onNewIntent, written at prebuild the
// same way withHealthConnectPermissionDelegate.js does it. Needs a NEW native build (DROID-1).
// ⚠️ Not compiled in this environment — verify on the DROID-1 build by tapping "privacy policy" in
// Health Connect's Philoi permission sheet.

const { withMainActivity } = require('@expo/config-plugins');

const MARKER = 'philoiHealthRationaleRoute';
// The app's OWN scheme (philoi, or philoi-dev in the dev variant): a philoi:// link would not be
// this app's route in the dev client.
const helper = (scheme) => `
  // ${MARKER}: Health Connect's privacy-policy tap arrives as an action with no URL; give it one.
  private fun ${MARKER}(i: android.content.Intent?) {
    if (i == null) return
    if (i.action == "android.intent.action.VIEW_PERMISSION_USAGE" ||
        i.action == "androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE") {
      i.data = android.net.Uri.parse("${scheme}://health-connect-rationale")
    }
  }
`;

function schemeOf(config) {
  const s = Array.isArray(config.scheme) ? config.scheme[0] : config.scheme;
  if (!s || !/^[a-z][a-z0-9+.-]*$/.test(s)) {
    throw new Error(`withHealthConnectRationaleRoute: no usable app scheme (got ${JSON.stringify(config.scheme)}).`);
  }
  return s;
}

module.exports = function withHealthConnectRationaleRoute(config) {
  return withMainActivity(config, (cfg) => {
    const scheme = schemeOf(cfg);
    if (cfg.modResults.language !== 'kt') {
      throw new Error(`withHealthConnectRationaleRoute: expected a Kotlin MainActivity, got "${cfg.modResults.language}".`);
    }
    let src = cfg.modResults.contents;
    if (src.includes(MARKER)) return cfg;

    // 1) Before super.onCreate, so the router's first read of the launch URL already sees it.
    if (!/super\.onCreate\(/.test(src)) throw new Error('withHealthConnectRationaleRoute: no super.onCreate in MainActivity.');
    src = src.replace(/(\n(\s*)super\.onCreate\()/, `\n$2${MARKER}(intent)$1`);

    // 2) A warm start (app already open) comes through onNewIntent.
    if (/override fun onNewIntent\(/.test(src)) {
      src = src.replace(/(override fun onNewIntent\(([a-zA-Z_]+)[^)]*\)[^{]*\{)/, `$1\n    ${MARKER}($2)`);
    } else {
      src = src.replace(
        /\n}\s*$/,
        `\n\n  override fun onNewIntent(intent: android.content.Intent) {\n    ${MARKER}(intent)\n    super.onNewIntent(intent)\n  }\n}\n`
      );
    }

    // 3) The helper, just before the class's closing brace.
    src = src.replace(/\n}\s*$/, `\n${helper(scheme)}}\n`);

    cfg.modResults.contents = src;
    return cfg;
  });
};
