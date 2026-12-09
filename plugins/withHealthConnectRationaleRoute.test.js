// Run: node plugins/withHealthConnectRationaleRoute.test.js
//
// TEMPLATE is the onCreate/class shape of node_modules/expo/template.tgz's MainActivity.kt for
// expo 57.0.8 (embedded: android/ is gitignored, so reading it would pass vacuously on a clone).
// Positive controls: the plugin must THROW when its anchor is missing, not silently no-op.

const plugin = require('./withHealthConnectRationaleRoute');
const delegate = require('./withHealthConnectPermissionDelegate');

const TEMPLATE = `package com.philoi.app

import android.os.Build
import android.os.Bundle

import com.facebook.react.ReactActivity

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    setTheme(R.style.AppTheme);
    super.onCreate(null)
  }

  override fun getMainComponentName(): String = "main"

  override fun invokeDefaultOnBackPressed() {
      super.invokeDefaultOnBackPressed()
  }
}
`;

const modOf = (p) => p({ name: 'philoi', slug: 'philoi' }).mods.android.mainActivity;
const run = async (p, contents, language = 'kt', scheme = 'philoi') =>
  (await modOf(p)({ scheme, modResults: { contents, language, path: 'MainActivity.kt' }, modRequest: {} })).modResults.contents;

let pass = 0, fail = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  PASS  ${name}`); pass++; }
  catch (e) { console.log(`  FAIL  ${name}\n        ${e.message}`); fail++; }
}
const ok = (c, m) => { if (!c) throw new Error(m); };
const count = (s, sub) => s.split(sub).length - 1;

(async () => {
  const out = await run(plugin, TEMPLATE);
  await check('routes the launch intent before super.onCreate', () => {
    ok(/philoiHealthRationaleRoute\(intent\)\n\s*super\.onCreate\(null\)/.test(out), out);
  });
  await check('adds onNewIntent that routes then calls super', () => {
    ok(/override fun onNewIntent\(intent: android\.content\.Intent\) \{\n\s*philoiHealthRationaleRoute\(intent\)\n\s*super\.onNewIntent\(intent\)/.test(out), out);
  });
  await check('helper is inside the class (before the last brace) and handles both actions', () => {
    const helperAt = out.indexOf('private fun philoiHealthRationaleRoute');
    ok(helperAt > 0 && helperAt < out.lastIndexOf('}'), out);
    ok(out.includes('VIEW_PERMISSION_USAGE') && out.includes('ACTION_SHOW_PERMISSIONS_RATIONALE'), 'actions');
    ok(out.includes('philoi://health-connect-rationale'), 'url');
  });
  await check('braces balance', () => ok(count(out, '{') === count(out, '}'), 'unbalanced'));
  await check('idempotent', async () => ok((await run(plugin, out)) === out, 'second run changed output'));
  await check('existing onNewIntent gets the call, not a duplicate override', async () => {
    const withNI = TEMPLATE.replace(/\n}\n$/, `\n  override fun onNewIntent(intent: android.content.Intent) {\n    super.onNewIntent(intent)\n  }\n}\n`);
    const o = await run(plugin, withNI);
    ok(count(o, 'override fun onNewIntent') === 1, o);
    ok(/onNewIntent\(intent: android\.content\.Intent\) \{\n\s*philoiHealthRationaleRoute\(intent\)/.test(o), o);
  });
  await check('composes with the permission-delegate plugin', async () => {
    const o = await run(delegate, await run(plugin, TEMPLATE));
    ok(/philoiHealthRationaleRoute\(intent\)\n\s*super\.onCreate\(null\)\n\s*HealthConnectPermissionDelegate/.test(o), o);
  });
  await check('CONTROL: throws without super.onCreate', async () => {
    let threw = false;
    try { await run(plugin, TEMPLATE.replace('super.onCreate(null)', '')); } catch { threw = true; }
    ok(threw, 'did not throw');
  });
  await check('uses the dev scheme in the dev variant', async () => {
    const o = await run(plugin, TEMPLATE, 'kt', 'philoi-dev');
    ok(o.includes('"philoi-dev://health-connect-rationale"') && !o.includes('"philoi://'), o);
  });
  await check('CONTROL: throws with no scheme', async () => {
    let threw = false;
    try { await run(plugin, TEMPLATE, 'kt', null); } catch { threw = true; }
    ok(threw, 'did not throw');
  });
  await check('CONTROL: throws on Java', async () => {
    let threw = false;
    try { await run(plugin, TEMPLATE, 'java'); } catch { threw = true; }
    ok(threw, 'did not throw');
  });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
